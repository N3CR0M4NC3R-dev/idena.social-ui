import Decimal from 'decimal.js';
import { sha3_256 } from 'js-sha3';
import { Transaction, type ContractArgumentFormatValue, type TransactionTypeValue } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { decryptAESGCM, dnaBase } from './utils';

export type CallContractArg = {
    format: ContractArgumentFormatValue;
    index: number;
    value: string;
};

type CallReceiptAction = { success?: boolean, error?: string, inputAction?: { gasLimit?: number }, subActionResults?: CallReceiptAction[] };
export type CallReceipt = { success: boolean, error?: string, txFee: string, gasCost: string, gasUsed?: number, actionResult?: CallReceiptAction, minGasLimitCost?: string };

// The errors of a dry run: the call's own, then its actions', a promise's callback included (a refused callback only
// shows in its action result).
const getCallReceiptErrors = (receipt: CallReceipt) => {
    const errors: string[] = [];

    const walk = (action?: CallReceiptAction) => {
        if (!action) return;
        if (action.success === false && action.error) errors.push(action.error);
        action.subActionResults?.forEach(walk);
    };

    walk(receipt.actionResult);

    if (!receipt.success && receipt.error) {
        errors.unshift(receipt.error);
    }

    return [...new Set(errors)];
};

// WASM gas per unit of gas (idena-go's costs.GasToWasmGas).
const WASM_GAS_PER_GAS = 100;

// A dry run's fee, and the max fee to send the call with, in iDNA, as idena-desktop and idena-mobile work them out.
// The node sets the call's gas limit from its max fee, and each promise the call makes (makePost's getIdentity)
// reserves gas out of it, given back after, so the max fee covers that gas too; then twice it all, as the gas price
// may change before the call is in a block. Only the fee used is taken. Throws with the contract's reason.
export const getMaxFeeFromReceipt = (receipt: CallReceipt) => {
    const errors = getCallReceiptErrors(receipt);

    if (!receipt.success || errors.length) {
        throw new Error(errors[0] || 'The contract refused the call.');
    }

    const gasCost = new Decimal(receipt.gasCost);
    const fee = new Decimal(receipt.txFee).add(gasCost);
    const gasUsed = new Decimal(receipt.gasUsed ?? 0);
    const reservedWasmGas = (receipt.actionResult?.subActionResults ?? []).reduce((sum, action) => sum.add(action?.inputAction?.gasLimit ?? 0), new Decimal(0));
    const reservedGas = reservedWasmGas.div(WASM_GAS_PER_GAS).ceil();
    const reserved = gasUsed.gt(0) ? gasCost.mul(reservedGas).div(gasUsed) : new Decimal(0);

    return { fee, maxFee: fee.add(reserved).mul(2).toDecimalPlaces(6, Decimal.ROUND_UP) };
};

export type SessionKey = { encryptedPrivateKey: string, password: string };

// Gives the plain private key for one transaction; nothing keeps it after.
export type UnlockKey = () => Promise<string>;

// Who signs: the node, with its own key (logged in with your node), or this browser, with the key you logged in with.
export type TxSigner = { loginMethod: 'rpc' } | { loginMethod: 'key', unlockKey: UnlockKey };

export type SentTx = { error?: string, txHash?: string };

export const unlockSessionKey = (sessionKey: SessionKey) =>
    decryptAESGCM(sessionKey.encryptedPrivateKey, new Uint8Array(sha3_256.array(sessionKey.password)));

export type TxFields = { type: TransactionTypeValue, to: string, amount: Decimal, payload: Uint8Array };

const NODE_NO_ANSWER = 'The node did not answer. Please try again.';
const KEY_LOCKED = 'Your key could not be unlocked. Please log in again.';

// How long a nonce this browser sent is remembered: a node behind a load balancer can answer from a mempool that
// hasn't seen it yet, which would hand the next transaction the same nonce.
const SENT_NONCE_MEMORY_MS = 60_000;
const sentNonces = new Map<string, { epoch: number, nonce: number, at: number }>();

// The nonce and epoch for the next transaction from `address`: one past the node's mempool, or past the last one this
// browser sent, whichever is higher. Nonces restart every epoch. undefined when the node doesn't answer.
export const getNextNonce = async (rpcClient: RpcClient, address: string) => {
    const [ { result: balance }, { result: epochResult } ] = await Promise.all([
        rpcClient('dna_getBalance', [address]),
        rpcClient('dna_epoch', []),
    ]);

    if (typeof balance?.mempoolNonce !== 'number' || typeof epochResult?.epoch !== 'number') {
        return undefined;
    }

    const epoch = epochResult.epoch as number;
    const sent = sentNonces.get(address.toLowerCase());
    const sentRecently = !!sent && sent.epoch === epoch && Date.now() - sent.at < SENT_NONCE_MEMORY_MS;
    const nonce = Math.max(balance.mempoolNonce + 1, sentRecently ? sent.nonce + 1 : 0);

    return { nonce, epoch };
};

export const forgetSentNonces = () => sentNonces.clear();

// One transaction at a time, so that two sent close together (a like while a post is on its way) don't take the same nonce.
let sendQueue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(task: () => Promise<T>) => {
    const run = sendQueue.then(task, task);
    sendQueue = run.catch(() => undefined);
    return run;
};

const signTransaction = (key: string, fields: TxFields, nonce: number, epoch: number, maxFee: Decimal) => {
    const tx = new Transaction();
    tx.type = fields.type;
    tx.to = fields.to;
    // toFixed, not toString: Decimal writes 1e+21 and up in exponent notation.
    tx.amount = fields.amount.mul(dnaBase).toFixed(0);
    tx.nonce = nonce;
    tx.epoch = epoch;
    tx.maxFee = maxFee.mul(dnaBase).toFixed(0, Decimal.ROUND_UP);
    tx.payload = fields.payload;
    tx.sign(key);

    return tx.toHex(true);
};

const getErrorMessage = (error: unknown, fallback: string) => {
    const message = (error as { message?: unknown } | undefined)?.message;
    return typeof message === 'string' && message ? message : fallback;
};

const unlock = async (unlockKey: UnlockKey) => {
    try {
        return await unlockKey();
    } catch (error) {
        console.error(error);
        return undefined;
    }
};

const sendRaw = async (rpcClient: RpcClient, from: string, key: string, fields: TxFields, nonce: number, epoch: number, maxFee: Decimal): Promise<SentTx> => {
    const { result, error } = await rpcClient('bcn_sendRawTx', [signTransaction(key, fields, nonce, epoch, maxFee)]);

    if (error || typeof result !== 'string') {
        return { error: getErrorMessage(error, 'The node refused the transaction.') };
    }

    sentNonces.set(from.toLowerCase(), { epoch, nonce, at: Date.now() });

    return { txHash: result };
};

// Signs a transaction with the key you logged in with and sends it, with the max fee given.
export const sendSignedTx = (rpcClient: RpcClient, from: string, unlockKey: UnlockKey, fields: TxFields, maxFee: Decimal) => enqueue(async (): Promise<SentTx> => {
    const key = await unlock(unlockKey);
    if (!key) return { error: KEY_LOCKED };

    const next = await getNextNonce(rpcClient, from);
    if (!next) return { error: NODE_NO_ANSWER };

    return sendRaw(rpcClient, from, key, fields, next.nonce, next.epoch, maxFee);
});

type EstimateRawTxResult = { receipt?: CallReceipt };

// The max fee for a call from bcn_estimateRawTx's dry run. Its receipt also gives the least gas limit the call runs
// with (minGasLimitCost: the gas used, plus what its promises reserve while pending), so the max fee covers that and
// the size fee, twice, as the gas price may change before the call is in a block. Throws with the contract's reason.
export const getMaxFeeFromRawTxReceipt = (receipt: CallReceipt) => {
    const { maxFee } = getMaxFeeFromReceipt(receipt);

    if (!receipt.minGasLimitCost) {
        return maxFee;
    }

    return new Decimal(receipt.txFee).add(receipt.minGasLimitCost).mul(2).toDecimalPlaces(6, Decimal.ROUND_UP);
};

// Signs a contract call with the key you logged in with and sends it. The node's dry run of the signed call (it runs it
// as its signer; an unsigned one runs as the zero address) sets the max fee, and a call it refuses isn't sent. When the
// dry run itself fails, the call is sent with fallbackMaxFee, and the node's answer to sending it says whether it can be.
export const sendSignedCall = (rpcClient: RpcClient, from: string, unlockKey: UnlockKey, fields: TxFields, fallbackMaxFee: Decimal) => enqueue(async (): Promise<SentTx> => {
    const key = await unlock(unlockKey);
    if (!key) return { error: KEY_LOCKED };

    const next = await getNextNonce(rpcClient, from);
    if (!next) return { error: NODE_NO_ANSWER };

    let maxFee = fallbackMaxFee;

    const probe = signTransaction(key, fields, next.nonce, next.epoch, fallbackMaxFee);
    const { result, error } = await rpcClient('bcn_estimateRawTx', [probe]) as { result?: EstimateRawTxResult, error?: unknown };

    if (!error && result?.receipt) {
        try {
            maxFee = getMaxFeeFromRawTxReceipt(result.receipt);
        } catch (refusal) {
            return { error: getErrorMessage(refusal, 'The contract refused the call.') };
        }
    }

    return sendRaw(rpcClient, from, key, fields, next.nonce, next.epoch, maxFee);
});

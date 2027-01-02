import Decimal from 'decimal.js';
import { toHexString, Transaction, transactionType, type ContractArgumentFormatValue, type TransactionTypeValue } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { getFeePerGas } from './storePacing';
import { dnaBase } from './utils';

export type CallContractArg = {
    format: ContractArgumentFormatValue;
    index: number;
    value: string;
};

type CallReceiptAction = { success?: boolean, error?: string, inputAction?: { gasLimit?: number }, subActionResults?: CallReceiptAction[] };
export type CallReceipt = { success: boolean, error?: string, txFee: string, gasCost: string, gasUsed?: number, actionResult?: CallReceiptAction, minGasLimitCost?: string };

// The errors of a receipt or dry run: the call's own, then its actions', a promise's callback included (a refused
// callback only shows in its action result).
export const getCallReceiptErrors = (receipt: CallReceipt) => {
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

// Gives the plain private key for one transaction; nothing keeps it after.
export type UnlockKey = () => Promise<string>;

// Who signs: the node, with its own key (logged in with your node), this browser, with the key you logged in with, or
// you, in the Idena Web App (logged in with your address).
export type TxSigner = { loginMethod: 'rpc' } | { loginMethod: 'key', unlockKey: UnlockKey } | { loginMethod: 'address', webAppUrl: string };

// A transaction opened in the Idena Web App to be signed. Its hash is only known once it's signed, so this is what finds
// it once mined (findBuiltTx): its sender, epoch and nonce, then its recipient and payload, all lowercase. fromHeight is
// the last block when it was built.
export type BuiltTx = { from: string, epoch: number, nonce: number, to: string, payload: string, fromHeight: number };

// A transaction signed by this browser that may have been sent. maxCost: what it takes at most, in iDNA.
export type UnsureTx = { from: string, epoch: number, nonce: number, hash: string, maxCost: Decimal };

// maybeSent: the node's answer was lost, and it couldn't be found out whether the transaction arrived. There's an error too.
// unsure: that transaction, when it stores a file, for findUnsureTx.
export type SentTx = { error?: string, txHash?: string, built?: BuiltTx, maybeSent?: boolean, unsure?: UnsureTx };

export type TxFields = { type: TransactionTypeValue, to: string, amount: Decimal, payload: Uint8Array };

const NODE_NO_ANSWER = 'The node did not answer. Please try again.';
const NODE_REFUSED = 'The node refused the transaction.';
const MAYBE_SENT = 'The node did not answer, so it may have been sent. Check in a minute or two, before sending it again.';
const KEY_LOCKED = 'Your key could not be unlocked. Please log in again.';

// How long a nonce this browser sent is remembered without asking the node about it. Several nodes answer as the public
// one, some of them seconds behind (seen on mainnet, 2026-12-27): their mempool nonce can leave out transactions still
// pending, which would hand the next transaction the same nonce.
const SENT_NONCE_MEMORY_MS = 60_000;
// The transactions sent from an address in an epoch, by nonce: their hash, and what each takes at most, in iDNA.
// minedNonce: the last one known to be in a block (confirmSentTx).
type SentTxs = { epoch: number, nonce: number, minedNonce: number, at: number, txs: Map<number, { hash: string, maxCost: Decimal }> };
const sentNonces = new Map<string, SentTxs>();

// Up to which nonce the transactions sent, past the last one mined, still hold theirs: all of them for a minute, then as
// long as the node knows them. A long video's pieces can stay pending for longer than that (storePacing.ts), while one
// the node dropped would leave every later transaction waiting for its nonce. undefined when the node doesn't answer.
const getHeldNonce = async (rpcClient: RpcClient, sent: SentTxs, minedNonce: number) => {
    if (Date.now() - sent.at < SENT_NONCE_MEMORY_MS) return sent.nonce;

    let held = 0;

    for (const nonce of [...sent.txs.keys()].filter((nonce) => nonce > minedNonce).sort((a, b) => a - b)) {
        const { result, error } = await rpcClient('bcn_transaction', [sent.txs.get(nonce)!.hash], true);

        if (error && !isNodeError(error)) return undefined;
        if (!result) break;

        held = nonce;
    }

    return held;
};

// A balance older than what's known to be mined came from a node that lags: it's asked for again, for about 15 seconds.
const STALE_TRIES = 8;
const STALE_WAIT_MS = 2000;

type NextNonce = { nonce: number, epoch: number, balance?: Decimal, pendingCost: Decimal };

// The nonce and epoch for the next transaction from `address`: one past the node's mempool, or past the last one this
// browser sent, whichever is higher. Nonces restart every epoch. Also its confirmed balance, in iDNA, which is what the
// node checks a transaction's amount and max fee against, and how much of it transactions this browser sent, not mined
// yet, may still take (pendingCost). undefined when the node doesn't answer.
export const getNextNonce = async (rpcClient: RpcClient, address: string, tries = 1): Promise<NextNonce | undefined> => {
    const [ { result: balance }, { result: epochResult } ] = await Promise.all([
        rpcClient('dna_getBalance', [address]),
        rpcClient('dna_epoch', []),
    ]);

    if (typeof balance?.mempoolNonce !== 'number' || typeof epochResult?.epoch !== 'number') {
        return undefined;
    }

    const epoch = epochResult.epoch as number;
    const minedNonce: number = balance.nonce ?? 0;
    const sent = sentNonces.get(address.toLowerCase());

    if (sent?.epoch === epoch && minedNonce < sent.minedNonce && tries < STALE_TRIES) {
        await wait(STALE_WAIT_MS);

        return getNextNonce(rpcClient, address, tries + 1);
    }

    const heldNonce = sent?.epoch === epoch ? await getHeldNonce(rpcClient, sent, minedNonce) : 0;

    if (heldNonce === undefined) {
        return undefined;
    }

    const nonce = Math.max(balance.mempoolNonce, heldNonce) + 1;
    const pendingCost = [...(sent?.epoch === epoch ? sent.txs : [])]
        .filter(([ sentNonce ]) => sentNonce > minedNonce && sentNonce <= heldNonce)
        .reduce((sum, [ , { maxCost } ]) => sum.add(maxCost), new Decimal(0));

    return { nonce, epoch, balance: balance.balance === undefined ? undefined : new Decimal(balance.balance), pendingCost };
};

export const forgetSentNonces = () => sentNonces.clear();

const rememberSentTx = ({ from, epoch, nonce, hash, maxCost }: UnsureTx) => {
    const sent = sentNonces.get(from);
    const earlier = [...(sent?.epoch === epoch ? sent.txs : [])].filter(([ sentNonce ]) => sentNonce < nonce);

    sentNonces.set(from, { epoch, nonce, minedNonce: sent?.epoch === epoch ? sent.minedNonce : 0, at: Date.now(), txs: new Map([...earlier, [nonce, { hash, maxCost }]]) });
};

// Has the node asked about the transactions sent before the next one takes a nonce, even within the minute: one of them
// was dropped, and a nonce after its own would never be mined.
export const recheckSentNonces = () => sentNonces.forEach((sent) => { sent.at = 0; });

// Remembers that a transaction sent from address was seen in a block, and so every one before it: a balance from a node
// that lags isn't used for the next one then. It would count them as still pending, and the call after a long video's
// pieces could be refused.
export const confirmSentTx = (address: string, hash: string) => {
    const sent = sentNonces.get(address.toLowerCase());

    sent?.txs.forEach((tx, nonce) => {
        if (tx.hash === hash) sent.minedNonce = Math.max(sent.minedNonce, nonce);
    });
};

// One transaction at a time, so that two sent close together (a like while a post is on its way) don't take the same nonce.
let sendQueue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(task: () => Promise<T>) => {
    const run = sendQueue.then(task, task);
    sendQueue = run.catch(() => undefined);
    return run;
};

const buildTransaction = (fields: TxFields, nonce: number, epoch: number, maxFee: Decimal) => {
    const tx = new Transaction();
    tx.type = fields.type;
    tx.to = fields.to;
    // toFixed, not toString: Decimal writes 1e+21 and up in exponent notation.
    tx.amount = fields.amount.mul(dnaBase).toFixed(0);
    tx.nonce = nonce;
    tx.epoch = epoch;
    tx.maxFee = maxFee.mul(dnaBase).toFixed(0, Decimal.ROUND_UP);
    tx.payload = fields.payload;

    return tx;
};

const signTransaction = (key: string, fields: TxFields, nonce: number, epoch: number, maxFee: Decimal) => {
    const tx = buildTransaction(fields, nonce, epoch, maxFee).sign(key);

    // The SDK gives the hash without 0x, which the node requires.
    return { hex: tx.toHex(true), hash: `0x${tx.hash}` };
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

// How long after a request without an answer the node is asked whether the transaction arrived after all, and how many
// times, that far apart, before giving up.
const LOST_ANSWER_WAIT_MS = 3000;
const LOST_ANSWER_LOOKS = 3;
const TX_KNOWN = 'tx with same hash already exists';
const NONCE_TAKEN = 'invalid nonce';

// Whether this error is the node's own answer. A failed request gives an Error, whatever its status.
const isNodeError = (error: unknown) => !!error && !(error instanceof Error);

// Whether a request was refused: by the node, or with a 4xx by what stands before it (a method it blocks, a file it finds
// too large), 408 aside. Any other failed request may have reached the node, or not. A 4xx only tells about the request
// it answers, which didn't reach the node: nothing about a transaction sent before it.
export const isNodeRefusal = (error: unknown) =>
    isNodeError(error) || (error instanceof Error && /^Response status: 4(?!08)/.test(error.message));

// A transaction's hash, null when the node doesn't have it, or undefined when that can't be told.
type LostTx = string | null | undefined;

// Looks for a transaction whose answer was lost until it's found, and gives what the last look found otherwise.
const lookForLostTx = async (find: () => Promise<LostTx>, looks = LOST_ANSWER_LOOKS) => {
    let found: LostTx;

    for (let look = 0; look < looks && !found; look++) {
        await wait(LOST_ANSWER_WAIT_MS);
        found = await find();
    }

    return found;
};

const findTx = async (rpcClient: RpcClient, hash: string, skipStateUpdate: boolean): Promise<LostTx> => {
    const { result } = await rpcClient('bcn_transaction', [hash], skipStateUpdate);

    return result ? hash : result;
};

// Whether the node has a transaction sent a while ago. One that lags can miss it, so it only counts as not there (null)
// after a few looks.
export const findSentTx = async (rpcClient: RpcClient, hash: string): Promise<LostTx> => {
    const find = () => findTx(rpcClient, hash, true);

    return await find() || await lookForLostTx(find);
};

// Finds out later whether a transaction that may have been sent was. If so, its nonce is remembered, as if its answer had
// come.
export const findUnsureTx = async (rpcClient: RpcClient, tx: UnsureTx): Promise<LostTx> => {
    const found = await findSentTx(rpcClient, tx.hash);
    const sent = sentNonces.get(tx.from);

    if (found && sent?.epoch === tx.epoch && sent.nonce > tx.nonce) {
        sent.txs.set(tx.nonce, { hash: tx.hash, maxCost: tx.maxCost });
    } else if (found && !(sent && sent.epoch > tx.epoch)) {
        rememberSentTx(tx);
    }

    return found;
};

// Sends a signed transaction. file: a storeToIpfs transaction's, which the node adds to its IPFS first: dna_sendToIpfs
// checks it against the transaction, and is allowed on restricted nodes that refuse ipfs_add. An answer can get lost: the
// same signed transaction is then looked up, and sent once more if the node doesn't have it. A new one could be paid for
// twice; the same one can't, as its nonce is only taken once.
const sendSigned = async (rpcClient: RpcClient, { hex, hash }: { hex: string, hash: string }, file?: Uint8Array): Promise<SentTx> => {
    // A lost answer doesn't make the node count as unavailable (skipStateUpdate): what it answers next does. For a file,
    // none of it does.
    const send = (resent: boolean) => file
        ? rpcClient('dna_sendToIpfs', [{ tx: hex, data: toHexString(file) }], true)
        : rpcClient('bcn_sendRawTx', [hex], !resent);

    const find = () => findTx(rpcClient, hash, !!file);

    for (let resent = false; ; resent = true) {
        const { result, error } = await send(resent);

        if (typeof result === 'string') return { txHash: result };

        const refusal = isNodeRefusal(error) ? getErrorMessage(error, NODE_REFUSED) : undefined;

        if (refusal?.includes(TX_KNOWN)) return { txHash: hash };
        // Refused the first time, nothing was sent. The second time, it may be because the first one was mined since.
        if (refusal && !resent) return { error: refusal };

        const found = await lookForLostTx(find, resent ? LOST_ANSWER_LOOKS : 1);

        if (found) return { txHash: found };

        // Several nodes answer as the public one, some of them behind, so one that doesn't have it proves little. One
        // that refuses it itself, for another reason than its nonce, hasn't taken it, though.
        if (resent) {
            return isNodeError(error) && refusal && !refusal.includes(NONCE_TAKEN) && found === null ? { error: refusal } : { error: NODE_NO_ANSWER, maybeSent: true };
        }
    }
};

const sendRaw = async (rpcClient: RpcClient, from: string, key: string, fields: TxFields, nonce: number, epoch: number, maxFee: Decimal, file?: Uint8Array): Promise<SentTx> => {
    const signed = signTransaction(key, fields, nonce, epoch, maxFee);
    const { txHash, error, maybeSent } = await sendSigned(rpcClient, signed, file);
    const tx: UnsureTx = { from: from.toLowerCase(), epoch, nonce, hash: txHash ?? signed.hash, maxCost: fields.amount.add(maxFee) };

    if (txHash) {
        rememberSentTx(tx);

        return { txHash };
    }

    if (!maybeSent) return { error };

    // A nonce that may not have been taken isn't remembered: a transaction after it would never be mined. If the node
    // doesn't count the lost one, the next one takes its nonce, and only one of the two can be mined. If it does, both
    // can: a file's is looked for before that file is stored again (storeFile.ts).
    return fields.type === transactionType.CallContractTx ? { error: MAYBE_SENT, maybeSent } : { error, maybeSent, unsure: tx };
};

// Signs a transaction with the key you logged in with and sends it, with the max fee given. file: the file a storeToIpfs
// transaction pays for, when the node doesn't have it yet.
export const sendSignedTx = (rpcClient: RpcClient, from: string, unlockKey: UnlockKey, fields: TxFields, maxFee: Decimal, file?: Uint8Array) => enqueue(async (): Promise<SentTx> => {
    const key = await unlock(unlockKey);
    if (!key) return { error: KEY_LOCKED };

    const next = await getNextNonce(rpcClient, from);
    if (!next) return { error: NODE_NO_ANSWER };

    return sendRaw(rpcClient, from, key, fields, next.nonce, next.epoch, maxFee, file);
});

// A max fee with as many bytes as any real one (1,000,000 iDNA), for transactions estimated before their max fee is known.
const PROBE_MAX_FEE = new Decimal(1_000_000);

// A transaction's fee, from bcn_estimateRawTx's look at it unsigned, as from `from` (the restricted node has no
// bcn_estimateTx). The node counts the bytes of a signature as well. Not for contract calls, whose fee needs a dry run.
export const estimateTxFee = async (rpcClient: RpcClient, from: string, fields: TxFields) => {
    const { result, error } = await rpcClient('bcn_estimateRawTx', [buildTransaction(fields, 1, 0, PROBE_MAX_FEE).toHex(true), from], true);

    if (error || result?.txFee === undefined || result?.txFee === null) {
        throw new Error(getErrorMessage(error, NODE_NO_ANSWER));
    }

    return new Decimal(result.txFee);
};

// idena-go's size fee (fee_calc.go): 10 gas per byte of the signed transaction, whose signature adds 67 bytes.
const GAS_PER_BYTE = 10;
const SIGNATURE_BYTES = 67;
// The gas a call to the contract needs besides, promises' reservations included: at most 10% of its size gas (the
// contract parses a post's JSON), and 17,440 on top, over every method on mainnet (2026-12-25).
const CALL_GAS_PER_SIZE_GAS = 0.1;
const CALL_GAS = 20_000;

// The max fee for a contract call without a dry run: twice what its size and the contract take at most, as the gas price
// may change before the call is in a block. Throws when the node doesn't answer.
export const getFallbackMaxFee = async (rpcClient: RpcClient, fields: TxFields) => {
    const feePerGas = await getFeePerGas(rpcClient);
    const sizeGas = (buildTransaction(fields, 1, 0, PROBE_MAX_FEE).toBytes().length + SIGNATURE_BYTES) * GAS_PER_BYTE;
    const gas = new Decimal(sizeGas).mul(1 + CALL_GAS_PER_SIZE_GAS).add(CALL_GAS);

    return gas.mul(feePerGas).div(dnaBase).mul(2).toDecimalPlaces(6, Decimal.ROUND_UP);
};

// How far above what the call needs now its max fee must be, for a call to be sent when the balance doesn't hold twice
// that: a full block raises the gas price by 12.5% (idena-go's calculateNextBlockFeePerGas).
const LEAST_MAX_FEE_RISE = 1.25;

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

// The node's dry run of a signed call with this max fee.
const dryRunSigned = (rpcClient: RpcClient, key: string, fields: TxFields, { nonce, epoch }: { nonce: number, epoch: number }, maxFee: Decimal) =>
    rpcClient('bcn_estimateRawTx', [signTransaction(key, fields, nonce, epoch, maxFee).hex]) as Promise<{ result?: EstimateRawTxResult, error?: unknown }>;

// What the balance must hold, in iDNA, for a call to be sent with less than the max fee its dry run gives, twice its need.
const getLeastBalance = (maxFee: Decimal, amount: Decimal) => maxFee.div(2).mul(LEAST_MAX_FEE_RISE).add(amount);

// About the fee a call signed with the key you logged in with takes, the max fee it's sent with when the balance holds
// it, and what the balance must hold for sendSignedCall to send it at all, besides what transactions still pending may
// take (pendingCost), in iDNA, without sending it. Throws with the contract's or the node's reason.
export const estimateSignedCall = async (rpcClient: RpcClient, from: string, unlockKey: UnlockKey, fields: TxFields) => {
    const key = await unlock(unlockKey);
    if (!key) throw new Error(KEY_LOCKED);

    const [ next, fallbackMaxFee ] = await Promise.all([
        getNextNonce(rpcClient, from),
        getFallbackMaxFee(rpcClient, fields).catch(() => undefined),
    ]);

    if (!next?.balance || !fallbackMaxFee) throw new Error(NODE_NO_ANSWER);

    const { balance, pendingCost } = next;
    const spendable = balance.sub(pendingCost).sub(fields.amount);

    // The node dry-runs no call whose max fee the balance doesn't hold, so its size gives about what it takes.
    if (spendable.lt(fallbackMaxFee.div(2))) {
        return { fee: fallbackMaxFee.div(2), maxFee: fallbackMaxFee, leastBalance: getLeastBalance(fallbackMaxFee, fields.amount), balance, pendingCost };
    }

    const { result, error } = await dryRunSigned(rpcClient, key, fields, next, Decimal.min(fallbackMaxFee, spendable));

    if (error || !result?.receipt) throw new Error(getErrorMessage(error, NODE_NO_ANSWER));

    const maxFee = getMaxFeeFromRawTxReceipt(result.receipt);

    return {
        fee: getMaxFeeFromReceipt(result.receipt).fee,
        maxFee,
        leastBalance: getLeastBalance(maxFee, fields.amount),
        balance,
        pendingCost,
    };
};

// Signs a contract call with the key you logged in with and sends it. The node's dry run of the signed call (it runs it
// as its signer; an unsigned one runs as the zero address) sets the max fee, and a call it refuses isn't sent. When the
// dry run itself fails, the call is sent with fallbackMaxFee, and the node's answer to sending it says whether it can be.
// The node refuses a max fee the balance doesn't hold, though only the fee used is taken, so both are capped to the
// balance as long as it still holds what the call needs, with some room. The call's block checks its max fee again, once
// the transactions before it are paid, and the node drops it when the balance no longer holds it: so what those still
// pending may take (a post's files, just stored) is left out of the balance.
export const sendSignedCall = (rpcClient: RpcClient, from: string, unlockKey: UnlockKey, fields: TxFields, fallbackMaxFee: Decimal) => enqueue(async (): Promise<SentTx> => {
    const key = await unlock(unlockKey);
    if (!key) return { error: KEY_LOCKED };

    const next = await getNextNonce(rpcClient, from);
    if (!next) return { error: NODE_NO_ANSWER };

    const available = next.balance?.sub(next.pendingCost);
    const spendable = available?.sub(fields.amount);
    // Half of fallbackMaxFee is about what the call needs. With less than that, the node says there isn't enough.
    let maxFee = spendable && spendable.gte(fallbackMaxFee.div(2)) ? Decimal.min(fallbackMaxFee, spendable) : fallbackMaxFee;

    const { result, error } = await dryRunSigned(rpcClient, key, fields, next, maxFee);

    if (!error && result?.receipt) {
        try {
            maxFee = getMaxFeeFromRawTxReceipt(result.receipt);
        } catch (refusal) {
            return { error: getErrorMessage(refusal, 'The contract refused the call.') };
        }

        if (spendable?.lt(maxFee)) {
            const leastBalance = getLeastBalance(maxFee, fields.amount);

            if (available!.lt(leastBalance)) {
                const pendingNote = next.pendingCost.isZero() ? '' : ` besides what your transactions still pending may take. Try again once they're in a block`;

                return { error: `Your balance must hold at least ${leastBalance.toDecimalPlaces(2, Decimal.ROUND_UP)} iDNA for it, and holds ${Decimal.max(available!, 0).toDecimalPlaces(2, Decimal.ROUND_DOWN)}${pendingNote}.` };
            }

            maxFee = spendable;
        }
    }

    return sendRaw(rpcClient, from, key, fields, next.nonce, next.epoch, maxFee);
});

export type NodeCall = { from: string, contract: string, method: string, amount: number, args: CallContractArg[], maxFee: string };

// Has your own node sign a contract call and send it. The node picks its nonce, so when its answer is lost, the call can't
// be sent again safely, as a signed one is (sendSigned): it would get another nonce, and could be paid for twice. A lost
// answer doesn't make the node count as unavailable (skipStateUpdate): what it answers next does.
export const sendNodeCall = async (rpcClient: RpcClient, call: NodeCall): Promise<SentTx> => {
    const { result, error } = await rpcClient('contract_call', [call], true);

    if (typeof result === 'string') return { txHash: result };

    return isNodeRefusal(error) ? { error: getErrorMessage(error, NODE_REFUSED) } : { error: MAYBE_SENT, maybeSent: true };
};

// How long the app waits for a transaction opened in the Idena Web App: it has to be signed in that tab, then mined.
export const WEB_APP_CONFIRM_TIMEOUT_MS = 10 * 60 * 1000;

const WEB_APP_POLL_MS = 10_000;
const TXS_AT_ONCE = 10;

// The Web App's host answers 414 to a longer URL: 32,000 characters pass and 36,000 don't (2026-12-25).
const WEB_APP_MAX_URL_CHARS = 32_000;

export const WEB_APP_TX_TOO_LARGE = 'It\'s too large for the Idena Web App. Use smaller media or a shorter text.';
export const WEB_APP_TAB_BLOCKED = 'Your browser blocked the Idena Web App tab. Allow pop-ups for this site, then try again.';

// Opens a transaction, unsigned, in the Idena Web App (logged in with your address). Its /dna/raw page signs it as it
// is, nonce, epoch and max fee included, and sends it. The callback URL is needed for the Web App to show its success
// page, whose Continue button opens it. Nothing comes back to this tab, so the transaction is found once mined by its
// nonce (findBuiltTx). The nonce is one past the node's mempool: a second transaction built before the first one
// reaches it gets the same nonce, and fails in the Web App. Built nonces aren't remembered, as one never signed would
// hold up every later transaction. An error is why the tab didn't open.
export const sendViaIdenaApp = async (rpcClient: RpcClient, from: string, webAppUrl: string, fields: TxFields, maxFee: Decimal): Promise<SentTx> => {
    const [ next, { result: head } ] = await Promise.all([
        getNextNonce(rpcClient, from),
        rpcClient('bcn_lastBlock', [], true),
    ]);

    if (!next || typeof head?.height !== 'number') {
        return { error: NODE_NO_ANSWER };
    }

    const txHex = buildTransaction(fields, next.nonce, next.epoch, maxFee).toHex(true);
    const callbackUrl = `${window.location.origin}/confirm-tx.html`;

    const url = `${webAppUrl}/dna/raw?tx=${txHex}&callback_format=html&callback_url=${encodeURIComponent(callbackUrl)}`;

    if (url.length > WEB_APP_MAX_URL_CHARS) {
        return { error: WEB_APP_TX_TOO_LARGE };
    }

    // Not opened with noopener, which always returns null: a blocked tab couldn't be told apart.
    const tab = window.open(url, '_blank');

    if (!tab) {
        return { error: WEB_APP_TAB_BLOCKED };
    }

    tab.opener = null;

    return {
        built: {
            from: from.toLowerCase(),
            epoch: next.epoch,
            nonce: next.nonce,
            to: fields.to.toLowerCase(),
            payload: toHexString(fields.payload, true).toLowerCase(),
            fromHeight: head.height,
        },
    };
};

// Resolves after ms, or as soon as the signal aborts.
export const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
    }, { once: true });
});

type NodeTransaction = { hash?: string, from?: string, to?: string, nonce?: number, epoch?: number, payload?: string };

export type FoundTx = { txHash: string } | { taken: true };

// Finds a transaction opened in the Idena Web App once it's mined, without its hash: the restricted node has no list of
// an address's transactions, so it reads each block from the one the transaction was built at, for the transaction from
// its address with its epoch and nonce (each used once). If that one has another recipient or payload, it took the
// built one's place, which can never be mined now. Looks again every pollMs; undefined at the deadline, or once aborted.
export const findBuiltTx = async (
    rpcClient: RpcClient,
    built: BuiltTx,
    { deadline, signal, pollMs = WEB_APP_POLL_MS }: { deadline: number, signal?: AbortSignal, pollMs?: number },
): Promise<FoundTx | undefined> => {
    let height = built.fromHeight;

    while (Date.now() < deadline && !signal?.aborted) {
        await wait(pollMs, signal);

        if (signal?.aborted) {
            break;
        }

        const { result: head } = await rpcClient('bcn_lastBlock', [], true);

        if (typeof head?.height !== 'number') {
            continue;
        }

        // A block that can't be read is read again at the next look.
        blocks: for (; height <= head.height; height++) {
            const { result: block, error } = await rpcClient('bcn_blockAt', [height], true);

            if (error || !block) {
                break;
            }

            const hashes: string[] = block.transactions ?? [];

            for (let start = 0; start < hashes.length; start += TXS_AT_ONCE) {
                const answers = await Promise.all(hashes.slice(start, start + TXS_AT_ONCE).map((hash) => rpcClient('bcn_transaction', [hash], true)));
                const txs = answers.map(({ result }) => result as NodeTransaction | null | undefined);

                if (txs.some((tx) => !tx)) {
                    break blocks;
                }

                const tx = (txs as NodeTransaction[]).find((tx) => tx.from?.toLowerCase() === built.from && tx.epoch === built.epoch && tx.nonce === built.nonce);

                if (tx) {
                    return tx.to?.toLowerCase() === built.to && tx.payload?.toLowerCase() === built.payload && tx.hash ? { txHash: tx.hash } : { taken: true };
                }
            }
        }
    }

    return undefined;
};

import Decimal from 'decimal.js';
import { privateKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { forgetSentNonces, getMaxFeeFromRawTxReceipt, sendSignedCall, sendSignedTx, type TxFields } from './signedTx';
import { getMakePostTransactionPayload } from './utils';

const privateKey = `0x${'11'.repeat(32)}`;
const from = privateKeyToAddress(privateKey);
const unlockKey = async () => privateKey;
const contract = '0x840e092e31e9656fF15E541505039ed77585338E';

const { txAmount, payload } = getMakePostTransactionPayload('makePost', 'hello', null, null, [], []);
const fields: TxFields = { type: transactionType.CallContractTx, to: contract, amount: txAmount, payload: payload.toBytes() };

// A dry run of a bare text post as mainnet's restricted node gives it (2026-12-06), trimmed.
const postReceipt = {
    success: true,
    gasUsed: 38274,
    gasCost: '4.4504651162774676',
    txFee: '0.173255813953426',
    minGasLimitCost: '4.7496511627889878',
    actionResult: { success: true, subActionResults: [{ success: true, inputAction: { gasLimit: 20000 } }, { success: true, inputAction: { gasLimit: 2000000 } }] },
};

type Answers = Partial<Record<string, (params: unknown[]) => unknown>>;

const fakeNode = (answers: Answers = {}) => {
    const calls: { method: string, params: unknown[] }[] = [];
    const state = { mempoolNonce: 0, epoch: 243 };

    const defaults: Answers = {
        dna_getBalance: () => ({ result: { balance: '24', mempoolNonce: state.mempoolNonce } }),
        dna_epoch: () => ({ result: { epoch: state.epoch } }),
        bcn_estimateRawTx: () => ({ result: { receipt: postReceipt } }),
        bcn_sendRawTx: () => ({ result: `0xhash${calls.filter((call) => call.method === 'bcn_sendRawTx').length}` }),
    };

    const rpcClient = (async (method: string, params: unknown[]) => {
        calls.push({ method, params });
        const answer = answers[method] ?? defaults[method];
        return answer ? answer(params) : { error: { message: `unexpected ${method}` } };
    }) as unknown as RpcClient;

    const sent = () => calls.filter((call) => call.method === 'bcn_sendRawTx').map((call) => Transaction.fromHex(call.params[0] as string));

    return { rpcClient, calls, state, sent };
};

beforeEach(() => {
    forgetSentNonces();
    vi.useRealTimers();
});

describe('sendSignedCall', () => {
    it('signs with the key, sets the max fee from the dry run of the signed call, and gives the hash', async () => {
        const { rpcClient, calls, sent } = fakeNode();

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(5))).toEqual({ txHash: '0xhash1' });

        expect(calls.map((call) => call.method)).toEqual(['dna_getBalance', 'dna_epoch', 'bcn_estimateRawTx', 'bcn_sendRawTx']);
        // The probe is signed too: the node runs a signed call as its signer, an unsigned one as the zero address.
        expect(Transaction.fromHex(calls[2].params[0] as string).sender?.toLowerCase()).toBe(from.toLowerCase());

        const [tx] = sent();
        expect(tx.sender?.toLowerCase()).toBe(from.toLowerCase());
        expect(tx.nonce).toBe(1);
        expect(tx.epoch).toBe(243);
        expect(tx.to?.toLowerCase()).toBe(contract.toLowerCase());
        expect(tx.amount?.toString()).toBe('10000000000000');
        // (size fee + least gas limit cost) × 2
        expect(tx.maxFee?.toString()).toBe('9845814000000000000');
    });

    it('sends nothing when the dry run refuses the call, and says why', async () => {
        const { rpcClient, calls } = fakeNode({ bcn_estimateRawTx: () => ({ result: { receipt: { success: false, error: 'not allowed', txFee: '0', gasCost: '0' } } }) });

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(5))).toEqual({ error: 'not allowed' });
        expect(calls.map((call) => call.method)).not.toContain('bcn_sendRawTx');
    });

    it('sends with the fallback max fee when the dry run itself fails, and passes on the node\'s refusal', async () => {
        const { rpcClient, sent } = fakeNode({
            bcn_estimateRawTx: () => ({ error: { message: 'insufficient funds' } }),
            bcn_sendRawTx: () => ({ error: { message: 'insufficient funds' } }),
        });

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal('5.6'))).toEqual({ error: 'insufficient funds' });
        expect(sent()[0].maxFee?.toString()).toBe('5600000000000000000');
    });
});

describe('sendSignedTx', () => {
    it('uses the max fee given, without a dry run', async () => {
        const { rpcClient, calls, sent } = fakeNode();

        expect(await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal('1.42'))).toEqual({ txHash: '0xhash1' });
        expect(calls.map((call) => call.method)).not.toContain('bcn_estimateRawTx');
        expect(sent()[0].maxFee?.toString()).toBe('1420000000000000000');
    });

    it('writes large amounts in full', async () => {
        const { rpcClient, sent } = fakeNode();

        await sendSignedTx(rpcClient, from, unlockKey, { ...fields, amount: new Decimal(1000) }, new Decimal(1));
        expect(sent()[0].amount?.toString()).toBe('1000000000000000000000');
    });

    it('sends nothing when the key can\'t be unlocked', async () => {
        const { rpcClient, calls } = fakeNode();

        expect(await sendSignedTx(rpcClient, from, async () => { throw new Error('bad password'); }, fields, new Decimal(1))).toEqual({ error: 'Your key could not be unlocked. Please log in again.' });
        expect(calls).toEqual([]);
    });

    it('says so when the node doesn\'t answer', async () => {
        const { rpcClient } = fakeNode({ dna_getBalance: () => ({ error: new Error('offline') }) });

        expect(await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1))).toEqual({ error: 'The node did not answer. Please try again.' });
    });
});

describe('nonces', () => {
    it('gives transactions sent together consecutive nonces, though the node\'s mempool lags', async () => {
        const { rpcClient, sent } = fakeNode();

        await Promise.all([
            sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(5)),
            sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1)),
            sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1)),
        ]);

        expect(sent().map((tx) => tx.nonce)).toEqual([1, 2, 3]);
    });

    it('follows the mempool once it is ahead, and doesn\'t count a refused transaction', async () => {
        let refuse = true;
        const { rpcClient, state, sent } = fakeNode({ bcn_sendRawTx: () => refuse ? { error: { message: 'refused' } } : { result: '0xhash' } });

        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        refuse = false;
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        state.mempoolNonce = 5;
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));

        expect(sent().map((tx) => tx.nonce)).toEqual([1, 1, 6]);
    });

    it('starts again with a new epoch, and forgets a sent nonce after a minute', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { rpcClient, state, sent } = fakeNode();

        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        state.epoch = 244;
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        vi.advanceTimersByTime(61_000);
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));

        expect(sent().map((tx) => [tx.epoch, tx.nonce])).toEqual([[243, 1], [244, 1], [244, 1]]);
    });
});

describe('getMaxFeeFromRawTxReceipt', () => {
    it('without the least gas limit, covers the gas the call\'s promises reserve', () => {
        const { minGasLimitCost: _, ...receipt } = postReceipt;
        void _;

        // fee 4.6237…, plus the 20200 gas reserved of the 38274 used at 4.4505 iDNA (2.3488…), twice
        expect(getMaxFeeFromRawTxReceipt(receipt).toString()).toBe('13.945117');
    });
});

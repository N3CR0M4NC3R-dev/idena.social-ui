import Decimal from 'decimal.js';
import { privateKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { findBuiltTx, forgetSentNonces, getFallbackMaxFee, getMaxFeeFromRawTxReceipt, sendSignedCall, sendSignedTx, sendViaIdenaApp, WEB_APP_TAB_BLOCKED, WEB_APP_TX_TOO_LARGE, type BuiltTx, type TxFields } from './signedTx';
import { MAX_INLINE_MEDIA_KB } from './media';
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

// A post holding an image of that many KB, in base64.
const imagePostFields = (kb: number, text = 'x'): TxFields => {
    const { payload } = getMakePostTransactionPayload('makePost', text, '104', null, ['A'.repeat(Math.ceil(kb * 1024 / 3) * 4)], ['image/webp']);
    return { ...fields, payload: payload.toBytes() };
};

type Answers = Partial<Record<string, (params: unknown[]) => unknown>>;

const fakeNode = (answers: Answers = {}) => {
    const calls: { method: string, params: unknown[] }[] = [];
    const state = { mempoolNonce: 0, epoch: 243 };

    const defaults: Answers = {
        dna_getBalance: () => ({ result: { balance: '24', mempoolNonce: state.mempoolNonce } }),
        dna_epoch: () => ({ result: { epoch: state.epoch } }),
        bcn_estimateRawTx: () => ({ result: { receipt: postReceipt } }),
        bcn_feePerGas: () => ({ result: '142857142857100' }),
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
        // A post sends nothing to the contract: contract v7 doesn't read the amount sent.
        expect(tx.amount?.toString()).toBe('0');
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

    // The post above needs 4.922907 iDNA, and is sent with twice that when the balance holds it.
    const withBalance = (balance: string) => fakeNode({ dna_getBalance: () => ({ result: { balance, mempoolNonce: 0 } }) });

    it('caps the max fee to a balance that holds what the call needs, but not twice that', async () => {
        const { rpcClient, calls, sent } = withBalance('7.123456789012345678');

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(9))).toEqual({ txHash: '0xhash1' });
        // The dry run too: the node refuses one with a max fee the balance doesn't hold.
        const probe = Transaction.fromHex(calls.find((call) => call.method === 'bcn_estimateRawTx')!.params[0] as string);
        expect(probe.maxFee?.toString()).toBe('7123456789012345678');
        expect(sent()[0].maxFee?.toString()).toBe('7123456789012345678');
    });

    it('leaves the amount sent out of the balance the max fee is capped to', async () => {
        const { rpcClient, sent } = withBalance('9');

        await sendSignedCall(rpcClient, from, unlockKey, { ...fields, amount: new Decimal(2) }, new Decimal(9));
        expect(sent()[0].maxFee?.toString()).toBe('7000000000000000000');
    });

    it('sends nothing when the balance holds too little, and says how much it must hold', async () => {
        const { rpcClient, calls } = withBalance('5.999');

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(9))).toEqual({ error: 'Your balance must hold at least 6.16 iDNA for it, and holds 5.99.' });
        expect(calls.map((call) => call.method)).not.toContain('bcn_sendRawTx');
    });
});

// Seen on mainnet (2026-12-26): a call whose max fee was the whole confirmed balance disappeared from the node once the
// storage transaction before it was mined, as the balance no longer held it.
describe('sendSignedCall after a transaction still pending', () => {
    const send = async (balance: string, answers: Answers = {}) => {
        const state = { nonce: 6 };
        const node = fakeNode({ dna_getBalance: () => ({ result: { balance, nonce: state.nonce, mempoolNonce: 6 } }), ...answers });

        // Takes up to 2 iDNA: 0.5 sent, and a max fee of 1.5.
        await sendSignedTx(node.rpcClient, from, unlockKey, { ...fields, amount: new Decimal('0.5') }, new Decimal('1.5'));

        return { ...node, state };
    };
    // The dry run's own max fee is 9.845814.
    const lastMaxFee = (sent: Transaction[]) => sent.at(-1)!.maxFee?.toString();

    it('leaves what that one may take out of the balance the max fee is capped to', async () => {
        const { rpcClient, sent } = await send('10');

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(9))).toHaveProperty('txHash');
        expect(sent().at(-1)!.nonce).toBe(8);
        expect(lastMaxFee(sent())).toBe('8000000000000000000');
    });

    it('leaves it out of the fallback max fee as well, when the dry run fails', async () => {
        const { rpcClient, sent } = await send('10', { bcn_estimateRawTx: () => ({ error: { message: 'busy' } }) });

        await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(9));
        expect(lastMaxFee(sent())).toBe('8000000000000000000');
    });

    it('sends nothing when what\'s left holds too little, and says a transaction is pending', async () => {
        const { rpcClient, sent } = await send('8');

        expect(await sendSignedCall(rpcClient, from, unlockKey, fields, new Decimal(9))).toEqual({ error: 'Your balance must hold at least 6.16 iDNA for it, and holds 6 besides what your transactions still pending may take. Try again once they\'re in a block.' });
        expect(sent()).toHaveLength(1);
    });

    it('counts it no more once it\'s mined, or a minute later', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const mined = await send('10');
        mined.state.nonce = 7;
        await sendSignedCall(mined.rpcClient, from, unlockKey, fields, new Decimal(9));
        expect(lastMaxFee(mined.sent())).toBe('9845814000000000000');

        forgetSentNonces();
        const forgotten = await send('10');
        vi.advanceTimersByTime(61_000);
        await sendSignedCall(forgotten.rpcClient, from, unlockKey, fields, new Decimal(9));
        expect(lastMaxFee(forgotten.sent())).toBe('9845814000000000000');
    });
});

describe('getFallbackMaxFee', () => {
    // The gas mainnet's dry runs gave (2026-12-25): the size fee's, and the least gas limit the call runs with.
    it.each([
        ['a text post', fields, 1420 + 15186],
        ['a 10 KB image', imagePostFields(10), 138590 + 26856],
        ['a 30 KB image', imagePostFields(30), 411660 + 49416],
    ])('covers what %s needs twice, without asking for much more', async (_, postFields, neededGas) => {
        const maxFee = await getFallbackMaxFee(fakeNode().rpcClient, postFields);
        const needed = new Decimal(neededGas).mul('142857142857100').div(1e18);

        expect(maxFee.div(needed).toNumber()).toBeGreaterThanOrEqual(2);
        expect(maxFee.div(needed).toNumber()).toBeLessThan(2.7);
    });

    it('fails when the node doesn\'t answer', async () => {
        await expect(getFallbackMaxFee(fakeNode({ bcn_feePerGas: () => ({ error: new Error('offline') }) }).rpcClient, fields)).rejects.toThrow();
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

describe('sendViaIdenaApp', () => {
    const opened: string[] = [];
    let blocked = false;

    beforeEach(() => {
        opened.length = 0;
        blocked = false;
        vi.stubGlobal('window', {
            location: { origin: 'https://idena.social' },
            open: (url: string) => {
                opened.push(url);
                return blocked ? null : { opener: {} };
            },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const lastBlock = { bcn_lastBlock: () => ({ result: { height: 500 } }) };

    it('opens the transaction unsigned in the Web App, with the callback page, and gives what finds it once mined', async () => {
        const { rpcClient, calls, state } = fakeNode(lastBlock);
        state.mempoolNonce = 4;

        const result = await sendViaIdenaApp(rpcClient, from, 'https://web.example.com', fields, new Decimal('5.6'));

        expect(calls.map((call) => call.method)).not.toContain('bcn_sendRawTx');
        expect(opened).toHaveLength(1);

        const url = new URL(opened[0]);
        expect(`${url.origin}${url.pathname}`).toBe('https://web.example.com/dna/raw');
        expect(url.searchParams.get('callback_format')).toBe('html');
        expect(url.searchParams.get('callback_url')).toBe('https://idena.social/confirm-tx.html');

        const tx = Transaction.fromHex(url.searchParams.get('tx')!);
        expect(tx.signature ?? new Uint8Array()).toHaveLength(0);
        expect(tx.sender).toBeNull();
        expect(tx.nonce).toBe(5);
        expect(tx.epoch).toBe(243);
        expect(tx.to?.toLowerCase()).toBe(contract.toLowerCase());
        expect(tx.maxFee?.toString()).toBe('5600000000000000000');
        // A post sends nothing to the contract: contract v7 doesn't read the amount sent.
        expect(tx.amount?.toString()).toBe('0');

        expect(result).toEqual({ built: { from: from.toLowerCase(), epoch: 243, nonce: 5, to: contract.toLowerCase(), payload: `0x${Buffer.from(fields.payload).toString('hex')}`, fromHeight: 500 } });
    });

    it('doesn\'t remember the nonce: a transaction never signed would hold up the next', async () => {
        const { rpcClient } = fakeNode(lastBlock);

        await sendViaIdenaApp(rpcClient, from, 'https://web.example.com', fields, new Decimal(1));
        await sendViaIdenaApp(rpcClient, from, 'https://web.example.com', fields, new Decimal(1));

        expect(opened.map((url) => Transaction.fromHex(new URL(url).searchParams.get('tx')!).nonce)).toEqual([1, 1]);
    });

    it('takes the largest image an address login allows, and opens nothing for a transaction too long for the Web App\'s URL', async () => {
        const { rpcClient } = fakeNode(lastBlock);

        expect(await sendViaIdenaApp(rpcClient, from, 'https://app.idena.io', imagePostFields(MAX_INLINE_MEDIA_KB.address, 'x'.repeat(2000)), new Decimal(50))).toHaveProperty('built');
        expect(await sendViaIdenaApp(rpcClient, from, 'https://app.idena.io', imagePostFields(12), new Decimal(50))).toEqual({ error: WEB_APP_TX_TOO_LARGE });
        expect(opened).toHaveLength(1);
    });

    it('says so when the browser blocks the tab, or the node doesn\'t answer', async () => {
        blocked = true;
        expect(await sendViaIdenaApp(fakeNode(lastBlock).rpcClient, from, 'https://web.example.com', fields, new Decimal(1))).toEqual({ error: WEB_APP_TAB_BLOCKED });

        blocked = false;
        expect(await sendViaIdenaApp(fakeNode().rpcClient, from, 'https://web.example.com', fields, new Decimal(1))).toEqual({ error: 'The node did not answer. Please try again.' });
        expect(opened).toHaveLength(1);
    });
});

describe('findBuiltTx', () => {
    const built: BuiltTx = { from: '0xaaa', epoch: 243, nonce: 5, to: '0xbbb', payload: '0x0a01', fromHeight: 100 };
    const ours = { hash: '0xours', from: '0xAAA', to: '0xBBB', epoch: 243, nonce: 5, payload: '0x0A01' };
    const other = { hash: '0xother', from: '0xccc', to: '0xbbb', epoch: 243, nonce: 5, payload: '0x0a01' };

    // A chain whose head is given for each look in turn, with blocks of transaction hashes.
    const fakeChain = (heads: number[], blocks: Record<number, string[]>, txs: Record<string, object>) => {
        let look = 0;
        const reads: number[] = [];

        const rpcClient = (async (method: string, params: unknown[]) => {
            if (method === 'bcn_lastBlock') return { result: { height: heads[Math.min(look++, heads.length - 1)] } };
            if (method === 'bcn_blockAt') {
                reads.push(params[0] as number);
                return { result: { transactions: blocks[params[0] as number] ?? null } };
            }
            if (method === 'bcn_transaction') return { result: txs[params[0] as string] ?? null };
            return { error: { message: `unexpected ${method}` } };
        }) as unknown as RpcClient;

        return { rpcClient, reads };
    };

    const options = () => ({ deadline: Date.now() + 1000, pollMs: 0 });

    it('finds it by its sender, epoch and nonce, reading each block once', async () => {
        const { rpcClient, reads } = fakeChain([100, 101, 102], { 101: ['0xother'], 102: ['0xours'] }, { '0xother': other, '0xours': ours });

        expect(await findBuiltTx(rpcClient, built, options())).toEqual({ txHash: '0xours' });
        expect(reads).toEqual([100, 101, 102]);
    });

    it('says when another transaction took its nonce', async () => {
        const { rpcClient } = fakeChain([101], { 101: ['0xtaken'] }, { '0xtaken': { ...ours, hash: '0xtaken', payload: '0x0a02' } });

        expect(await findBuiltTx(rpcClient, built, options())).toEqual({ taken: true });
    });

    it('reads a block again when one of its transactions couldn\'t be read', async () => {
        let failed = false;
        const chain = fakeChain([101], { 101: ['0xours'] }, { '0xours': ours });
        const rpcClient = (async (method: string, params: unknown[]) => {
            if (method === 'bcn_transaction' && !failed) {
                failed = true;
                return { error: { message: 'busy' } };
            }
            return chain.rpcClient(method, params);
        }) as unknown as RpcClient;

        expect(await findBuiltTx(rpcClient, built, options())).toEqual({ txHash: '0xours' });
        expect(chain.reads).toEqual([100, 101, 101]);
    });

    it('gives up at the deadline, or once stopped', async () => {
        const { rpcClient } = fakeChain([100], {}, {});
        const controller = new AbortController();
        controller.abort();

        expect(await findBuiltTx(rpcClient, built, { deadline: Date.now() + 30, pollMs: 5 })).toBeUndefined();
        expect(await findBuiltTx(rpcClient, built, { deadline: Date.now() + 60_000, signal: controller.signal })).toBeUndefined();
    });
});

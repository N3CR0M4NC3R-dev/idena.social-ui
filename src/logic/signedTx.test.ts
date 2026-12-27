import Decimal from 'decimal.js';
import { privateKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { confirmSentTx, findBuiltTx, findUnsureTx, forgetSentNonces, getFallbackMaxFee, getMaxFeeFromRawTxReceipt, getNextNonce, recheckSentNonces, sendSignedCall, sendSignedTx, sendViaIdenaApp, WEB_APP_TAB_BLOCKED, WEB_APP_TX_TOO_LARGE, type BuiltTx, type TxFields } from './signedTx';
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

describe('when the answer to sending a call is lost', () => {
    const lost = { error: new Error('Failed to fetch') };
    const invalidNonce = { error: { code: -32000, message: 'state nonce: 1, state epoch: 243, tx nonce: 1, tx epoch: 243: invalid nonce' } };

    // The answers to each send and each look for the transaction, in order; the last one from then on.
    const send = async (sends: unknown[], looks: unknown[]) => {
        vi.useFakeTimers();
        const next = (answers: unknown[]) => answers.length > 1 ? answers.shift() : answers[0];
        const node = fakeNode({ bcn_sendRawTx: () => next(sends), bcn_transaction: () => next(looks) });

        const settle = async <T>(result: Promise<T>) => {
            await vi.runAllTimersAsync();
            return result;
        };
        const result = await settle(sendSignedCall(node.rpcClient, from, unlockKey, fields, new Decimal(5)));
        const [first, ...resent] = node.sent();

        return { ...node, result, first, hash: `0x${first.hash}`, resent, nextNonce: async () => (await settle(getNextNonce(node.rpcClient, from)))?.nonce };
    };

    it.each([
        ['the connection drops', lost],
        ['a proxy gives up', { error: new Error('Response status: 504') }],
        ['it\'s cut short', {}],
    ])('finds the transaction by its hash when %s, doesn\'t send it again, and remembers its nonce', async (_, answer) => {
        const { result, resent, hash, calls, nextNonce } = await send([answer], [{ result: { type: 'callContract' } }]);

        expect(result).toEqual({ txHash: hash });
        expect(resent).toEqual([]);
        expect(calls.find((call) => call.method === 'bcn_transaction')!.params).toEqual([hash]);
        // The node's mempool nonce doesn't count it.
        expect(await nextNonce()).toBe(2);
    });

    it('sends the very same transaction again when it didn\'t arrive, and remembers its nonce', async () => {
        const { result, calls, resent, nextNonce } = await send([lost, { result: '0xhash' }], [{ result: null }]);
        const sends = calls.filter((call) => call.method === 'bcn_sendRawTx');

        expect(result).toEqual({ txHash: '0xhash' });
        expect(resent).toHaveLength(1);
        expect(sends[1].params).toEqual(sends[0].params);
        expect(await nextNonce()).toBe(2);
    });

    it('counts it as sent when it arrived late, or was mined meanwhile, which makes its nonce invalid', async () => {
        const known = await send([lost, { error: { code: -32000, message: 'tx with same hash already exists' } }], [{ result: null }]);
        expect(known.result).toEqual({ txHash: known.hash });
        expect(await known.nextNonce()).toBe(2);

        // The nodes that answer first are behind.
        const mined = await send([lost, invalidNonce], [{ result: null }, { result: null }, lost, { result: { type: 'callContract' } }]);
        expect(mined.result).toEqual({ txHash: mined.hash });
    });

    it('passes on why the node refuses it the second time, when it doesn\'t have it', async () => {
        const { result, nextNonce } = await send([lost, { error: { code: -32000, message: 'insufficient funds' } }], [{ result: null }]);

        expect(result).toEqual({ error: 'insufficient funds' });
        expect(await nextNonce()).toBe(1);
    });

    it.each([
        ['no answer comes at all', [lost], [lost]],
        ['both answers are lost, though the node doesn\'t have it', [lost], [{ result: null }]],
        ['its nonce was taken, though it isn\'t found', [lost, invalidNonce], [{ result: null }]],
        ['it\'s refused, and the node stops answering', [lost, { error: { message: 'insufficient funds' } }], [lost]],
        // What stands before the node refused the second request, which says nothing about the first.
        ['there are too many requests by then', [lost, { error: new Error('Response status: 429') }], [{ result: null }]],
        ['the second request is blocked', [lost, { error: new Error('Response status: 403') }], [{ result: null }]],
    ])('says it may have been sent when %s, and leaves its nonce to the next one', async (_, sends, looks) => {
        const { result, resent, nextNonce } = await send([...sends], [...looks]);

        expect(result).toEqual({ error: expect.stringContaining('may have been sent'), maybeSent: true });
        expect(resent).toHaveLength(1);
        expect(await nextNonce()).toBe(1);
    });

    it('doesn\'t look for one the node refused', async () => {
        const { result, calls } = await send([{ error: new Error('Response status: 403') }], [lost]);

        expect(result).toEqual({ error: 'Response status: 403' });
        expect(calls.map((call) => call.method)).not.toContain('bcn_transaction');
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

// The public node's mempool nonce can miss what's pending (seen on mainnet, 2026-12-26), and a block can take minutes.
describe('nonces after more than a minute', () => {
    // Sends 3 transactions, then a fourth over a minute later, when the node knows those of `known`.
    const sendLater = async (known: string[], { nonce = 0, answers = {} as Answers } = {}) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        forgetSentNonces();
        const balance = { nonce: 0 };
        const node = fakeNode({
            dna_getBalance: () => ({ result: { balance: '24', nonce: balance.nonce, mempoolNonce: balance.nonce } }),
            bcn_transaction: ([ hash ]) => ({ result: known.includes(hash as string) ? {} : null }),
            ...answers,
        });
        const send = () => sendSignedTx(node.rpcClient, from, unlockKey, fields, new Decimal(1));

        await send();
        await send();
        await send();
        vi.advanceTimersByTime(61_000);
        balance.nonce = nonce;
        const last = await send();

        return { ...node, last, nonces: node.sent().map((tx) => tx.nonce) };
    };

    it('are kept while the node still knows the transactions', async () => {
        expect((await sendLater(['0xhash1', '0xhash2', '0xhash3'])).nonces).toEqual([1, 2, 3, 4]);
    });

    it('only looks up those not mined yet', async () => {
        const { nonces, calls } = await sendLater(['0xhash3'], { nonce: 2 });

        expect(nonces).toEqual([1, 2, 3, 4]);
        expect(calls.filter((call) => call.method === 'bcn_transaction').map((call) => call.params)).toEqual([['0xhash3']]);
    });

    it('go back to the first one the node dropped, which the later ones wait for', async () => {
        expect((await sendLater(['0xhash1', '0xhash3'])).nonces).toEqual([1, 2, 3, 2]);
        expect((await sendLater([])).nonces).toEqual([1, 2, 3, 1]);
    });

    it('are looked up within the minute once one is known to be dropped', async () => {
        const { rpcClient, sent } = fakeNode({ bcn_transaction: () => ({ result: null }) });

        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        recheckSentNonces();
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));
        await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));

        expect(sent().map((tx) => tx.nonce)).toEqual([1, 1, 2]);
    });

    it('uses an answer from before a transaction known to be mined only when no newer one comes', async () => {
        vi.useFakeTimers();
        const { rpcClient, calls } = fakeNode({ dna_getBalance: () => ({ result: { balance: '24', nonce: 0, mempoolNonce: 0 } }) });
        const { txHash } = await sendSignedTx(rpcClient, from, unlockKey, fields, new Decimal(1));

        const balances = () => calls.filter((call) => call.method === 'dna_getBalance').length;
        expect((await getNextNonce(rpcClient, from))?.pendingCost.toString()).toBe('1');
        expect(balances()).toBe(2);

        confirmSentTx(from, txHash!);
        const next = getNextNonce(rpcClient, from);
        await vi.runAllTimersAsync();

        expect(await next).toMatchObject({ nonce: 2 });
        expect(balances()).toBe(10);
    });

    it.each(['Failed to fetch', 'Response status: 429', 'Response status: 403'])('sends nothing when the node doesn\'t answer about them (%s)', async (message) => {
        const { nonces, last } = await sendLater([], { answers: { bcn_transaction: () => ({ error: new Error(message) }) } });

        expect(nonces).toEqual([1, 2, 3]);
        expect(last.error).toContain('did not answer');
    });
});

describe('findUnsureTx', () => {
    const unsure = { from: from.toLowerCase(), epoch: 243, nonce: 1, hash: '0xunsure', maxCost: new Decimal(3) };

    // The answers to each look, in order; the last one from then on.
    const find = async (looks: unknown[], node = fakeNode()) => {
        vi.useFakeTimers();
        const rpcClient = (async (method: string, params: unknown[]) => method === 'bcn_transaction'
            ? looks.length > 1 ? looks.shift() : looks[0]
            : node.rpcClient(method, params)) as RpcClient;
        const found = findUnsureTx(rpcClient, unsure);
        await vi.runAllTimersAsync();

        return { found: await found, next: await getNextNonce(rpcClient, from) };
    };

    it('finds it, from a node that lags as well, and counts it as sent from then on', async () => {
        const { found, next } = await find([{ result: null }, { error: new Error('Failed to fetch') }, { result: {} }]);

        expect(found).toBe('0xunsure');
        expect(next).toMatchObject({ nonce: 2, pendingCost: new Decimal(3) });
    });

    it('leaves its nonce to the next one when the node doesn\'t have it', async () => {
        const { found, next } = await find([{ result: null }]);

        expect(found).toBeNull();
        expect(next).toMatchObject({ nonce: 1, pendingCost: new Decimal(0) });
    });

    it('can\'t tell when the node doesn\'t answer', async () => {
        expect((await find([{ error: new Error('Response status: 429') }])).found).toBeUndefined();
    });

    it('keeps the nonces sent since', async () => {
        const node = fakeNode();
        node.state.mempoolNonce = 1;
        await sendSignedTx(node.rpcClient, from, unlockKey, fields, new Decimal(1));
        expect(node.sent()[0].nonce).toBe(2);

        expect((await find([{ result: {} }], node)).next).toMatchObject({ nonce: 3, pendingCost: new Decimal(4) });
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

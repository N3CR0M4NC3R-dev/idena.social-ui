import { privateKeyToAddress, StoreToIpfsAttachment, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { forgetSentNonces, getNextNonce, type TxSigner } from './signedTx';
import { canSendFiles, cidToBytes, estimateStoreFee, forgetUnsureStores, getStoreTxFields, storeFile } from './storeFile';

// CIDs of real idena.social media (mainnet)
const rawCid = 'bafkreid2dh2cxo7bujvcz3xpctxtz27fm6v6zeq3aohwwvxgmaqv2juvou';
const dagPbCid = 'bafybeigbp5eln4rhqjwlyjl24elyn5hyhfpqwm6yj2kbxaaj27uw3khmei';

const privateKey = `0x${'11'.repeat(32)}`;
const from = privateKeyToAddress(privateKey);
const key: TxSigner = { loginMethod: 'key', unlockKey: async () => privateKey };

type Answers = Partial<Record<string, (params: unknown[]) => unknown>>;
type SentFile = { tx: string, data: string };

const fakeNode = (answers: Answers = {}) => {
    const calls: { method: string, params: unknown[], skipStateUpdate?: boolean }[] = [];

    const defaults: Answers = {
        dna_getBalance: () => ({ result: { balance: '100', nonce: 6, mempoolNonce: 6 } }),
        dna_epoch: () => ({ result: { epoch: 248 } }),
        bcn_estimateRawTx: () => ({ result: { txFee: '2.287142857142171' } }),
        ipfs_cid: () => ({ result: rawCid }),
        dna_sendToIpfs: () => ({ result: '0xhash' }),
        ipfs_add: () => ({ result: rawCid }),
        dna_storeToIpfs: () => ({ result: '0xhash' }),
    };

    const rpcClient = (async (method: string, params: unknown[], skipStateUpdate?: boolean) => {
        calls.push({ method, params, skipStateUpdate });
        const answer = answers[method] ?? defaults[method];
        return answer ? answer(params) : { error: { message: `unexpected ${method}` } };
    }) as unknown as RpcClient;

    const sentFiles = () => calls.filter((call) => call.method === 'dna_sendToIpfs').map((call) => call.params[0] as SentFile);

    return { rpcClient, calls, sentFiles };
};

const bytes = new Uint8Array([1, 2, 3, 255]);

beforeEach(() => {
    forgetSentNonces();
    forgetUnsureStores();
    vi.useRealTimers();
});

describe('cidToBytes', () => {
    it('decodes a version 1 CID: version, codec, sha2-256 and its 32 bytes', () => {
        expect(Array.from(cidToBytes(rawCid).slice(0, 4))).toEqual([0x01, 0x55, 0x12, 0x20]);
        expect(cidToBytes(rawCid)).toHaveLength(36);
        expect(Array.from(cidToBytes(dagPbCid).slice(0, 4))).toEqual([0x01, 0x70, 0x12, 0x20]);
        expect(cidToBytes(dagPbCid)).toHaveLength(36);
    });

    it('refuses what is not a base32 version 1 CID', () => {
        expect(() => cidToBytes('QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')).toThrow();
        expect(() => cidToBytes('bafy!')).toThrow();
    });
});

describe('the storeToIpfs payload', () => {
    it('is ProtoStoreToIpfsAttachment as idena-desktop writes it: field 1 the CID bytes, field 2 the size', () => {
        const { payload } = getStoreTxFields({ cid: rawCid, size: 300_000 });

        // 300000 as a varint: e0 a7 12
        expect(Array.from(payload)).toEqual([0x0a, 36, ...cidToBytes(rawCid), 0x10, 0xe0, 0xa7, 0x12]);
    });
});

describe('estimateStoreFee', () => {
    it('asks for the fee of an unsigned transaction holding only a size and a CID, without the file', async () => {
        const { rpcClient, calls } = fakeNode();

        expect((await estimateStoreFee(rpcClient, from, 300_000)).toString()).toBe('2.287142857142171');
        expect(calls.map((call) => call.method)).toEqual(['bcn_estimateRawTx']);
        expect(new StoreToIpfsAttachment().fromBytes(Transaction.fromHex(calls[0].params[0] as string).payload!).size).toBe(300_000);
        expect(calls[0].params[1]).toBe(from);
    });
});

describe('canSendFiles', () => {
    // The answers restricted.idena.io gave on 2026-12-26, a method it blocks included.
    it('is true when the node says the transaction and file are missing', async () => {
        const { rpcClient, calls } = fakeNode({ dna_sendToIpfs: () => ({ error: { code: -32000, message: 'all fields are required' } }) });

        expect(await canSendFiles(rpcClient)).toBe(true);
        // A blocked method must not make the node look unavailable.
        expect(calls).toEqual([{ method: 'dna_sendToIpfs', params: [{}], skipStateUpdate: true }]);
    });

    it.each([
        ['the method is blocked', new Error('Response status: 403')],
        ['the node doesn\'t have it', { code: -32601, message: 'the method dna_sendToIpfs does not exist/is not available' }],
    ])('is false when %s, asking once', async (_, error) => {
        const { rpcClient, calls } = fakeNode({ dna_sendToIpfs: () => ({ error }) });

        expect(await canSendFiles(rpcClient)).toBe(false);
        expect(calls).toHaveLength(1);
    });

    it('asks again when the node doesn\'t answer, up to 3 times', async () => {
        vi.useFakeTimers();

        let answers: unknown[] = [{ error: new Error('Failed to fetch') }, { error: new Error('Response status: 502') }, { error: { message: 'all fields are required' } }];
        const { rpcClient, calls } = fakeNode({ dna_sendToIpfs: () => answers.shift() });

        const checked = canSendFiles(rpcClient);
        await vi.runAllTimersAsync();
        expect(await checked).toBe(true);
        expect(calls).toHaveLength(3);

        answers = [{}, {}, {}, {}];
        const failed = canSendFiles(rpcClient);
        await vi.runAllTimersAsync();
        expect(await failed).toBe(false);
        expect(calls).toHaveLength(6);
    });
});

describe('storeFile', () => {
    it('with a key: signs a storeToIpfs for the file\'s CID and size, and sends it with the file', async () => {
        const { rpcClient, calls, sentFiles } = fakeNode();

        expect(await storeFile(rpcClient, bytes, from, key)).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: '0xhash' });

        expect(calls.find((call) => call.method === 'ipfs_cid')!.params).toEqual(['0x010203ff']);
        expect(sentFiles()).toHaveLength(1);
        expect(sentFiles()[0].data).toBe('0x010203ff');

        const tx = Transaction.fromHex(sentFiles()[0].tx);
        const attachment = new StoreToIpfsAttachment().fromBytes(tx.payload!);
        expect(tx.type).toBe(transactionType.StoreToIpfsTx);
        expect(tx.sender?.toLowerCase()).toBe(from.toLowerCase());
        expect(tx.to).toBeNull();
        expect(tx.nonce).toBe(7);
        expect(tx.epoch).toBe(248);
        // twice the fee
        expect(tx.maxFee?.toString()).toBe('4574285714284342000');
        expect([...attachment.cid]).toEqual([...cidToBytes(rawCid)]);
        expect(attachment.size).toBe(4);
        // What the public node blocks isn't used.
        expect(calls.some((call) => ['ipfs_add', 'dna_storeToIpfs', 'bcn_sendRawTx'].includes(call.method))).toBe(false);
    });

    it('with a key: gives files stored one after another consecutive nonces, though the mempool doesn\'t count them', async () => {
        const { rpcClient, sentFiles } = fakeNode();

        await storeFile(rpcClient, bytes, from, key);
        await storeFile(rpcClient, bytes, from, key);

        expect(sentFiles().map(({ tx }) => Transaction.fromHex(tx).nonce)).toEqual([7, 8]);
    });

    it('with your own node: adds and pins the file, then has the node pay', async () => {
        const { rpcClient, calls } = fakeNode();

        expect(await storeFile(rpcClient, bytes, from, { loginMethod: 'rpc' })).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: '0xhash' });
        expect(calls.map((call) => call.method)).toEqual(['ipfs_add', 'dna_getBalance', 'dna_epoch', 'dna_storeToIpfs']);
        expect(calls[0].params).toEqual(['0x010203ff', true]);
        expect(calls[3].params).toEqual([{ cid: rawCid, nonce: 7, epoch: 248 }]);
    });

    it('with an address: stores nothing, as the Web App sends no file', async () => {
        const { rpcClient, calls } = fakeNode();

        expect((await storeFile(rpcClient, bytes, from, { loginMethod: 'address', webAppUrl: '' })).error).toContain('private key');
        expect(calls).toEqual([]);
    });

    it.each<[string, TxSigner, Answers, string]>([
        ['with a key, the balance is too low', key, { dna_sendToIpfs: () => ({ error: { code: -32000, message: 'tx is not valid: insufficient funds' } }) }, 'there isn\'t enough iDNA to store it on IPFS'],
        ['with a key, the node finds the file too large', key, { dna_sendToIpfs: () => ({ error: new Error('Response status: 413') }) }, 'Response status: 413'],
        ['with a key, the node gives no CID', key, { ipfs_cid: () => ({ error: new Error('offline') }) }, 'the node did not answer'],
        ['with a key, the node gives no fee', key, { bcn_estimateRawTx: () => ({ error: { message: 'busy' } }) }, 'busy'],
        ['with your own node, it can\'t add the file', { loginMethod: 'rpc' }, { ipfs_add: () => ({ error: { message: 'full' } }) }, 'your node could not add the file to its IPFS'],
        ['with your own node, the balance is too low', { loginMethod: 'rpc' }, { dna_storeToIpfs: () => ({ error: { message: 'insufficient funds' } }) }, 'there isn\'t enough iDNA to store it on IPFS'],
    ])('says why when %s', async (_, signer, answers, error) => {
        expect(await storeFile(fakeNode(answers).rpcClient, bytes, from, signer)).toEqual({ error });
    });

    describe('when the answer to an upload is lost', () => {
        const store = async (answers: Answers) => {
            vi.useFakeTimers();
            const node = fakeNode(answers);
            const stored = storeFile(node.rpcClient, bytes, from, key);
            await vi.runAllTimersAsync();

            return { ...node, stored: await stored };
        };
        const lost = { error: new Error('Failed to fetch') };

        it('finds the transaction by its hash, and doesn\'t send it again', async () => {
            const { stored, calls, sentFiles } = await store({ dna_sendToIpfs: () => lost, bcn_transaction: () => ({ result: { type: 'storeToIpfs' } }) });

            expect(stored).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: expect.stringMatching(/^0x/) });
            expect(sentFiles()).toHaveLength(1);
            expect(calls.find((call) => call.method === 'bcn_transaction')!.params).toEqual([`0x${Transaction.fromHex(sentFiles()[0].tx).hash}`]);
        });

        it('sends the very same transaction again when the node doesn\'t have it', async () => {
            const answers: unknown[] = [lost, { result: '0xhash' }];
            const { stored, sentFiles } = await store({ dna_sendToIpfs: () => answers.shift(), bcn_transaction: () => ({ result: null }) });

            expect(stored).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: expect.stringMatching(/^0x/) });
            expect(sentFiles()).toHaveLength(2);
            expect(sentFiles()[1]).toEqual(sentFiles()[0]);
        });

        it('counts it as sent when the node says it knows it by then', async () => {
            const answers: unknown[] = [lost, { error: { code: -32000, message: 'tx is not valid: tx with same hash already exists' } }];
            const { stored } = await store({ dna_sendToIpfs: () => answers.shift(), bcn_transaction: () => ({ result: null }) });

            expect(stored).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: expect.stringMatching(/^0x/) });
        });

        it('counts it as sent when it was mined meanwhile, which makes its nonce invalid', async () => {
            const answers: unknown[] = [lost, { error: { code: -32000, message: 'tx is not valid: invalid nonce' } }];
            const found: unknown[] = [{ result: null }, { result: { type: 'storeToIpfs' } }];
            const { stored } = await store({ dna_sendToIpfs: () => answers.shift(), bcn_transaction: () => found.shift() });

            expect(stored).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: expect.stringMatching(/^0x/) });
        });

        it('gives up after sending it twice, and says it may be stored', async () => {
            const { stored, sentFiles } = await store({ dna_sendToIpfs: () => lost, bcn_transaction: () => lost });

            expect(stored).toEqual({ error: expect.stringContaining('may have been stored'), maybeStored: true });
            expect(sentFiles()).toHaveLength(2);
        });

        describe('and the file is stored again', () => {
            // The first upload gets to the node or not (arrives), but no answer comes back until chain.up.
            const loseUpload = async (arrives: boolean) => {
                vi.useFakeTimers();
                const chain = { up: false, lagging: 0, txs: new Set<string>() };
                const node = fakeNode({
                    // The node counts it, so another transaction would get the next nonce, and be paid for too.
                    dna_getBalance: () => ({ result: { balance: '100', nonce: 6, mempoolNonce: 6 + chain.txs.size } }),
                    dna_sendToIpfs: ([ sent ]) => {
                        const hash = `0x${Transaction.fromHex((sent as SentFile).tx).hash}`;
                        if (chain.up || arrives) chain.txs.add(hash);
                        return chain.up ? { result: hash } : lost;
                    },
                    bcn_transaction: ([ hash ]) => !chain.up ? lost : { result: chain.lagging-- <= 0 && chain.txs.has(hash as string) ? { type: 'storeToIpfs' } : null },
                });
                const storeAgain = async (file = bytes) => {
                    const stored = storeFile(node.rpcClient, file, from, key);
                    await vi.runAllTimersAsync();
                    return stored;
                };

                expect(await storeAgain()).toMatchObject({ maybeStored: true });
                node.calls.length = 0;

                return { ...node, chain, storeAgain };
            };

            it('finds the first upload, and doesn\'t pay for it twice', async () => {
                const { chain, storeAgain, sentFiles, rpcClient } = await loseUpload(true);
                chain.up = true;

                expect(await storeAgain()).toEqual({ ipfsUrl: `ipfs://${rawCid}`, txHash: [...chain.txs][0] });
                expect(sentFiles()).toEqual([]);
                expect(chain.txs.size).toBe(1);
                // What it may still take is left out of the balance the post is sent with.
                expect((await getNextNonce(rpcClient, from))!.pendingCost.toFixed(2)).toBe('4.57');
            });

            it('finds it though the nodes that answer first are behind', async () => {
                const { chain, storeAgain, sentFiles } = await loseUpload(true);
                chain.up = true;
                chain.lagging = 2;

                expect(await storeAgain()).toMatchObject({ ipfsUrl: `ipfs://${rawCid}` });
                expect(sentFiles()).toEqual([]);
            });

            it('pays for nothing while that can\'t be found out, and finds it later', async () => {
                const { chain, storeAgain, sentFiles } = await loseUpload(true);

                expect(await storeAgain()).toMatchObject({ maybeStored: true });
                expect(sentFiles()).toEqual([]);

                chain.up = true;
                expect(await storeAgain()).toMatchObject({ ipfsUrl: `ipfs://${rawCid}` });
                expect(chain.txs.size).toBe(1);
            });

            it('stores it when the first upload didn\'t arrive', async () => {
                const { chain, storeAgain, sentFiles } = await loseUpload(false);
                chain.up = true;

                expect(await storeAgain()).toMatchObject({ ipfsUrl: `ipfs://${rawCid}` });
                expect(sentFiles()).toHaveLength(1);
                expect(chain.txs.size).toBe(1);
            });
        });
    });
});

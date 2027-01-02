import Decimal from 'decimal.js';
import { privateKeyToAddress, StoreToIpfsAttachment, Transaction } from 'idena-sdk-js-lite';
import { buildMessageBody, estimateContractCall, getLikeCall, getSendTipCall, makeCallTransaction, submitLike, submitSendTip, type RpcClient, type StoreFile } from './asyncUtils';
import { getMakePostTransactionPayload } from './utils';
import { estimateMessageCost, estimatePostCost, estimateSendCost, getMostNeeded } from './postCost';
import { forgetSentNonces, sendSignedTx, type TxSigner } from './signedTx';
import { PLACEHOLDER_CID } from './longVideo';
import type { PreparedLongVideo } from './longVideoPrepare';

const rpc: TxSigner = { loginMethod: 'rpc' };

// The size of the file an unsigned storeToIpfs transaction pays for.
const getStoredSize = (hex: string) => new StoreToIpfsAttachment().fromBytes(Transaction.fromHex(hex).payload!).size;

describe('estimatePostCost', () => {
    const from = '0x1111111111111111111111111111111111111111';
    const contract = '0x2222222222222222222222222222222222222222';

    const fakeNode = (overrides: Record<string, unknown> = {}) => {
        const calls: { method: string, params: Record<string, any>[] }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
        const answers: Record<string, () => unknown> = {
            bcn_estimateRawTx: () => ({ result: { receipt: null, txFee: '0.001' } }),
            contract_estimateCall: () => ({ result: { success: true, txFee: '0.0002', gasCost: '0.0003' } }),
            dna_getBalance: () => ({ result: { balance: '1.5', mempoolNonce: 3 } }),
        };

        const rpcClient = (async (method: string, params: Record<string, unknown>[]) => {
            calls.push({ method, params });
            if (method in overrides) return overrides[method];
            return answers[method]?.() ?? { error: { message: `unexpected ${method}` } };
        }) as unknown as RpcClient;

        return { rpcClient, calls };
    };

    const file = (bytes: number) => new File([new Uint8Array(bytes)], 'picture.webp', { type: 'image/webp' });

    it('estimates each file stored on IPFS and the post as it will be sent, sending nothing', async () => {
        const { rpcClient, calls } = fakeNode();
        const cost = await estimatePostCost(rpcClient, {
            signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: true,
            attachments: [{ file: file(1000) }, { file: file(10), ipfsUrl: 'ipfs://bafkreialreadythere' }, { file: file(2000) }],
            storeMedia: true, replyToPostId: '12', channelId: null,
        });

        expect(calls.map((call) => call.method)).toEqual(['bcn_estimateRawTx', 'bcn_estimateRawTx', 'bcn_estimateRawTx', 'contract_estimateCall', 'dna_getBalance']);

        // a storeToIpfs transaction for each file, with its size
        const stores = calls.filter((call) => call.method === 'bcn_estimateRawTx');
        expect(stores.map((call) => getStoredSize(call.params[0] as unknown as string))).toEqual([5, 1000, 2000]);
        expect(stores.map((call) => call.params[1])).toEqual([from, from, from]);

        // the post's argument holds as many CIDs, as long as those the files will have, in order
        const argument = JSON.parse(calls.find((call) => call.method === 'contract_estimateCall')!.params[0].args[0].value);
        expect(argument).toEqual({
            message: `ipfs://${PLACEHOLDER_CID}`,
            replyToPostId: '12',
            media: [`ipfs://${PLACEHOLDER_CID}`, 'ipfs://bafkreialreadythere', `ipfs://${PLACEHOLDER_CID}`],
            mediaType: ['image/webp', 'image/webp', 'image/webp'],
        });

        expect(cost.storeFees.map(String)).toEqual(['0.001', '0.001', '0.001']);
        expect(cost.postFee.toString()).toBe('0.0005');
        // Posts send nothing to the contract: the fees are the cost.
        expect(cost.amount.toString()).toBe('0');
        expect(cost.total.toString()).toBe('0.0035');
        expect(cost.balance.toString()).toBe('1.5');
        // twice each store fee, the post's max fee as sent (twice its fee: no promise in this dry run), and its amount
        expect(cost.most.toString()).toBe('0.007');
    });

    it('estimates no store for text kept in the post and media already on IPFS', async () => {
        const { rpcClient, calls } = fakeNode();
        const cost = await estimatePostCost(rpcClient, {
            signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: false,
            attachments: [{ file: file(10), ipfsUrl: 'ipfs://bafkreialreadythere' }],
            storeMedia: true, replyToPostId: null, channelId: null,
        });

        expect(calls.some((call) => call.method === 'bcn_estimateRawTx')).toBe(false);
        expect(cost.storeFees).toEqual([]);
        expect(cost.total.toString()).toBe('0.0005');
    });

    const longVideo = (hostedByPoster: boolean): PreparedLongVideo => ({
        file: new File([new Uint8Array(10)], 'video.mp4', { type: 'video/mp4' }),
        cut: { head: new Uint8Array(100), rest: [new Uint8Array(900_000), new Uint8Array(5000)] },
        details: { codecs: 'avc1.64001e, mp4a.40.2', duration: 60, index: [[0, 0]] },
        stored: [],
        unmined: [],
        hostedByPoster,
    });
    const videoAttachment = (hostedByPoster: boolean) => {
        const prepared = longVideo(hostedByPoster);
        return { file: prepared.file, longVideo: prepared };
    };

    it('estimates a store for each piece of a long video stored by the network, with the paced balance rule', async () => {
        const { rpcClient, calls } = fakeNode();
        const cost = await estimatePostCost(rpcClient, {
            signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: false,
            attachments: [videoAttachment(false)],
            storeMedia: true, replyToPostId: null, channelId: null,
        });

        // the two other pieces and piece 1 with its list: three sizes
        expect(calls.filter((call) => call.method === 'bcn_estimateRawTx')).toHaveLength(3);
        expect(cost.storeFees.map(String)).toEqual(['0.001', '0.001', '0.001']);
        // (0.003 + 0.001) * 1.1, then the post's max fee
        expect(cost.most.toString()).toBe('0.0054');

        // storing media on IPFS or not is about other media
        const without = await estimatePostCost(fakeNode().rpcClient, {
            signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: false,
            attachments: [videoAttachment(false)],
            storeMedia: false, replyToPostId: null, channelId: null,
        });
        expect(without.most.toString()).toBe('0.0054');
    });

    it('leaves out the pieces an earlier attempt stored', async () => {
        const estimate = async (done: Partial<PreparedLongVideo>) => {
            const prepared = { ...longVideo(false), ...done };
            const { storeFees } = await estimatePostCost(fakeNode().rpcClient, {
                signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: false,
                attachments: [{ file: prepared.file, longVideo: prepared }],
                storeMedia: true, replyToPostId: null, channelId: null,
            });
            return storeFees.length;
        };

        expect(await estimate({ stored: [PLACEHOLDER_CID] })).toBe(2);
        expect(await estimate({ stored: [PLACEHOLDER_CID, PLACEHOLDER_CID], firstCid: PLACEHOLDER_CID })).toBe(0);
    });

    it('estimates no store for a long video kept on the poster\'s node, even without storing media on IPFS', async () => {
        const { rpcClient, calls } = fakeNode();
        const cost = await estimatePostCost(rpcClient, {
            signer: rpc, from, contract, method: 'makePost', text: 'hello', tags: [], storeText: true,
            attachments: [videoAttachment(true)],
            storeMedia: false, replyToPostId: null, channelId: null,
        });

        // only the text is stored
        expect(cost.storeFees.map(String)).toEqual(['0.001']);
        const argument = JSON.parse(calls.find((call) => call.method === 'contract_estimateCall')!.params[0].args[0].value);
        expect(argument.media).toEqual([`ipfs://${PLACEHOLDER_CID}`]);
        expect(argument.mediaType).toEqual(['video/mp4']);
        // the ordinary rule: twice the text's fee, then the post's max fee
        expect(cost.most.toString()).toBe('0.003');
    });

    it('counts the accounts the post tags', async () => {
        const { rpcClient, calls } = fakeNode({});
        await estimatePostCost(rpcClient, { signer: rpc, from, contract, method: 'makePost', text: `hi @${from}`, tags: [from], storeText: false, attachments: [], storeMedia: false, replyToPostId: null, channelId: null });

        const argument = JSON.parse(calls.find(({ method }) => method === 'contract_estimateCall')!.params[0].args[0].value);
        expect(argument).toEqual({ message: `hi @${from}`, tags: [from] });
    });

    it('fails with the contract\'s or the node\'s reason', async () => {
        const refused = fakeNode({ contract_estimateCall: { result: { success: false, error: 'some refusal' } } });
        await expect(estimatePostCost(refused.rpcClient, { signer: rpc, from, contract, method: 'makePost', text: 'hi', tags: [], storeText: false, attachments: [], storeMedia: false, replyToPostId: null, channelId: null }))
            .rejects.toThrow('some refusal');

        const broke = fakeNode({ bcn_estimateRawTx: { error: { message: 'insufficient funds' } } });
        await expect(estimatePostCost(broke.rpcClient, { signer: rpc, from, contract, method: 'makePost', text: 'hi', tags: [], storeText: true, attachments: [], storeMedia: false, replyToPostId: null, channelId: null }))
            .rejects.toThrow('insufficient funds');
    });
});

describe('estimatePostCost with a private key', () => {
    const privateKey = `0x${'11'.repeat(32)}`;
    const from = privateKeyToAddress(privateKey);
    const signer = { loginMethod: 'key', unlockKey: async () => privateKey } satisfies TxSigner;

    // A 30 KB image as mainnet's dry run gave it (2026-12-25).
    const receipt = { success: true, txFee: '58.8085714285547286', gasUsed: 41939, gasCost: '5.9912857142839267', minGasLimitCost: '7.0594285714265496' };

    const estimate = (balance: string, answer: unknown = { result: { receipt } }) => {
        const calls: { method: string, params: string[] }[] = [];
        const answers: Record<string, unknown> = {
            dna_getBalance: { result: { balance, mempoolNonce: 0 } },
            dna_epoch: { result: { epoch: 243 } },
            bcn_feePerGas: { result: '142857142857100' },
            bcn_estimateRawTx: answer,
        };
        const rpcClient = (async (method: string, params: string[]) => {
            calls.push({ method, params });
            return answers[method] ?? { error: { message: `unexpected ${method}` } };
        }) as unknown as RpcClient;
        const cost = estimatePostCost(rpcClient, { signer, from, contract: '0x2222222222222222222222222222222222222222', method: 'makePost', text: 'x'.repeat(41_000), tags: [], storeText: false, attachments: [], storeMedia: false, replyToPostId: null, channelId: null });

        return { calls, cost };
    };

    it('gives the fee of the signed dry run, and the balance sending it takes, sending nothing', async () => {
        const { calls, cost } = estimate('200');
        const { storeFees, postFee, total, most, balance } = await cost;

        expect(storeFees).toEqual([]);
        expect(postFee.toDecimalPlaces(2).toString()).toBe('64.8');
        expect(total.eq(postFee)).toBe(true);
        // 1.25 times the size fee and the least gas limit's cost
        expect(most.toDecimalPlaces(2).toString()).toBe('82.34');
        expect(balance.toString()).toBe('200');
        expect(calls.map((call) => call.method)).not.toContain('bcn_sendRawTx');
        expect(Transaction.fromHex(calls.find((call) => call.method === 'bcn_estimateRawTx')!.params[0]).sender?.toLowerCase()).toBe(from.toLowerCase());
    });

    describe('storing files', () => {
        const file = new File([new Uint8Array(10_000)], 'picture.webp', { type: 'image/webp' });
        // The post's need: 0.17 and 4.75, so a max fee of 9.845814.
        const postReceipt = { success: true, txFee: '0.173255813953426', gasUsed: 38274, gasCost: '4.4504651162774676', minGasLimitCost: '4.7496511627889878' };

        const estimateWithFiles = async (balance: string, storeMedia = true) => {
            const calls: { method: string, params: string[] }[] = [];
            const answers: Record<string, (params: string[]) => unknown> = {
                dna_getBalance: () => ({ result: { balance, nonce: 0, mempoolNonce: 0 } }),
                dna_epoch: () => ({ result: { epoch: 243 } }),
                bcn_feePerGas: () => ({ result: '142857142857100' }),
                bcn_sendRawTx: () => ({ result: '0xhash' }),
                // Unsigned, a storeToIpfs transaction; signed, the post's dry run.
                bcn_estimateRawTx: ([ , sender ]) => ({ result: sender ? { txFee: '3' } : { receipt: postReceipt } }),
            };
            const rpcClient = (async (method: string, params: string[]) => {
                calls.push({ method, params });
                return answers[method]?.(params) ?? { error: { message: `unexpected ${method}` } };
            }) as unknown as RpcClient;
            const getCost = () => estimatePostCost(rpcClient, { signer, from, contract: '0x2222222222222222222222222222222222222222', method: 'makePost', text: 'hi', tags: [], storeText: true, attachments: [{ file }], storeMedia, replyToPostId: null, channelId: null });

            return { rpcClient, calls, getCost };
        };

        beforeEach(() => forgetSentNonces());

        it('counts the text and media stored, and asks for twice their fees and the post\'s whole max fee', async () => {
            const { calls, getCost } = await estimateWithFiles('100');
            const { storeFees, postFee, total, most } = await getCost();

            expect(storeFees.map(String)).toEqual(['3', '3']);
            expect(total.toString()).toBe(postFee.add(6).toString());
            expect(most.toString()).toBe('21.845814');
            // Neither uploaded nor sent, only to show a price.
            expect(new Set(calls.map((call) => call.method))).toEqual(new Set(['bcn_estimateRawTx', 'dna_getBalance', 'dna_epoch', 'bcn_feePerGas']));

            const post = Transaction.fromHex(calls.filter((call) => call.method === 'bcn_estimateRawTx').at(-1)!.params[0]);
            expect(new TextDecoder().decode(post.payload!)).toContain(`"media":["ipfs://${PLACEHOLDER_CID}"]`);
        });

        it('adds what transactions still pending may take', async () => {
            const { rpcClient, getCost } = await estimateWithFiles('100');

            await sendSignedTx(rpcClient, from, signer.unlockKey, { type: 0, to: from, amount: new Decimal(2), payload: new Uint8Array() }, new Decimal('0.5'));

            expect((await getCost()).most.toString()).toBe('24.345814');
        });
    });

    it('still gives about the fee when the balance is too low for the node to dry-run it', async () => {
        const { calls, cost } = estimate('6');
        const { postFee, most, balance } = await cost;

        expect(calls.map((call) => call.method)).not.toContain('bcn_estimateRawTx');
        expect(postFee.toNumber()).toBeGreaterThan(64.8);
        expect(postFee.toNumber()).toBeLessThan(70);
        expect(balance.lt(most)).toBe(true);
    });

    it('fails with the contract\'s or the node\'s reason', async () => {
        await expect(estimate('200', { result: { receipt: { success: false, error: 'non-existent post', txFee: '0', gasCost: '0' } } }).cost).rejects.toThrow('non-existent post');
        await expect(estimate('200', { error: { message: 'busy' } }).cost).rejects.toThrow('busy');
    });
});

describe('estimateMessageCost', () => {
    it('counts each file the message stores, sized as sent, then the message itself', async () => {
        const calls: { method: string, params: Record<string, any>[] }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
        const answers: Record<string, unknown> = {
            bcn_estimateRawTx: { result: { txFee: '0.001' } },
            contract_estimateCall: { result: { success: true, txFee: '0.0002', gasCost: '0.0003' } },
            dna_getBalance: { result: { balance: '1.5' } },
        };
        const rpcClient = (async (method: string, params: Record<string, unknown>[]) => {
            calls.push({ method, params });
            return answers[method] ?? { error: { message: `unexpected ${method}` } };
        }) as unknown as RpcClient;

        const urls: (string | undefined)[] = [];
        const cost = await estimateMessageCost(rpcClient, { signer: rpc, from: '0x1111111111111111111111111111111111111111', contract: '0x2222222222222222222222222222222222222222', method: 'sendMessage' }, async (store) => {
            urls.push((await store(new Uint8Array(1028)))?.ipfsUrl, (await store(new Uint8Array(33)))?.ipfsUrl);
            return new Uint8Array([1, 2, 3]);
        });

        expect(calls.map((call) => call.method)).toEqual(['bcn_estimateRawTx', 'bcn_estimateRawTx', 'contract_estimateCall', 'dna_getBalance']);
        expect(calls.slice(0, 2).map((call) => getStoredSize(call.params[0] as unknown as string))).toEqual([1028, 33]);
        expect(calls[2].params[0]).toMatchObject({ method: 'sendMessage', args: [{ value: '{}' }, { value: '0x010203' }] });
        expect(urls).toEqual([`ipfs://${PLACEHOLDER_CID}`, `ipfs://${PLACEHOLDER_CID}`]);
        expect(cost.total.toString()).toBe('0.0025');
        expect(cost.most.toString()).toBe('0.005');
    });
});

describe('estimateSendCost', () => {
    const from = '0x1111111111111111111111111111111111111111';
    const contract = '0x2222222222222222222222222222222222222222';

    const fakeNode = () => {
        const calls: { method: string, params: Record<string, unknown>[] }[] = [];
        const answers: Record<string, unknown> = {
            contract_estimateCall: { result: { success: true, txFee: '0.0002', gasCost: '0.0003' } },
            dna_getBalance: { result: { balance: '11', mempoolNonce: 3 } },
            dna_epoch: { result: { epoch: 243 } },
            contract_call: { result: '0xhash' },
        };
        const rpcClient = (async (method: string, params: Record<string, unknown>[]) => {
            calls.push({ method, params });
            return answers[method];
        }) as unknown as RpcClient;
        // The contract calls the node was given, without the max fee, which only sending has.
        const contractCalls = () => calls.filter((call) => call.method.startsWith('contract_')).map(({ method, params: [params] }) => ({ method, params: { ...params, maxFee: undefined } }));

        return { rpcClient, contractCalls };
    };

    it('estimates a tip as it is sent, and counts the tip in its cost', async () => {
        const { rpcClient, contractCalls } = fakeNode();
        const cost = await estimateSendCost(rpcClient, { signer: rpc, from, contract, method: 'sendTip', ...getSendTipCall('sendTip', '12', '10.5')! });

        expect(contractCalls().map((call) => call.method)).toEqual(['contract_estimateCall']);
        expect(cost.storeFees).toEqual([]);
        expect(cost.amount.toString()).toBe('10.5');
        expect(cost.postFee.toString()).toBe('0.0005');
        expect(cost.total.toString()).toBe('10.5005');
        expect(cost.most.toString()).toBe('10.501');

        await submitSendTip(from, contract, 'sendTip', '12', '10.5', rpc, rpcClient);
        const [estimated, dryRun, sent] = contractCalls();
        expect(sent.method).toBe('contract_call');
        expect(dryRun.params).toEqual(estimated.params);
        expect(sent.params).toEqual(estimated.params);
    });

    it('estimates a like as it is sent', async () => {
        const { rpcClient, contractCalls } = fakeNode();
        const cost = await estimateSendCost(rpcClient, { signer: rpc, from, contract, method: 'like', ...getLikeCall('like', '104') });

        expect(cost.total.toString()).toBe('0.0005');

        await submitLike(from, contract, 'like', '104', rpc, rpcClient);
        const [estimated, , sent] = contractCalls();
        expect(sent).toEqual({ method: 'contract_call', params: estimated.params });
        expect(sent.params).toMatchObject({ method: 'like', amount: 0 });
    });

    it('has no call for a tip that isn\'t a valid amount', () => {
        expect(getSendTipCall('sendTip', '12', '0')).toBeUndefined();
        expect(getSendTipCall('sendTip', '12', '1,000')).toBeUndefined();
    });
});

describe('buildMessageBody', () => {
    const picture = new File([new Uint8Array(1000)], 'picture.webp', { type: 'image/webp' });

    const storing = (urls: (string | undefined)[]) => {
        const sizes: number[] = [];
        const store: StoreFile = async (bytes) => {
            sizes.push(bytes.length);
            return { ipfsUrl: urls.shift() };
        };
        return { sizes, store };
    };

    beforeEach(() => {
        vi.stubGlobal('window', { crypto });
        // Node lacks it as yet.
        Object.defineProperty(Uint8Array.prototype, 'toBase64', { configurable: true, value(this: Uint8Array) { return Buffer.from(this).toString('base64'); } });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
    });

    it('stores a private message\'s text and media encrypted, each with its key in the message', async () => {
        const { sizes, store } = storing(['ipfs://text', 'ipfs://media']);
        const body = await buildMessageBody({ text: 'hello', media: { file: picture }, kind: 'private', replyToMessageId: '7', storeText: true, storeMedia: true, store });

        expect(body).toMatchObject({ text: 'ipfs://text', media: 'ipfs://media', mediaType: 'image/webp', replyToMessageId: '7' });
        expect([body!.textPassword, body!.mediaPassword].map((password) => Buffer.from(password!, 'base64').length)).toEqual([32, 32]);
        expect(body!.textPassword).not.toBe(body!.mediaPassword);
        // the 12-byte IV and 16-byte tag
        expect(sizes).toEqual([5 + 28, 1000 + 28]);
    });

    it('stores a public message\'s as they are, and media already on IPFS not at all', async () => {
        const { sizes, store } = storing(['ipfs://text']);
        const body = await buildMessageBody({ text: 'hello', media: { file: picture, ipfsUrl: 'ipfs://there' }, kind: 'public', storeText: true, storeMedia: true, store });

        expect(body).toEqual({ text: 'ipfs://text', textPassword: undefined, media: 'ipfs://there', mediaType: 'image/webp', replyToMessageId: undefined });
        expect(sizes).toEqual([5]);
    });

    it('gives nothing to send when a file couldn\'t be stored', async () => {
        expect(await buildMessageBody({ text: 'hello', kind: 'private', storeText: true, storeMedia: true, store: storing([undefined]).store })).toBeUndefined();
        expect(await buildMessageBody({ text: 'hello', media: { file: picture }, kind: 'public', storeText: true, storeMedia: true, store: storing(['ipfs://text', undefined]).store })).toBeUndefined();
    });
});

describe('estimateContractCall', () => {
    const params = { from: '0x1111111111111111111111111111111111111111', contract: '0x2222222222222222222222222222222222222222', method: 'makePost', amount: 0.00001, args: [] };
    const node = (receipt: unknown) => (async () => ({ result: receipt })) as unknown as RpcClient;

    it('is twice the fee when the call makes no promise', async () => {
        const { fee, maxFee } = await estimateContractCall(node({ success: true, txFee: '0.0002', gasCost: '0.0003', gasUsed: 3000 }), params);

        expect(fee.toString()).toBe('0.0005');
        expect(maxFee.toString()).toBe('0.001');
    });

    it('also covers the gas a promise reserves, at the price of the gas used', async () => {
        // 600000 WASM gas is 6000 gas: twice the 3000 used, so 2 × 0.0003 iDNA more
        const { maxFee } = await estimateContractCall(node({
            success: true, txFee: '0.0002', gasCost: '0.0003', gasUsed: 3000,
            actionResult: { success: true, subActionResults: [{ success: true, inputAction: { gasLimit: 600000 } }] },
        }), params);

        expect(maxFee.toString()).toBe('0.0022');
    });

    it('rounds the max fee up to 6 decimals', async () => {
        const { maxFee } = await estimateContractCall(node({ success: true, txFee: '0.0000001', gasCost: '0', gasUsed: 0 }), params);

        expect(maxFee.toString()).toBe('0.000001');
    });

    it('refuses with the call\'s error, or a refused callback\'s', async () => {
        await expect(estimateContractCall(node({ success: false, error: 'out of gas', txFee: '0', gasCost: '0' }), params)).rejects.toThrow('out of gas');
        await expect(estimateContractCall(node({
            success: true, txFee: '0.0002', gasCost: '0.0003',
            actionResult: { success: true, subActionResults: [{ success: true, subActionResults: [{ success: false, error: 'callback refused' }] }] },
        }), params)).rejects.toThrow('callback refused');
        await expect(estimateContractCall((async () => ({ error: { message: 'method not found' } })) as unknown as RpcClient, params)).rejects.toThrow('method not found');
    });
});

describe('makeCallTransaction with RPC', () => {
    const { txAmount, args, payload } = getMakePostTransactionPayload('makePost', 'hello', null, null, [], []);
    const send = (estimate: unknown, sent: unknown = { result: '0xhash' }) => {
        const calls: { method: string, params: Record<string, unknown>[], skipStateUpdate?: boolean }[] = [];
        const rpcClient = (async (method: string, params: Record<string, unknown>[], skipStateUpdate?: boolean) => {
            calls.push({ method, params, skipStateUpdate });
            return method === 'contract_estimateCall' ? estimate : sent;
        }) as unknown as RpcClient;
        return { calls, result: makeCallTransaction('0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222', 'makePost', { loginMethod: 'rpc' }, rpcClient, txAmount, args, payload) };
    };

    it('sends the call with the dry run\'s max fee', async () => {
        const { calls, result } = send({ result: { success: true, txFee: '0.0002', gasCost: '0.0003', gasUsed: 3000 } });

        expect(await result).toEqual({ txHash: '0xhash' });
        expect(calls.map((call) => call.method)).toEqual(['contract_estimateCall', 'contract_call']);
        expect(calls[1].params[0]).toMatchObject({ method: 'makePost', amount: 0, args, maxFee: '0.001' });
    });

    it('sends nothing when the dry run refuses, and says why', async () => {
        const { calls, result } = send({ result: { success: false, error: 'some refusal', txFee: '0', gasCost: '0' } });

        expect(await result).toEqual({ error: 'some refusal' });
        expect(calls.map((call) => call.method)).toEqual(['contract_estimateCall']);
    });

    it.each([
        ['the node', { message: 'insufficient funds' }, 'insufficient funds'],
        ['what stands before the node', new Error('Response status: 403'), 'Response status: 403'],
    ])('says why when %s refuses to send it', async (_, refusal, error) => {
        const { result } = send({ result: { success: true, txFee: '0.0002', gasCost: '0.0003', gasUsed: 3000 } }, { error: refusal });

        expect(await result).toEqual({ error });
    });

    it.each([
        ['the connection drops', { error: new Error('Failed to fetch') }],
        ['a proxy gives up', { error: new Error('Response status: 504') }],
        ['it\'s cut short', {}],
    ])('says it may have been sent when the answer is lost as %s, and doesn\'t send it again', async (_, lost) => {
        const { calls, result } = send({ result: { success: true, txFee: '0.0002', gasCost: '0.0003', gasUsed: 3000 } }, lost);

        expect(await result).toEqual({ error: expect.stringContaining('may have been sent'), maybeSent: true });
        expect(calls.map((call) => call.method)).toEqual(['contract_estimateCall', 'contract_call']);
        // The node doesn't count as unavailable for it, which would lock the composer: what it answers next tells.
        expect(calls[1].skipStateUpdate).toBe(true);
    });
});

describe('getMostNeeded', () => {
    const fees = ['243', '243', '243', '16', '216', '0.18'].map((fee) => new Decimal(fee));
    const postMaxFee = new Decimal('0.9');

    it('sums every max fee for ordinary posts, as idena-desktop does', () => {
        expect(getMostNeeded(fees, postMaxFee, new Decimal(0), false).toString()).toBe('1923.26');
    });

    it('needs the fees, one more of the largest and 10% room for a long video, whose pieces go a few at a time', () => {
        // (961.18 + 243) * 1.1 + 0.9
        expect(getMostNeeded(fees, postMaxFee, new Decimal(0), true).toString()).toBe('1325.498');
    });
});

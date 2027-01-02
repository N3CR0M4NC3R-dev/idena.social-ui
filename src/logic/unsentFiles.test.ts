import type { PostMediaAttachment } from '../App.exports';
import { buildMessageBody, submitPost, type RpcClient, type StoreFile } from './asyncUtils';
import type { PreparedLongVideo } from './longVideoPrepare';
import type { MessageKind } from './messageFormat';
import { estimateMessageCost } from './postCost';
import type { TxSigner } from './signedTx';
import { storeFile } from './storeFile';
import { findUnsentFile, storePostFiles, type UnsentFile } from './unsentFiles';
import { decryptAESGCM } from './utils';

const from = '0x1111111111111111111111111111111111111111';
const contract = '0x2222222222222222222222222222222222222222';
const rpc: TxSigner = { loginMethod: 'rpc' };

const picture = (bytes: number) => new File([new Uint8Array(bytes)], 'picture.webp', { type: 'image/webp' });

// Your own node. It stores every file, and refuses the first [refusals] posts in its dry run.
const fakeNode = (refusals = 0) => {
    const calls: string[] = [];
    const sent: { args: { value: string }[] }[] = [];

    const rpcClient = (async (method: string, params: unknown[]) => {
        calls.push(method);

        switch (method) {
        case 'ipfs_add': return { result: `cid${((params[0] as string).length - 2) / 2}` };
        case 'dna_storeToIpfs': return { result: '0xstored' };
        case 'dna_getBalance': return { result: { balance: '100', nonce: 1, mempoolNonce: 1 } };
        case 'dna_epoch': return { result: { epoch: 1 } };
        case 'bcn_estimateRawTx': return { result: { txFee: '1' } };
        case 'contract_estimateCall': return refusals-- > 0 ? { error: { message: 'not enough iDNA' } } : { result: { success: true, txFee: '0.1', gasCost: '0.1' } };
        case 'contract_call':
            sent.push(params[0] as typeof sent[number]);
            return { result: '0xsent' };
        }
    }) as unknown as RpcClient;

    return { rpcClient, calls, sent };
};

const storeWith = (rpcClient: RpcClient): StoreFile => async (bytes) => {
    const { ipfsUrl, txHash } = await storeFile(rpcClient, bytes, from, rpc);
    return { ipfsUrl, storeTxHash: txHash };
};

// A post's composer, as App keeps it: its attachments, with where they're stored.
const createComposer = (rpcClient: RpcClient, attachments: PostMediaAttachment[], storeLongVideo: (longVideo: PreparedLongVideo) => Promise<string | undefined> = async () => undefined) => {
    const composer = {
        attachments,
        post: async (text: string) => {
            const content = await storePostFiles({
                text,
                attachments: composer.attachments,
                media: composer.attachments.map(({ ipfsUrl }) => ipfsUrl ?? 'inline'),
                storeText: true,
                storeMedia: true,
                store: async (bytes) => {
                    const { ipfsUrl, txHash } = await storeFile(rpcClient, bytes, from, rpc);
                    return { ipfsUrl, storeTxHash: txHash };
                },
                storeLongVideo,
                onMediaStored: (attachment, stored) => {
                    composer.attachments = composer.attachments.map((other) => other === attachment ? { ...attachment, ...stored } : other);
                },
            });

            return content && submitPost(from, contract, 'makePost', content.text, content.media, composer.attachments.map(({ file }) => file.type), [], null, null, rpc, rpcClient);
        },
    };

    return composer;
};

describe('storePostFiles', () => {
    it('stores no media again for a post that was refused, only its text', async () => {
        const { rpcClient, calls, sent } = fakeNode(1);
        const composer = createComposer(rpcClient, [{ file: picture(1000) }, { file: picture(2000) }]);

        expect(await composer.post('hello')).toEqual({ error: 'not enough iDNA' });
        expect(calls.filter((method) => method === 'dna_storeToIpfs')).toHaveLength(3);
        expect(sent).toHaveLength(0);
        expect(composer.attachments).toMatchObject([{ ipfsUrl: 'ipfs://cid1000', storeTxHash: '0xstored' }, { ipfsUrl: 'ipfs://cid2000', storeTxHash: '0xstored' }]);

        calls.length = 0;

        expect(await composer.post('hello')).toEqual({ txHash: '0xsent' });
        expect(calls.filter((method) => method === 'dna_storeToIpfs')).toHaveLength(1);
        expect(calls.slice(-2)).toEqual(['contract_estimateCall', 'contract_call']);
        expect(JSON.parse(sent[0].args[0].value)).toEqual({ message: 'ipfs://cid5', media: ['ipfs://cid1000', 'ipfs://cid2000'], mediaType: ['image/webp', 'image/webp'] });
    });

    it('stores a long video once', async () => {
        const { rpcClient, sent } = fakeNode(1);
        const storeLongVideo = vi.fn(async () => 'ipfs://video');
        const composer = createComposer(rpcClient, [{ file: new File(['v'], 'video.mp4', { type: 'video/mp4' }), longVideo: {} as PreparedLongVideo }], storeLongVideo);

        await composer.post('');
        await composer.post('');

        expect(storeLongVideo).toHaveBeenCalledTimes(1);
        expect(JSON.parse(sent[0].args[0].value)).toMatchObject({ media: ['ipfs://video'] });
    });

    it('keeps media in the post when they aren\'t stored, and gives nothing when a file couldn\'t be', async () => {
        const input = { text: 'hello', attachments: [{ file: picture(10) }], media: ['inline'], store: async () => undefined, storeLongVideo: async () => undefined, onMediaStored: () => {} };

        expect(await storePostFiles({ ...input, storeText: false, storeMedia: false })).toEqual({ text: 'hello', media: ['inline'] });
        expect(await storePostFiles({ ...input, storeText: true, storeMedia: false })).toBeUndefined();
        expect(await storePostFiles({ ...input, storeText: false, storeMedia: true })).toBeUndefined();
    });
});

describe('a message sent again after a failure', () => {
    beforeEach(() => {
        vi.stubGlobal('window', { crypto });
        // Node lacks it as yet.
        Object.defineProperty(Uint8Array.prototype, 'toBase64', { configurable: true, value(this: Uint8Array) { return Buffer.from(this).toString('base64'); } });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
    });

    const file = picture(1000);

    const build = (rpcClient: RpcClient, unsentFiles: UnsentFile[], { kind = 'private', text = 'hello', store = storeWith(rpcClient) }: { kind?: MessageKind, text?: string, store?: StoreFile } = {}) =>
        buildMessageBody({ text, media: { file }, kind, storeText: true, storeMedia: true, store, unsentFiles });

    it('uses the files stored before, with the keys they\'re encrypted with', async () => {
        const { rpcClient, calls } = fakeNode();
        const unsentFiles: UnsentFile[] = [];
        const first = await build(rpcClient, unsentFiles);
        calls.length = 0;

        expect(first).toMatchObject({ textPassword: expect.any(String), mediaPassword: expect.any(String) });
        expect(await build(rpcClient, unsentFiles)).toEqual(first);
        // To know whether they're there, if the message itself is dropped.
        expect(unsentFiles.map(({ storeTxHash }) => storeTxHash)).toEqual(['0xstored', '0xstored']);
        // Private with its recipients shown: encrypted the same way.
        expect(await build(rpcClient, unsentFiles, { kind: 'clear' })).toEqual(first);
        expect(calls).toEqual([]);
    });

    it('stores the media alone when only it couldn\'t be stored', async () => {
        const { rpcClient } = fakeNode();
        const unsentFiles: UnsentFile[] = [];
        const urls = ['ipfs://text', undefined, 'ipfs://media'];
        const store = vi.fn(async () => ({ ipfsUrl: urls.shift() }));

        expect(await build(rpcClient, unsentFiles, { store })).toBeUndefined();
        expect(await build(rpcClient, unsentFiles, { store })).toMatchObject({ text: 'ipfs://text', media: 'ipfs://media' });
        expect(store).toHaveBeenCalledTimes(3);
    });

    // Its upload may have arrived without an answer: only the very same file is found again by its CID.
    it('stores a private file that couldn\'t be stored as it was first encrypted', async () => {
        const { rpcClient } = fakeNode();
        const unsentFiles: UnsentFile[] = [];
        const uploads: string[] = [];
        const store = async (bytes: Uint8Array) => {
            uploads.push(Buffer.from(bytes).toString('hex'));
            return uploads.length === 1 ? undefined : { ipfsUrl: `ipfs://${uploads.length}` };
        };

        expect(await build(rpcClient, unsentFiles, { store })).toBeUndefined();

        const body = await build(rpcClient, unsentFiles, { store });

        expect(body).toMatchObject({ text: 'ipfs://2', media: 'ipfs://3' });
        expect(uploads[1]).toBe(uploads[0]);
        expect(await decryptAESGCM(uploads[1], new Uint8Array(Buffer.from(body!.textPassword!, 'base64')))).toBe(`0x${Buffer.from('hello').toString('hex')}`);
        // The bytes aren't kept once it's stored.
        expect(unsentFiles.map(({ encryptedBytes }) => encryptedBytes)).toEqual([undefined, undefined]);
    });

    it('stores them again when the message turns public or private, as only a private one\'s are encrypted', async () => {
        const { rpcClient } = fakeNode();
        const unsentFiles: UnsentFile[] = [];

        await build(rpcClient, unsentFiles);
        expect(await build(rpcClient, unsentFiles, { kind: 'public' })).toMatchObject({ text: 'ipfs://cid5', textPassword: undefined, media: 'ipfs://cid1000', mediaPassword: undefined });
        expect(unsentFiles.map(({ password }) => !!password)).toEqual([true, true, false, false]);
        expect(findUnsentFile(unsentFiles, file, true)?.ipfsUrl).toBe('ipfs://cid1028');
    });

    it('costs only the message', async () => {
        const { rpcClient } = fakeNode();
        const unsentFiles: UnsentFile[] = [];
        const estimate = () => estimateMessageCost(rpcClient, { signer: rpc, from, contract, method: 'sendMessage' }, async (store) => new TextEncoder().encode((await build(rpcClient, [...unsentFiles], { store }))!.text));

        expect((await estimate()).storeFees).toHaveLength(2);
        expect(unsentFiles).toEqual([]);

        await build(rpcClient, unsentFiles);
        expect((await estimate()).storeFees).toHaveLength(0);
    });
});

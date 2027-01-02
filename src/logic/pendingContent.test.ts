import type { PostMediaAttachment } from '../App.exports';
import type { RpcClient } from './asyncUtils';
import type { PreparedLongVideo } from './longVideoPrepare';
import { checkDropped, getFailedText, startPending, type PendingContent } from './pendingContent';
import type { UnsentFile } from './unsentFiles';

const picture = () => new File([new Uint8Array([1, 2, 3])], 'picture.webp', { type: 'image/webp' });

const pending = (content: Partial<PendingContent> = {}): PendingContent => ({
    ...startPending(),
    kind: 'post',
    path: '/',
    payloadArgs: [],
    location: 'main',
    text: 'hello',
    attachments: [],
    unsentFiles: [],
    ...content,
});

describe('a post or message that failed', () => {
    it('says why, and what becomes of files paid for separately', () => {
        const text = (content: Partial<PendingContent>) => getFailedText(pending({ ...content, failure: { status: 'rejected', reason: 'out of gas' } }));
        const withMedia = (attachment: Partial<PostMediaAttachment>) => text({ attachments: [{ file: picture(), ...attachment }] });
        const longVideo = (hostedByPoster: boolean) => ({ hostedByPoster }) as PreparedLongVideo;
        const unpaid = 'Your post failed: out of gas. The fee was still charged.';
        const paid = `${unpaid} Its media was paid for separately, and is used again when you resend it.`;

        expect(text({})).toBe(unpaid);
        expect(withMedia({})).toBe(unpaid);
        // Added by its IPFS url, so not paid for here.
        expect(withMedia({ ipfsUrl: 'ipfs://cid' })).toBe(unpaid);
        expect(withMedia({ ipfsUrl: 'ipfs://cid', storeTxHash: '0xstore' })).toBe(paid);
        expect(withMedia({ ipfsUrl: 'ipfs://cid', longVideo: longVideo(false) })).toBe(paid);
        expect(withMedia({ ipfsUrl: 'ipfs://cid', longVideo: longVideo(true) })).toBe(unpaid);

        const message = (unsentFiles: UnsentFile[]) => text({ kind: 'message', unsentFiles });
        expect(message([])).toBe('Your message failed: out of gas. The fee was still charged.');
        expect(message([{ source: 'hello', ipfsUrl: 'ipfs://text' }])).toBe('Your message failed: out of gas. The fee was still charged. What it stored on IPFS was paid for separately, and is used again when you resend it.');
        expect(message([{ source: 'hello', encryptedBytes: new Uint8Array(1) }])).not.toContain('IPFS');
    });

    describe('looked up before it\'s sent again', () => {
        beforeEach(() => void vi.useFakeTimers());
        afterEach(() => void vi.useRealTimers());

        const attachments = [
            { file: picture(), ipfsUrl: 'ipfs://a', storeTxHash: '0xa' },
            { file: picture(), ipfsUrl: 'ipfs://b', storeTxHash: '0xb' },
            { file: picture(), ipfsUrl: 'ipfs://added' },
            { file: picture() },
        ];
        const unsentFiles = [
            { source: 'hello', ipfsUrl: 'ipfs://a', storeTxHash: '0xa', password: 'a' },
            { source: picture(), ipfsUrl: 'ipfs://b', storeTxHash: '0xb', password: 'b' },
        ];

        // known: the transactions the node has; it doesn't answer for the others when silent.
        const check = async (content: Partial<PendingContent>, known: string[], silent = false) => {
            const rpcClient = (async (_: string, [hash]: string[]) => known.includes(hash) ? { result: { hash } } : silent ? { error: new Error('Failed to fetch') } : { result: null }) as unknown as RpcClient;
            const checked = checkDropped(rpcClient, pending({ ...content, txHash: '0xsent' }));
            await vi.runAllTimersAsync();

            return checked;
        };

        it('stores again only what the node dropped as well', async () => {
            expect(await check({ attachments }, ['0xa', '0xb'])).toEqual({ attachments, unsentFiles: [] });
            expect(await check({ attachments }, ['0xa'])).toEqual({
                attachments: [attachments[0], { file: attachments[1].file, ipfsUrl: undefined, storeTxHash: undefined }, attachments[2], attachments[3]],
                unsentFiles: [],
            });
            expect(await check({ unsentFiles }, ['0xa', '0xb'])).toEqual({ attachments: [], unsentFiles });
            expect(await check({ unsentFiles }, ['0xa'])).toEqual({ attachments: [], unsentFiles: [unsentFiles[0]] });
            expect(await check({}, [])).toEqual({ attachments: [], unsentFiles: [] });
        });

        it('isn\'t sent again when the node has it after all, or doesn\'t answer', async () => {
            expect(await check({ attachments }, ['0xsent', '0xa'])).toBe('sent');
            expect(await check({ attachments }, [], true)).toBeUndefined();
            expect(await check({ attachments }, ['0xa'], true)).toBeUndefined();
            expect(await check({ unsentFiles }, ['0xa'], true)).toBeUndefined();
        });
    });
});

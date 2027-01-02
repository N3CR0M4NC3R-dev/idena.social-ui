import type { PostMediaAttachment } from '../App.exports';
import type { RpcClient } from './asyncUtils';
import { getSendFailureText, type FailedOutcome, type FailedSend, type PendingStatus } from './pendingActions';
import { findSentTx } from './signedTx';
import type { UnsentFile } from './unsentFiles';

// What your posts (pendingPosts.ts) and messages (pendingMessages.ts) share from when you send them until they're in a
// block, and when they fail after that, until you send them again or dismiss them. They're kept apart from the scanned
// ones, and never cached: once in a block, the scanner's own code adds them.

const PENDING_ID_PREFIX = 'pending:';
let lastPendingId = 0;

export type PendingContent = {
    kind: 'post' | 'reply' | 'comment' | 'message',
    // The app's own: the contract hasn't given it one yet.
    id: string,
    // The page it's shown on.
    path: string,
    payloadArgs: Uint8Array[],
    // The composer it's from, and what goes back in it: its text as typed, and its media with where they're stored.
    location: string,
    text: string,
    attachments: PostMediaAttachment[],
    // A message's text and media stored on IPFS, with the keys they're encrypted with.
    unsentFiles: UnsentFile[],
    status: PendingStatus,
    txHash?: string,
    // Stops waiting for it.
    following: AbortController,
    failure?: FailedOutcome,
    // Whether the node is asked once more for one that was dropped, before it's sent again.
    checking?: boolean,
};

export const startPending = () => ({
    id: `${PENDING_ID_PREFIX}${++lastPendingId}`,
    status: 'sending' as const,
    following: new AbortController(),
});

// For the notice of one that failed.
export const getFailedSend = ({ kind, id, path }: PendingContent): FailedSend => ({ kind, id, path });

const isPaidFile = ({ ipfsUrl, storeTxHash, longVideo }: PostMediaAttachment) =>
    !!storeTxHash || (!!ipfsUrl && !!longVideo && !longVideo.hostedByPoster);

// Why it failed, as shown in its place.
export const getFailedText = (pending: PendingContent) => {
    const text = getSendFailureText({ id: 0, ...pending.failure!, sends: [getFailedSend(pending)] });

    if (pending.attachments.some(isPaidFile)) return `${text} Its media was paid for separately, and is used again when you resend it.`;
    if (pending.unsentFiles.some(({ ipfsUrl }) => ipfsUrl)) return `${text} What it stored on IPFS was paid for separately, and is used again when you resend it.`;

    return text;
};

// Asks the node once more for one it dropped, as one that lags can miss it, and for the files stored for it: one whose
// own transaction was dropped too is kept by nobody, and wasn't paid for, so it's stored again. Gives its files as they
// can be sent again, 'sent' when it's there after all, or undefined when the node doesn't answer. (A long video's pieces
// were in a block before the post was sent, see longVideoPost.ts.)
export const checkDropped = async (rpcClient: RpcClient, { txHash, attachments, unsentFiles }: PendingContent): Promise<Pick<PendingContent, 'attachments' | 'unsentFiles'> | 'sent' | undefined> => {
    const find = async (hash: string) => ({ hash, found: await findSentTx(rpcClient, hash) });
    const storeTxHashes = [...attachments, ...unsentFiles].flatMap(({ storeTxHash }) => storeTxHash ?? []);
    const [sent, files] = await Promise.all([txHash ? find(txHash) : undefined, Promise.all(storeTxHashes.map(find))]);

    if (sent?.found) return 'sent';
    if ([sent, ...files].some((lookup) => lookup && lookup.found === undefined)) return undefined;

    const dropped = new Set(files.filter(({ found }) => !found).map(({ hash }) => hash));
    const isDropped = (storeTxHash?: string) => !!storeTxHash && dropped.has(storeTxHash);

    return {
        attachments: attachments.map((attachment) => isDropped(attachment.storeTxHash) ? { ...attachment, ipfsUrl: undefined, storeTxHash: undefined } : attachment),
        unsentFiles: unsentFiles.filter(({ storeTxHash }) => !isDropped(storeTxHash)),
    };
};

import type { PostMediaAttachment } from '../App.exports';
import type { PreparedLongVideo } from './longVideoPrepare';
import type { StoreFile } from './asyncUtils';
import { str2bytes } from './utils';

// A text or media stored on IPFS, and paid for, for a message that isn't sent yet. Its composer keeps it until it's sent,
// so that sending again after a failure doesn't pay for it twice. source: the text, as it's sent, or the media's file.
// password: the key it's encrypted with, for a private message.
// (A post's media have their IPFS url on their attachment instead, and its text costs too little to be kept.)
// Without ipfsUrl, it couldn't be stored, as far as is known. encryptedBytes: what was to be stored then, for a private
// message. Encrypted anew, it would be another file, and the first one paid for in vain if it was stored after all
// (sendStoreTx in storeFile.ts).
// storeTxHash: of the transaction that stored it.
export type UnsentFile = { source: string | File, ipfsUrl?: string, storeTxHash?: string, password?: string, encryptedBytes?: Uint8Array };

// A file stored for a private message isn't used in a public one, which can't hold its key, nor one stored for a public
// message in a private one, as anyone can read it.
export const findUnsentFile = (unsentFiles: UnsentFile[], source: string | File, encrypted: boolean) =>
    unsentFiles.find((file) => file.source === source && !!file.password === encrypted);

// In the place of an earlier attempt to store it.
export const keepUnsentFile = (unsentFiles: UnsentFile[], file: UnsentFile) => {
    const earlier = findUnsentFile(unsentFiles, file.source, !!file.password);

    unsentFiles.splice(earlier ? unsentFiles.indexOf(earlier) : unsentFiles.length, 1, file);
};

type PostFilesInput = {
    text: string,
    attachments: PostMediaAttachment[],
    // The attachments' media as the post holds them when they aren't stored.
    media: string[],
    storeText: boolean,
    storeMedia: boolean,
    store: StoreFile,
    storeLongVideo: (longVideo: PreparedLongVideo) => Promise<string | undefined>,
    onMediaStored: (attachment: PostMediaAttachment, stored: Pick<PostMediaAttachment, 'ipfsUrl' | 'storeTxHash'>) => void,
};

// Stores a post's files, but for the media stored already, and gives its text and media as the post then holds them.
// Undefined when one couldn't be stored.
export const storePostFiles = async (input: PostFilesInput): Promise<{ text: string, media: string[] } | undefined> => {
    const { text, attachments, storeText, storeMedia, store, storeLongVideo, onMediaStored } = input;
    const media = [...input.media];

    // One storeToIpfs transaction per media (unless kept in the post, without storing media on IPFS), or a long video's
    // pieces; media[index] is its attachment's.
    for (const [index, attachment] of attachments.entries()) {
        const { file, longVideo } = attachment;

        if (attachment.ipfsUrl || (!longVideo && !storeMedia)) continue;

        const stored = longVideo ? { ipfsUrl: await storeLongVideo(longVideo) } : await store(new Uint8Array(await file.arrayBuffer()));

        if (!stored?.ipfsUrl) return;

        onMediaStored(attachment, stored);
        media[index] = stored.ipfsUrl;
    }

    if (!storeText || !text) return { text, media };

    // After the media: when one of them couldn't be stored, the text isn't paid for in vain.
    const stored = await store(str2bytes(text));

    return stored?.ipfsUrl ? { text: stored.ipfsUrl, media } : undefined;
};

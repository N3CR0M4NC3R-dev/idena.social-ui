import { addFileToIpfs, type RpcClient } from './asyncUtils';
import { buildFirstPiece, buildLongVideoList } from './longVideo';
import type { PreparedLongVideo } from './longVideoPrepare';
import { confirmSentTx, recheckSentNonces, type TxSigner } from './signedTx';
import { storeFile, type StoredFile } from './storeFile';
import { DROPPED_TX, getFeePerGas, NODE_STOPPED, waitForStoreRoom, waitUntilMined } from './storePacing';

// Which pieces are paid for is only known to this page (longVideo.stored), so that a reload before the post is in a block
// could mean paying for them again.
export const KEEP_PAGE_OPEN = 'Don\'t reload or close this page until your video is posted and confirmed, or you could have to pay to store it again.';

// Whether one of a composer's or a post's attachments is a long video with pieces paid for.
export const holdsPaidPieces = (attachments: { longVideo?: PreparedLongVideo }[] = []) =>
    attachments.some(({ longVideo }) => longVideo && !longVideo.hostedByPoster && (longVideo.stored.length > 0 || !!longVideo.firstCid));

type StoreLongVideoInput = {
    rpcClient: RpcClient,
    address: string,
    signer: TxSigner,
    longVideo: PreparedLongVideo,
    // How many pieces are stored so far.
    onProgress: (done: number) => void,
    // For tests.
    wait?: (ms: number) => Promise<void>,
};

// Piece 1's IPFS url, or how many pieces are stored and why the next one isn't.
export type StoredLongVideo = { ipfsUrl: string, error?: undefined } | { ipfsUrl?: undefined, done: number, error: string };

// Stores a long video's pieces, piece 1 last (it lists the others' CIDs), and gives piece 1's IPFS url. Stored by the
// network, each piece is paid for with storeToIpfs, a few per block (storePacing.ts); kept on the poster's node, each
// is only added to its IPFS, for free. What's stored stays on longVideo: posting again after a failure goes on from
// there, without paying for it again.
//
// Paid for, it waits until every piece is in a block. A piece whose transaction is dropped before that would be in the
// post, but kept by nobody, and a post that fails could then be sent again with it. And with a private key, what pending
// pieces may still take is left out of the balance the post is sent with (sendSignedCall), so it could be refused, with
// the video already paid for.
export const storeLongVideo = async ({ rpcClient, address, signer, longVideo, onProgress, wait }: StoreLongVideoInput): Promise<StoredLongVideo> => {
    const { cut, details, stored, unmined, hostedByPoster } = longVideo;
    const total = cut.rest.length + 1;

    // Nonces are used in order, so the pieces after a dropped one can't have been stored either.
    const dropped = (index: number) => {
        stored.length = Math.min(stored.length, index);
        longVideo.firstCid = undefined;
        recheckSentNonces();

        return { done: index, error: `The next one's ${DROPPED_TX}` };
    };

    try {
        const startFeePerGas = hostedByPoster ? undefined : await getFeePerGas(rpcClient);

        for (let index = stored.length; index < total && !longVideo.firstCid; index++) {
            onProgress(index);

            if (startFeePerGas) {
                const droppedIndex = await waitForStoreRoom(rpcClient, address, startFeePerGas, { unmined, wait });

                if (droppedIndex !== undefined) return dropped(droppedIndex);
            }

            const isFirstPiece = index === cut.rest.length;
            const bytes = isFirstPiece ? buildFirstPiece(cut.head, buildLongVideoList(cut, details, stored, hostedByPoster)) : cut.rest[index];
            const { ipfsUrl, txHash, error, maybeStored }: Partial<StoredFile> = startFeePerGas
                ? await storeFile(rpcClient, bytes, address, signer)
                : { ipfsUrl: await addFileToIpfs(rpcClient, bytes) };

            if (maybeStored) return { done: index, error: 'The next one may have been stored: the node did not answer' };
            if (!ipfsUrl) return { done: index, error: error ? `The next one wasn't: ${error}` : 'Something went wrong' };

            const cid = ipfsUrl.slice('ipfs://'.length);

            if (isFirstPiece) {
                longVideo.firstCid = cid;
            } else {
                stored.push(cid);
            }

            if (txHash) {
                unmined.push({ index, txHash });
            }
        }

        if (unmined.length) {
            onProgress(total);

            const lastTxHash = unmined.at(-1)!.txHash;
            const droppedIndex = await waitUntilMined(rpcClient, unmined, wait);

            if (droppedIndex !== undefined) return dropped(droppedIndex);

            confirmSentTx(address, lastTxHash);
        }

        return { ipfsUrl: `ipfs://${longVideo.firstCid}` };
    } catch {
        return { done: longVideo.firstCid ? total : stored.length, error: NODE_STOPPED };
    }
};

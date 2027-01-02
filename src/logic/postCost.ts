import Decimal from 'decimal.js';
import { transactionType, type CallContractAttachment } from 'idena-sdk-js-lite';
import type { PostMediaAttachment } from '../App.exports';
import { estimateContractCall, type RpcClient, type StoreFile } from './asyncUtils';
import { buildFirstPiece, buildLongVideoList, PLACEHOLDER_CID } from './longVideo';
import type { PreparedLongVideo } from './longVideoPrepare';
import { estimateSignedCall, type CallContractArg, type TxSigner } from './signedTx';
import { estimateStoreFee } from './storeFile';
import { MAX_FEE_RISE } from './storePacing';
import { fileToDataUrl, getBase64FromDataUrl, getMakePostTransactionPayload, getSendMessageTransactionPayload, str2bytes } from './utils';

// Fees are shown rounded up, so that they don't look lower than they are.
export const formatFee = (value: Decimal) => value.toSignificantDigits(3, Decimal.ROUND_UP).toFixed();

// What a post, message, like or tip costs, in iDNA. The fees are about what is taken; most is what the balance must hold for
// the node to take every transaction (getMostNeeded).
export type PostCost = {
    storeFees: Decimal[],
    postFee: Decimal,
    amount: Decimal,
    total: Decimal,
    most: Decimal,
    balance: Decimal,
};

// signer: your own node or your key. With an address, the Idena Web App shows the max fee when you sign.
type PostCostInput = {
    signer: TxSigner,
    from: string,
    contract: string,
    method: string,
    text: string,
    tags: string[],
    storeText: boolean,
    attachments: PostMediaAttachment[],
    storeMedia: boolean,
    replyToPostId: string | null,
    channelId: string | null,
};

const rpcResult = async (rpcClient: RpcClient, method: string, params: unknown[]) => {
    const { result, error } = await rpcClient(method, params);

    if (error || result === undefined || result === null) {
        throw new Error(error?.message || `The node could not answer ${method}.`);
    }

    return result;
};

// The fees of storing every piece of a long video, piece 1 last. Pieces of one size cost the same, so each size is
// estimated once.
export const estimateLongVideoStoreFees = async (rpcClient: RpcClient, from: string, longVideo: PreparedLongVideo) => {
    const { cut, details, stored, firstCid } = longVideo;
    const firstPiece = buildFirstPiece(cut.head, buildLongVideoList(cut, details, cut.rest.map(() => PLACEHOLDER_CID)));
    // Pieces stored by an earlier attempt that stopped partway aren't stored again.
    const sizes = [...cut.rest.slice(stored.length).map((piece) => piece.length), ...(firstCid ? [] : [firstPiece.length])];
    const feeBySize = new Map<number, Decimal>();

    for (const size of new Set(sizes)) {
        feeBySize.set(size, await estimateStoreFee(rpcClient, from, size));
    }

    return sizes.map((size) => feeBySize.get(size)!);
};

// What the balance must hold for every transaction to be taken. The node takes each one only while the confirmed balance
// holds its amount and max fee (idena-go validateTotalCost; a storeToIpfs gets twice its fee as max fee), and sets
// nothing aside for the sender's pending transactions; a block then takes only the fee used.
// - Ordinary posts: every max fee summed, as idena-desktop does.
// - With a long video to store, that would be twice its whole cost, though its pieces are sent a few at a time
//   (storePacing.ts). It's the fees, plus the largest one again (the rest of a max fee, for the transaction sent when
//   the balance is lowest), with room for the fee rising while storing, then the post's max fee.
export const getMostNeeded = (storeFees: Decimal[], postMaxFee: Decimal, amount: Decimal, longVideo: boolean) => {
    const storeTotal = storeFees.reduce((sum, fee) => sum.add(fee), new Decimal(0));

    if (!longVideo) return storeTotal.mul(2).add(postMaxFee).add(amount);

    const largest = storeFees.reduce((max, fee) => Decimal.max(max, fee), new Decimal(0));

    return storeTotal.add(largest).mul(MAX_FEE_RISE).add(postMaxFee).add(amount);
};

type SendCostInput = {
    signer: TxSigner,
    from: string,
    contract: string,
    method: string,
    txAmount: Decimal,
    args: CallContractArg[],
    payload: CallContractAttachment,
    storeFees?: Decimal[],
    longVideo?: boolean,
};

// The cost of a contract call, by the same dry run makeCallTransaction sends it after, and of the files stored first.
// Nothing is sent. Throws with the contract's or the node's reason.
export const estimateSendCost = async (rpcClient: RpcClient, input: SendCostInput): Promise<PostCost> => {
    const { signer, from, contract, method, txAmount, args, payload, storeFees = [], longVideo = false } = input;
    const getTotal = (fee: Decimal) => storeFees.reduce((sum, storeFee) => sum.add(storeFee), fee).add(txAmount);

    if (signer.loginMethod === 'key') {
        const { fee, maxFee, leastBalance, balance, pendingCost } = await estimateSignedCall(rpcClient, from, signer.unlockKey, { type: transactionType.CallContractTx, to: contract, amount: txAmount, payload: payload.toBytes() });

        // A call alone can be sent with less than its whole max fee. After files, that would leave the balance they
        // leave too close to what the call's block needs (sendSignedCall), with the files already paid for.
        const most = storeFees.length ? getMostNeeded(storeFees, maxFee, txAmount, longVideo) : leastBalance;

        return { storeFees, postFee: fee, amount: txAmount, total: getTotal(fee), most: most.add(pendingCost), balance };
    }

    const { fee, maxFee } = await estimateContractCall(rpcClient, { from, contract, method, amount: txAmount.toNumber(), args });
    const { balance } = await rpcResult(rpcClient, 'dna_getBalance', [from]);

    return { storeFees, postFee: fee, amount: txAmount, total: getTotal(fee), most: getMostNeeded(storeFees, maxFee, txAmount, longVideo), balance: new Decimal(balance) };
};

// Estimates what submitMessageHandler will send, without sending anything. buildContent makes the message's content as
// it does, given what stores a file on IPFS: here nothing is, and a real CID's length stands in for the file's.
export const estimateMessageCost = async (rpcClient: RpcClient, input: { signer: TxSigner, from: string, contract: string, method: string }, buildContent: (store: StoreFile) => Promise<Uint8Array>) => {
    const storeFees: Decimal[] = [];

    const content = await buildContent(async (bytes) => {
        storeFees.push(await estimateStoreFee(rpcClient, input.from, bytes.length));

        return { ipfsUrl: `ipfs://${PLACEHOLDER_CID}` };
    });

    return estimateSendCost(rpcClient, { ...input, ...getSendMessageTransactionPayload(input.method, content), storeFees });
};

// Estimates what submitPostHandler will send, without sending anything. A real CID's length stands in for each stored
// file's: the fees are the same, and the files aren't uploaded only to show them.
export const estimatePostCost = async (rpcClient: RpcClient, input: PostCostInput): Promise<PostCost> => {
    const { signer, from, contract, method, text, tags, storeText, attachments, storeMedia, replyToPostId, channelId } = input;

    const storeFees: Decimal[] = [];
    let longVideo = false;

    const estimateStore = async (size: number) => {
        storeFees.push(await estimateStoreFee(rpcClient, from, size));

        return `ipfs://${PLACEHOLDER_CID}`;
    };

    const message = storeText && text ? await estimateStore(str2bytes(text).length) : text;

    const media: string[] = [];
    const mediaType: string[] = [];

    for (const attachment of attachments) {
        if (attachment.ipfsUrl) {
            media.push(attachment.ipfsUrl);
        } else if (attachment.longVideo) {
            // Kept only on the poster's node, its pieces are added to IPFS for free.
            if (!attachment.longVideo.hostedByPoster) {
                storeFees.push(...await estimateLongVideoStoreFees(rpcClient, from, attachment.longVideo));
                longVideo = true;
            }

            media.push(`ipfs://${PLACEHOLDER_CID}`);
        } else if (storeMedia) {
            media.push(await estimateStore(attachment.file.size));
        } else {
            media.push(getBase64FromDataUrl(await fileToDataUrl(attachment.file)).base64Media);
        }

        mediaType.push(attachment.file.type);
    }

    const call = getMakePostTransactionPayload(method, message, replyToPostId, channelId, media, mediaType, tags);

    return estimateSendCost(rpcClient, { signer, from, contract, method, ...call, storeFees, longVideo });
};

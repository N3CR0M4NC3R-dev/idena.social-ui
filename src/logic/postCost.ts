import Decimal from 'decimal.js';
import { StoreToIpfsAttachment, toHexString, transactionType } from 'idena-sdk-js-lite';
import type { PostMediaAttachment } from '../App.exports';
import { estimateContractCall, type RpcClient } from './asyncUtils';
import { fileToDataUrl, getBase64FromDataUrl, getMakePostTransactionPayload, str2bytes } from './utils';

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

// The bytes of a CID as ipfs_add and ipfs_cid give it: version 1 in base32 ("b", then RFC 4648 lowercase, unpadded).
export const cidToBytes = (cid: string) => {
    if (!cid.startsWith('b')) {
        throw new Error(`Not a version 1 CID: ${cid}`);
    }

    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;

    for (const char of cid.slice(1)) {
        const value = BASE32_ALPHABET.indexOf(char);

        if (value < 0) {
            throw new Error(`Not a base32 CID: ${cid}`);
        }

        buffer = ((buffer << 5) | value) & 0xffff;
        bits += 5;

        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }

    return Uint8Array.from(bytes);
};

// What a post made with RPC costs, in iDNA. The fees are about what is taken; most is what the balance must hold for
// the node to take every transaction, each needing its amount and max fee.
export type PostCost = {
    storeFees: Decimal[],
    postFee: Decimal,
    amount: Decimal,
    total: Decimal,
    most: Decimal,
    balance: Decimal,
};

type PostCostInput = {
    from: string,
    contract: string,
    method: string,
    text: string,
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

// Estimates what submitPostHandler will send, without sending anything. ipfs_cid gives the CID ipfs_add will, without
// storing the file, so each storeToIpfs transaction and the post's own argument are the ones that will be sent.
export const estimatePostCost = async (rpcClient: RpcClient, input: PostCostInput): Promise<PostCost> => {
    const { from, contract, method, text, storeText, attachments, storeMedia, replyToPostId, channelId } = input;

    const storeFees: Decimal[] = [];

    const estimateStore = async (bytes: Uint8Array) => {
        const cid: string = await rpcResult(rpcClient, 'ipfs_cid', [toHexString(bytes)]);
        const payload = new StoreToIpfsAttachment({ cid: cidToBytes(cid), size: bytes.length }).toBytes();
        const { txFee } = await rpcResult(rpcClient, 'bcn_estimateTx', [{ type: transactionType.StoreToIpfsTx, from, payload: toHexString(payload) }]);

        storeFees.push(new Decimal(txFee));

        return `ipfs://${cid}`;
    };

    const message = storeText && text ? await estimateStore(str2bytes(text)) : text;

    const media: string[] = [];
    const mediaType: string[] = [];

    for (const attachment of attachments) {
        if (attachment.ipfsUrl) {
            media.push(attachment.ipfsUrl);
        } else if (storeMedia) {
            media.push(await estimateStore(new Uint8Array(await attachment.file.arrayBuffer())));
        } else {
            media.push(getBase64FromDataUrl(await fileToDataUrl(attachment.file)).base64Media);
        }

        mediaType.push(attachment.file.type);
    }

    const { txAmount, args } = getMakePostTransactionPayload(method, message, replyToPostId, channelId, media, mediaType);

    // The same dry run makeCallTransaction sends the post after, so its max fee is the one sent.
    const { fee: postFee, maxFee: postMaxFee } = await estimateContractCall(rpcClient, { from, contract, method, amount: txAmount.toNumber(), args });

    const { balance } = await rpcResult(rpcClient, 'dna_getBalance', [from]);

    const storeTotal = storeFees.reduce((sum, fee) => sum.add(fee), new Decimal(0));

    return {
        storeFees,
        postFee,
        amount: txAmount,
        total: storeTotal.add(postFee).add(txAmount),
        // The node gives a storeToIpfs transaction twice its fee as max fee.
        most: storeTotal.mul(2).add(postMaxFee).add(txAmount),
        balance: new Decimal(balance),
    };
};

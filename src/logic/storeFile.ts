import Decimal from 'decimal.js';
import { StoreToIpfsAttachment, toHexString, transactionType } from 'idena-sdk-js-lite';
import { addFileToIpfs, storeCidToIpfs, type RpcClient } from './asyncUtils';
import { PLACEHOLDER_CID } from './longVideo';
import { estimateTxFee, findUnsureTx, isNodeRefusal, sendSignedTx, wait, type SentTx, type TxFields, type TxSigner, type UnlockKey, type UnsureTx } from './signedTx';

// Storing a file on IPFS, paid for with a storeToIpfs transaction, so that about 20% of the network's nodes fetch a copy.
// Logged in with your own node, the node adds and pins the file (ipfs_add), then signs the transaction
// (dna_storeToIpfs). Logged in with a private key, this browser signs it, and sends it along with the file
// (dna_sendToIpfs): the public node allows that, but not ipfs_add. It doesn't pin the file, so nobody is bound to keep it.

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

export const getStoreTxFields = ({ cid, size }: { cid: string, size: number }): TxFields => ({
    type: transactionType.StoreToIpfsTx,
    // No recipient.
    to: '',
    amount: new Decimal(0),
    payload: new StoreToIpfsAttachment({ cid: cidToBytes(cid), size }).toBytes(),
});

// The fee of storing a file of [size] bytes: it depends on the size and the transaction's own size, the same for any
// CID of the same length, so the file needn't be sent to the node.
export const estimateStoreFee = (rpcClient: RpcClient, from: string, size: number) =>
    estimateTxFee(rpcClient, from, getStoreTxFields({ cid: PLACEHOLDER_CID, size }));

// The storeToIpfs transactions that may have been sent, their answers lost, by sender and CID, until it's known.
const unsureStores = new Map<string, UnsureTx>();

// For tests.
export const forgetUnsureStores = () => unsureStores.clear();

// Signs a storeToIpfs transaction with the key you logged in with and sends it, with the file unless the node has it
// already. One sent before for the same file that may have arrived is looked for first: the file is only paid for again
// once the node is known not to have it. Throws when the node gives no fee.
export const sendStoreTx = async (rpcClient: RpcClient, address: string, unlockKey: UnlockKey, { cid, size }: { cid: string, size: number }, file?: Uint8Array): Promise<SentTx> => {
    const storeKey = `${address.toLowerCase()} ${cid}`;
    const unsure = unsureStores.get(storeKey);

    if (unsure) {
        const found = await findUnsureTx(rpcClient, unsure);

        if (found === undefined) return { error: 'The node did not answer.', maybeSent: true, unsure };

        unsureStores.delete(storeKey);

        if (found) return { txHash: found };
    }

    const fields = getStoreTxFields({ cid, size });
    const fee = await estimateTxFee(rpcClient, address, fields);
    // Twice the fee as max fee, as a node does: the gas price may change before the transaction is in a block.
    const sent = await sendSignedTx(rpcClient, address, unlockKey, fields, fee.mul(2), file);

    if (sent.unsure) unsureStores.set(storeKey, sent.unsure);

    return sent;
};

const NODE_CHECK_TRIES = 3;
const NODE_CHECK_WAIT_MS = 2000;

// Whether a restricted node takes files with their signed transaction: other nodes than the default one can be logged in
// with. Asked without a transaction or a file, a node that does says they're missing, and nothing is stored.
export const canSendFiles = async (rpcClient: RpcClient) => {
    for (let tries = 1; ; tries++) {
        // skipStateUpdate: a method the node blocks answers 403, which isn't the node being unavailable.
        const { error } = await rpcClient('dna_sendToIpfs', [{}], true);

        if (error?.message === 'all fields are required') return true;

        if (isNodeRefusal(error) || tries === NODE_CHECK_TRIES) return false;

        await wait(NODE_CHECK_WAIT_MS);
    }
};

const getStoreError = (reason?: string) =>
    reason?.includes('insufficient funds') ? 'there isn\'t enough iDNA to store it on IPFS' : (reason || 'it could not be stored on IPFS').replace(/\.$/, '');

const MAYBE_STORED = 'the node did not answer, so the file may have been stored after all. Trying again looks for it first, so that it isn\'t paid for twice';

// txHash: the transaction's, when this browser signed it. maybeStored: the node's answer was lost, and the file may be
// stored, and paid for. Storing it again finds out (sendStoreTx).
export type StoredFile = { ipfsUrl: string, txHash?: string, error?: undefined, maybeStored?: undefined } | { ipfsUrl?: undefined, txHash?: undefined, error: string, maybeStored?: boolean };

// Stores a file and pays for it. Gives its IPFS url, or why it wasn't stored, to be shown after "wasn't sent: ".
export const storeFile = async (rpcClient: RpcClient, bytes: Uint8Array, address: string, signer: TxSigner): Promise<StoredFile> => {
    if (signer.loginMethod === 'rpc') {
        const ipfsUrl = await addFileToIpfs(rpcClient, bytes);

        if (!ipfsUrl) return { error: 'your node could not add the file to its IPFS' };

        const { error } = await storeCidToIpfs(rpcClient, ipfsUrl.slice('ipfs://'.length), address);

        return error ? { error: getStoreError(error) } : { ipfsUrl };
    }

    // The Idena Web App only sends the transaction, so the file would reach no node.
    if (signer.loginMethod === 'address') {
        return { error: 'storing files on IPFS takes a login with a private key or your own node' };
    }

    // The node only works out the CID, storing nothing.
    const { result: cid } = await rpcClient('ipfs_cid', [toHexString(bytes)], true);

    if (typeof cid !== 'string' || !cid) return { error: 'the node did not answer' };

    try {
        const { error, txHash, maybeSent } = await sendStoreTx(rpcClient, address, signer.unlockKey, { cid, size: bytes.length }, bytes);

        if (maybeSent) return { error: MAYBE_STORED, maybeStored: true };

        return error ? { error: getStoreError(error) } : { ipfsUrl: `ipfs://${cid}`, txHash };
    } catch (error) {
        return { error: getStoreError(error instanceof Error ? error.message : undefined) };
    }
};

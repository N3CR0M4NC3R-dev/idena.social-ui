import { CallContractAttachment, contractArgumentFormat, privateKeyToAddress, publicKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import { keccak256 } from './keccak';
import { getPayloadWithIndexerApiOrRpc, getPubkeyWithRpc, type RpcClient } from './asyncUtils';

const contract = '0x' + '33'.repeat(20);
const privateKey = '0x' + '11'.repeat(32);
const otherKey = '0x' + '22'.repeat(32);
const address = privateKeyToAddress(privateKey).toLowerCase();
const otherAddress = privateKeyToAddress(otherKey).toLowerCase();

const toHex = (bytes: Uint8Array | number[]) => '0x' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const attachment = new CallContractAttachment({ method: 'makePost' }).setArgs([{ index: 0, format: contractArgumentFormat.String, value: '{"message":"hi"}' }]);
const signedTx = (key: string, nonce: number) => new Transaction({ type: transactionType.CallContractTx, to: contract, amount: 0, payload: attachment.toBytes(), nonce, epoch: 1, maxFee: 1 }).sign(key);
const tx = signedTx(privateKey, 1);
const otherTx = signedTx(otherKey, 1);
const hashOf = (transaction: Transaction) => '0x' + keccak256(transaction.toBytes());
const txHash = hashOf(tx);

const varint = (value: number) => {
    const bytes = [];
    for (; value > 0x7f; value >>>= 7) bytes.push((value & 0x7f) | 0x80);
    return [...bytes, value];
};

// A block's body as a node keeps it on IPFS (models.ProtoBlockBody): its transactions, each in field 1.
const blockBody = (...transactions: Transaction[]) => toHex(transactions.flatMap((transaction) => {
    const bytes = transaction.toBytes();
    return [0x0a, ...varint(bytes.length), ...bytes];
}));

// A node that answers the methods given, and refuses the others, as restricted.idena.io refuses bcn_transactions.
const fakeNode = (answers: Record<string, unknown>) => {
    const calls: string[] = [];
    const client = (async (method: string) => {
        calls.push(method);
        return method in answers ? { result: answers[method] } : { error: new Error('Response status: 403') };
    }) as unknown as RpcClient;
    return { client, calls };
};

const block = { ipfsCid: 'bafy', transactions: [hashOf(otherTx), txHash] };

describe('getPubkeyWithRpc', () => {
    it('reads the key from a transaction the account sent, without asking for its list of transactions', async () => {
        const { client, calls } = fakeNode({ bcn_transaction: { from: address, blockHash: '0xb1' }, bcn_block: block, ipfs_get: blockBody(otherTx, tx) });

        const pubkey = await getPubkeyWithRpc(client, address, txHash);

        expect(publicKeyToAddress(pubkey).toLowerCase()).toBe(address);
        expect(calls).toEqual(['bcn_transaction', 'bcn_block', 'ipfs_get']);
    });

    it('ignores a known transaction another account sent', async () => {
        const { client } = fakeNode({ bcn_transaction: { from: otherAddress, blockHash: '0xb1' }, bcn_block: block, ipfs_get: blockBody(otherTx, tx) });

        expect(await getPubkeyWithRpc(client, address, txHash)).toBe('');
    });

    it('refuses a key that isn\'t the account\'s', async () => {
        const { client } = fakeNode({ bcn_transaction: { from: address, blockHash: '0xb1' }, bcn_block: block, ipfs_get: blockBody(tx, otherTx) });

        expect(await getPubkeyWithRpc(client, address, txHash)).toBe('');
    });

    it('finds a transaction in the node\'s list for the account when none is known', async () => {
        const { client, calls } = fakeNode({
            bcn_transactions: { transactions: [{ from: otherAddress, hash: hashOf(otherTx), blockHash: '0xb1' }, { from: address, hash: txHash, blockHash: '0xb1' }] },
            bcn_block: block,
            ipfs_get: blockBody(otherTx, tx),
        });

        const pubkey = await getPubkeyWithRpc(client, address);

        expect(publicKeyToAddress(pubkey).toLowerCase()).toBe(address);
        expect(calls[0]).toBe('bcn_transactions');
    });

    it('is empty when the node lists no transactions and none is known', async () => {
        expect(await getPubkeyWithRpc(fakeNode({}).client, address)).toBe('');
    });
});

describe('getPayloadWithIndexerApiOrRpc', () => {
    const expected = { txHash, contract, method: 'makePost', sender: address };
    const nodeTx = { hash: txHash, type: 'callContract', from: address, to: contract, payload: toHex(attachment.toBytes()) };
    const decoded = (args: Uint8Array[] | undefined) => args && new TextDecoder().decode(args[0]);
    const indexerServes = (raw: string) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ result: raw })));

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('takes the indexer\'s copy when it\'s the transaction, without asking the node', async () => {
        indexerServes(tx.toHex(true));
        const { client, calls } = fakeNode({ bcn_transaction: nodeTx });

        expect(decoded(await getPayloadWithIndexerApiOrRpc('https://indexer', client, expected))).toBe('{"message":"hi"}');
        expect(calls).toEqual([]);
    });

    it('reads the node\'s copy when the indexer serves the call data alone', async () => {
        indexerServes(toHex(attachment.toBytes()));
        const { client } = fakeNode({ bcn_transaction: nodeTx });

        expect(decoded(await getPayloadWithIndexerApiOrRpc('https://indexer', client, expected))).toBe('{"message":"hi"}');
    });

    it('is undefined when the node can\'t be reached either', async () => {
        indexerServes(toHex(attachment.toBytes()));

        expect(await getPayloadWithIndexerApiOrRpc('https://indexer', fakeNode({}).client, expected)).toBeUndefined();
        expect(await getPayloadWithIndexerApiOrRpc('https://indexer', undefined, expected)).toBeUndefined();
    });
});

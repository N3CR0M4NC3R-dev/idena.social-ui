import { CallContractAttachment, contractArgumentFormat, privateKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import { keccak256 } from './keccak';
import {
    findEvent,
    findIdentityEvent,
    isLaterLikeAction,
    readId,
    readIdentityDetails,
    readIndexerEvents,
    readPostContent,
    readPostIdText,
    readRawTxPayload,
    readRpcEvents,
    readRpcTxPayload,
    tipToBaseUnits,
    unverifiedDetails,
    type LikeAction,
} from './contract';

const contract = '0x1111111111111111111111111111111111111111';
const caller = '0x2222222222222222222222222222222222222222';
const privateKey = '0x' + '11'.repeat(32);
const sender = privateKeyToAddress(privateKey).toLowerCase();

const utf8Hex = (text: string) => '0x' + Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');

describe('events', () => {
    it('reads a node receipt\'s events, only the contract\'s own', () => {
        const events = readRpcEvents([
            { contract, event: 'makePost', args: [caller, '0x01'] },
            { contract: '0x3333333333333333333333333333333333333333', event: 'deletePost', args: [caller, '0x01'] },
            { event: 'identity', args: [caller] },
        ], contract);

        expect(events.map((event) => event.event)).toEqual(['makePost', 'identity']);
    });

    it('reads the indexer\'s events', () => {
        expect(readIndexerEvents([{ eventName: 'like', data: [caller, '0x02'] }, { eventName: 3 }])).toEqual([{ event: 'like', args: [caller, '0x02'] }]);
        expect(readIndexerEvents(undefined)).toEqual([]);
    });

    it('picks events by name, and only the caller\'s identity event', () => {
        const events = [
            { event: 'identity', args: ['0x3333333333333333333333333333333333333333', '0x', '0x08000000', '0x05000000'] },
            { event: 'makePost', args: [caller, '0x01'] },
            { event: '_identity', args: [caller, '0x0de0b6b3a7640000', '0x08000000', '0x05000000'] },
        ];

        expect(findEvent(events, 'makePost')?.args[1]).toBe('0x01');
        expect(findIdentityEvent(events, caller)?.event).toBe('_identity');
        expect(findIdentityEvent(events.slice(0, 2), caller)).toBeUndefined();
    });

    it('reads identity details; a missing or failed lookup is unverified', () => {
        expect(readIdentityDetails({ event: 'identity', args: [caller, '0x0de0b6b3a7640000', '0x08000000', '0x2c010000'] })).toEqual({ stake: 1, state: 'Human', age: 300 });
        expect(readIdentityDetails({ event: 'identity', args: [caller, '0x', '0x00000000', '0x00000000'] })).toEqual(unverifiedDetails);
        expect(readIdentityDetails(undefined)).toEqual(unverifiedDetails);
        expect(readIdentityDetails({ event: 'identity', args: [caller, '0x', '0x09000000', '0x00000000'] })).toEqual(unverifiedDetails);
    });

    it('reads ids: 16 bytes little-endian, from 1', () => {
        expect(readId('0x01000000000000000000000000000000')).toBe('1');
        expect(readId('0x00000000010000000000000000000000')).toBe('4294967296');
        expect(readId('0x00000000000000000000000000000000')).toBeUndefined();
        expect(readId('0x' + '01'.repeat(17))).toBeUndefined();
        expect(readId(undefined)).toBeUndefined();
    });

    it('reads post ids written as text', () => {
        expect(readPostIdText(utf8Hex('42'))).toBe('42');
        expect(readPostIdText('0x')).toBe('');
        expect(readPostIdText(utf8Hex('042'))).toBeUndefined();
        expect(readPostIdText(utf8Hex('4a'))).toBeUndefined();
    });
});

describe('post content', () => {
    const encode = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

    it('reads a post\'s message and media', () => {
        expect(readPostContent(encode({ message: 'hi', replyToPostId: '1' }))).toEqual({ message: 'hi', media: [], mediaType: [], tags: [] });
        expect(readPostContent(encode({ media: ['ipfs://x'], mediaType: ['image/png'] }))).toEqual({ message: '', media: ['ipfs://x'], mediaType: ['image/png'], tags: [] });
        expect(readPostContent(encode({ message: 'hi', tags: ['a', 'b'] }))).toEqual({ message: 'hi', media: [], mediaType: [], tags: [] });
        expect(readPostContent(encode({ message: 'hi', tags: null }))).toEqual({ message: 'hi', media: [], mediaType: [], tags: [] });
    });

    it('reads the tagged addresses, each once and in lowercase, and leaves out what isn\'t one', () => {
        const tagged = '0x' + 'ab'.repeat(20);

        expect(readPostContent(encode({ message: 'hi', tags: [caller, 'alice', '0x' + 'AB'.repeat(20), tagged, '', '0x12'] }))?.tags).toEqual([caller, tagged]);
    });

    it('refuses what the contract refuses', () => {
        expect(readPostContent(encode({ message: '' }))).toBeUndefined();
        expect(readPostContent(encode({ message: 'hi', media: ['ipfs://x'] }))).toBeUndefined();
        expect(readPostContent(encode({ message: 3 }))).toBeUndefined();
        expect(readPostContent(encode({ message: 'hi', media: [1], mediaType: ['image/png'] }))).toBeUndefined();
        expect(readPostContent(encode({ message: 'hi', tags: 'a' }))).toBeUndefined();
        expect(readPostContent(encode({ message: 'hi', tags: { a: 'b' } }))).toBeUndefined();
        expect(readPostContent(encode({ message: 'hi', tags: [1] }))).toBeUndefined();
        expect(readPostContent(encode('[1]'))).toBeUndefined();
        expect(readPostContent(encode('{'))).toBeUndefined();
        expect(readPostContent(new Uint8Array([0xff]))).toBeUndefined();
        expect(readPostContent(undefined)).toBeUndefined();
    });
});

describe('payloads', () => {
    const attachment = new CallContractAttachment({ method: 'makePost' }).setArgs([{ index: 0, format: contractArgumentFormat.String, value: '{"message":"hi"}' }]);
    const tx = new Transaction({ type: transactionType.CallContractTx, to: contract, amount: 0, payload: attachment.toBytes(), nonce: 1, epoch: 1, maxFee: 1 }).sign(privateKey);
    const raw = tx.toHex(true);
    const txHash = '0x' + keccak256(tx.toBytes());
    const expected = { txHash, contract, method: 'makePost', sender };

    it('reads a raw transaction that hashes to the transaction\'s hash', () => {
        const args = readRawTxPayload(raw, expected);
        expect(new TextDecoder().decode(args?.[0])).toBe('{"message":"hi"}');
    });

    it('refuses a raw transaction that isn\'t the one expected', () => {
        expect(readRawTxPayload(raw, { ...expected, txHash: '0x' + '00'.repeat(32) })).toBeUndefined();
        expect(readRawTxPayload(raw, { ...expected, contract: caller })).toBeUndefined();
        expect(readRawTxPayload(raw, { ...expected, method: 'sendMessage' })).toBeUndefined();
        expect(readRawTxPayload(raw, { ...expected, sender: caller })).toBeUndefined();
        expect(readRawTxPayload('0xzz', expected)).toBeUndefined();
        expect(readRawTxPayload(undefined, expected)).toBeUndefined();
    });

    it('reads and checks a node\'s transaction', () => {
        const json = { hash: txHash, type: 'callContract', from: sender, to: contract, payload: '0x' + Array.from(attachment.toBytes(), (byte) => byte.toString(16).padStart(2, '0')).join('') };

        expect(new TextDecoder().decode(readRpcTxPayload(json, expected)?.[0])).toBe('{"message":"hi"}');
        expect(readRpcTxPayload({ ...json, type: 'send' }, expected)).toBeUndefined();
        expect(readRpcTxPayload({ ...json, from: caller }, expected)).toBeUndefined();
        expect(readRpcTxPayload({ ...json, to: caller }, expected)).toBeUndefined();
        expect(readRpcTxPayload({ ...json, hash: '0x' + '00'.repeat(32) }, expected)).toBeUndefined();
        expect(readRpcTxPayload(null, expected)).toBeUndefined();
    });
});

describe('tips', () => {
    it('converts iDNA to base units', () => {
        expect(tipToBaseUnits('1.5')?.baseUnits).toBe('1500000000000000000');
        expect(tipToBaseUnits('0.5')?.baseUnits).toBe('500000000000000000');
        expect(tipToBaseUnits('.000000000000000001')?.baseUnits).toBe('1');
        expect(tipToBaseUnits('2')?.amount.toString()).toBe('2');
        expect(tipToBaseUnits('1.25')?.amount.toString()).toBe('1.25');
        expect(tipToBaseUnits('999999999999')?.baseUnits).toBe('999999999999000000000000000000');
    });

    it('refuses what can\'t be sent', () => {
        for (const input of ['', '0', '0.0', '-1', '+1', '1e18', '0x10', '1.0000000000000000001', '1,5', '1000000000000', '.', 'abc']) {
            expect(tipToBaseUnits(input)).toBeUndefined();
        }
    });
});

describe('likes', () => {
    const action = (txHash: string, timestamp: number, liked = true): LikeAction => ({ txHash, postId: '1', liker: caller, liked, timestamp, likerDetails_atTimeOfLike: unverifiedDetails });

    it('keeps the latest action', () => {
        expect(isLaterLikeAction(undefined, action('a', 10), false)).toBe(true);
        expect(isLaterLikeAction(action('a', 10), action('b', 11, false), false)).toBe(true);
        expect(isLaterLikeAction(action('b', 11), action('a', 10), true)).toBe(false);
    });

    it('within a block, trusts only the forward scan\'s order', () => {
        expect(isLaterLikeAction(action('a', 10), action('b', 10, false), true)).toBe(true);
        expect(isLaterLikeAction(action('a', 10), action('b', 10, false), false)).toBe(false);
        expect(isLaterLikeAction(action('a', 10), action('a', 10), true)).toBe(false);
    });
});

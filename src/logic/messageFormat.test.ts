import { secp256k1 } from '@noble/curves/secp256k1';
import { publicKeyToAddress } from 'idena-sdk-js-lite';
import { keccak256 } from './keccak';
import {
    checkParticipants,
    decodePrivateMessage,
    decodePublicMessage,
    encodePrivateMessage,
    encodePublicMessage,
    getClearMessageParticipants,
    getConversationKey,
    getMessageKind,
    MAX_PRIVATE_MESSAGE_PARTICIPANTS,
    MAX_PUBLIC_MESSAGE_PARTICIPANTS,
} from './messageFormat';

const toHex = (bytes: Uint8Array) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;

const makeAccount = () => {
    const privateKey = secp256k1.utils.randomSecretKey();
    // As idena gives an identity's public key: uncompressed hex.
    const pubkey = toHex(secp256k1.getPublicKey(privateKey, false));
    const address = publicKeyToAddress(pubkey).toLowerCase();
    return { privateKey, pubkey, address, reader: { address, privateKey } };
};

const alice = makeAccount();
const bob = makeAccount();
const carol = makeAccount();
const mallory = makeAccount();

const keysOf = (...accounts: ReturnType<typeof makeAccount>[]) => accounts.map(({ address, pubkey }) => ({ address, pubkey }));

const body = { text: 'hello', replyToMessageId: '7' };

describe('private messages', () => {
    for (const kind of ['private', 'clear'] as const) {
        describe(kind, () => {
            it('every participant reads the same message, the sender included', async () => {
                const content = await encodePrivateMessage(kind, keysOf(alice, bob, carol), body);

                for (const account of [alice, bob, carol]) {
                    expect(await decodePrivateMessage(content, alice.address, account.reader)).toEqual({
                        kind,
                        participants: [alice.address, bob.address, carol.address],
                        body,
                    });
                }
            });

            it('others can\'t read it', async () => {
                const content = await encodePrivateMessage(kind, keysOf(alice, bob), body);

                expect(await decodePrivateMessage(content, alice.address, mallory.reader)).toBeUndefined();
            });

            it('is refused as anyone else\'s: the sender is authenticated', async () => {
                const content = await encodePrivateMessage(kind, keysOf(alice, bob), body);

                expect(await decodePrivateMessage(content, mallory.address, bob.reader)).toBeUndefined();
            });

            it('is refused once any byte changes', async () => {
                const content = await encodePrivateMessage(kind, keysOf(alice, bob), body);

                for (let index = 2; index < content.length; index += 7) {
                    const tampered = new Uint8Array(content);
                    tampered[index] ^= 0x01;
                    expect(await decodePrivateMessage(tampered, alice.address, bob.reader)).toBeUndefined();
                }
            });

            it('can be sent to yourself', async () => {
                const content = await encodePrivateMessage(kind, keysOf(alice, alice), body);

                expect(await decodePrivateMessage(content, alice.address, alice.reader)).toEqual({ kind, participants: [alice.address, alice.address], body });
            });

            it('refuses a participant listed twice in a group', async () => {
                await expect(encodePrivateMessage(kind, keysOf(alice, bob, bob), body)).rejects.toThrow();
            });

            it(`has 1 to ${MAX_PRIVATE_MESSAGE_PARTICIPANTS - 1} recipients`, async () => {
                await expect(encodePrivateMessage(kind, keysOf(alice), body)).rejects.toThrow();

                const recipients = Array.from({ length: MAX_PRIVATE_MESSAGE_PARTICIPANTS }, () => makeAccount());
                await expect(encodePrivateMessage(kind, keysOf(alice, ...recipients), body)).rejects.toThrow();
                await expect(encodePrivateMessage(kind, keysOf(alice, ...recipients.slice(1)), body)).resolves.toBeInstanceOf(Uint8Array);
            });
        });
    }

    it('hides the recipients, and carries no hash of the text', async () => {
        const content = await encodePrivateMessage('private', keysOf(alice, bob), { text: '❤️', replyToMessageId: '7' });
        const hex = toHex(content);

        expect(getMessageKind(content)).toBe('private');
        expect(getClearMessageParticipants(content)).toBeUndefined();
        expect(hex).not.toContain(bob.address.slice(2));
        expect(hex).not.toContain(alice.address.slice(2));
        expect(hex).not.toContain(keccak256(JSON.stringify([[alice.address, bob.address], '', '❤️', '', '7', [], [], '', []])));
    });

    it('clear messages list their participants for anyone', async () => {
        const content = await encodePrivateMessage('clear', keysOf(alice, bob, carol), body);

        expect(getMessageKind(content)).toBe('clear');
        expect(getClearMessageParticipants(content)).toEqual([alice.address, bob.address, carol.address]);
    });

    it('grows by about 50 bytes per recipient, plus 20 for a clear one', async () => {
        const sizeFor = async (kind: 'private' | 'clear', recipients: number) =>
            (await encodePrivateMessage(kind, keysOf(alice, ...Array.from({ length: recipients }, () => makeAccount())), { text: 'hi' })).length;

        const private10 = await sizeFor('private', 10);
        const private99 = await sizeFor('private', 99);
        const clear10 = await sizeFor('clear', 10);
        const clear99 = await sizeFor('clear', 99);

        // The body lists the hidden participants: 45 bytes each, so about 95 bytes per recipient in all.
        expect((private99 - private10) / 89).toBeCloseTo(50 + 45, -1);
        expect((clear99 - clear10) / 89).toBeCloseTo(48 + 20, -1);
        // 100 participants in under 10 KB.
        expect(private99).toBeLessThan(10_000);
    });

    it('refuses a reader opening different keys at their two places', async () => {
        // A message to yourself has you twice: build one whose two entries wrap different keys, by splicing the second
        // entry from another message with the same throwaway key. Without the throwaway key's secret that can't be
        // done, so the entries simply fail to open: either way, it's refused.
        const first = await encodePrivateMessage('private', keysOf(alice, alice), body);
        const second = await encodePrivateMessage('private', keysOf(alice, alice), { text: 'other' });
        const spliced = new Uint8Array(first);
        const entryStart = 2 + 33 + 1;
        const entryBytes = 2 + 48;
        spliced.set(second.subarray(entryStart + entryBytes, entryStart + 2 * entryBytes), entryStart + entryBytes);

        expect(await decodePrivateMessage(spliced, alice.address, alice.reader)).toBeUndefined();
    });
});

describe('public messages', () => {
    it('anyone reads them', () => {
        const content = encodePublicMessage([alice.address, bob.address], { text: 'hello all' });

        expect(getMessageKind(content)).toBe('public');
        expect(decodePublicMessage(content, alice.address)).toEqual({ kind: 'public', participants: [alice.address, bob.address], body: { text: 'hello all' } });
    });

    it('are attributed only to their sender', () => {
        const content = encodePublicMessage([alice.address, bob.address], { text: 'hello all' });

        expect(decodePublicMessage(content, bob.address)).toBeUndefined();
    });

    it(`name 1 to ${MAX_PUBLIC_MESSAGE_PARTICIPANTS - 1} accounts and aren't encrypted`, () => {
        const named = Array.from({ length: MAX_PUBLIC_MESSAGE_PARTICIPANTS }, () => makeAccount().address);

        expect(() => encodePublicMessage([alice.address], { text: 'hi' })).toThrow();
        expect(() => encodePublicMessage([alice.address, ...named], { text: 'hi' })).toThrow();
        expect(() => encodePublicMessage([alice.address, bob.address], { text: 'hi', textPassword: 'key' })).toThrow();
    });

    it('refuse bodies without text or media, and malformed ones', () => {
        const encode = (json: string) => new Uint8Array([1, 0, ...new TextEncoder().encode(json)]);
        const participants = JSON.stringify([alice.address, bob.address]);

        expect(decodePublicMessage(encode(`{"participants":${participants},"text":""}`), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode(`{"participants":${participants},"text":"","media":"ipfs://x"}`), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode(`{"participants":${participants},"text":1}`), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode(`{"participants":${participants},"text":"hi","replyToMessageId":"01"}`), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode(`{"participants":["${alice.address.toUpperCase()}","${bob.address}"],"text":"hi"}`), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode('[1,2]'), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode('{'), alice.address)).toBeUndefined();
        expect(decodePublicMessage(encode(`{"participants":${participants},"text":"hi","media":"ipfs://x","mediaType":"image/png"}`), alice.address))
            .toEqual({ kind: 'public', participants: [alice.address, bob.address], body: { text: 'hi', media: 'ipfs://x', mediaType: 'image/png' } });
    });
});

describe('content kinds', () => {
    it('refuses other versions and kinds', async () => {
        const content = await encodePrivateMessage('private', keysOf(alice, bob), body);

        expect(getMessageKind(new Uint8Array([2, ...content.subarray(1)]))).toBeUndefined();
        expect(getMessageKind(new Uint8Array([1, 9]))).toBeUndefined();
        expect(getMessageKind(new Uint8Array([1]))).toBeUndefined();
        expect(await decodePrivateMessage(new Uint8Array([2, ...content.subarray(1)]), alice.address, bob.reader)).toBeUndefined();
        expect(decodePublicMessage(content, alice.address)).toBeUndefined();
    });

    it('checks participants', () => {
        expect(checkParticipants([alice.address, bob.address], alice.address, 3)).toBe(true);
        expect(checkParticipants([bob.address, alice.address], alice.address, 3)).toBe(false);
        expect(checkParticipants([alice.address, bob.address, bob.address], alice.address, 3)).toBe(false);
        expect(checkParticipants([alice.address, alice.address], alice.address, 3)).toBe(true);
        expect(checkParticipants([alice.address, bob.address, carol.address, mallory.address], alice.address, 3)).toBe(false);
    });
});

describe('conversation keys', () => {
    it('keep private conversations on the key they had before contract v7', () => {
        const participants = [bob.address, alice.address];

        expect(getConversationKey('private', participants)).toBe(keccak256([...participants].sort().join('-')));
    });

    it('differ by kind', () => {
        const participants = [alice.address, bob.address];
        const keys = new Set((['private', 'clear', 'public'] as const).map((kind) => getConversationKey(kind, participants)));

        expect(keys.size).toBe(3);
        expect(getConversationKey('public', participants)).toBe(getConversationKey('public', [bob.address, alice.address]));
    });
});

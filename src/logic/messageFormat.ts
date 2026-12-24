import { secp256k1 } from '@noble/curves/secp256k1';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { hexToUint8Array } from 'idena-sdk-js-lite';
import { keccak256 } from './keccak';

// The content of a message sent to contract v7: the bytes sendMessage and sendPublicMessage take as their second
// argument. The contract never reads them, so the format is the UI's own, and a new version byte can change it without
// deploying a contract.
//
// Public (sendPublicMessage): [version][kind 0][the body as UTF-8 JSON, participants included]. Anyone can read it.
//
// Private (sendMessage): the body is encrypted once, with a random message key, and every participant gets that key
// wrapped for them: the sender too, first, so they can read what they sent.
//   [version][kind][throwaway public key, 33][participant count, 1]
//   [clear kind only: count x participant address, 20]
//   count x ([private kind only: view tag, 2][wrapped message key, 48])
//   [key commitment, 32][nonce, 12][encrypted body]
// - One throwaway key per message. Each participant's wrapping key and view tag come from HKDF-SHA256 of the ECDH
//   secret between the throwaway key and the participant's key, bound to both public keys, and the wrapping key to the
//   participant's place in the list too.
// - Private kind: the participants are inside the encrypted body. A reader does one key computation per message, and
//   tries only the entries whose 2-byte view tag matches theirs; nobody else can tell whom an entry is for. About 1 in
//   65,536 other entries matches by chance: opening it then fails.
// - Clear kind: the participants are in the header, so readers find their entry by address, with no key computation,
//   and everyone can see who talks to whom.
// - Key commitment: HKDF of the message key, which every reader checks, so a sender can't give readers different keys
//   that open the one ciphertext to different texts (AES-GCM alone doesn't rule that out).
// - The body is AES-256-GCM with the sender's address and the whole header as additional data: nothing in the header can
//   be changed, and nobody can send another person's message as their own.
// - No hash of the plaintext anywhere: messages from before contract v7 carried one, which gave away likes and short texts.

export const MESSAGE_FORMAT_VERSION = 1;

// Private messages hide their recipients (view tags); clear ones list them in the header; public ones aren't encrypted.
export type MessageKind = 'public' | 'private' | 'clear';

const KIND_BYTES: Record<MessageKind, number> = { public: 0, private: 1, clear: 2 };

// The most participants a message can have, its sender included. Every entry costs each reader a check, and anyone with
// your public key can make all of a message's view tags match yours: the cap bounds that work. Public messages notify
// everyone they name, so they name fewer.
export const MAX_PRIVATE_MESSAGE_PARTICIPANTS = 100;
export const MAX_PUBLIC_MESSAGE_PARTICIPANTS = 20;

export type MessageBody = {
    text: string,
    // The AES-GCM key of text or media stored on IPFS, encrypted there. Private messages only.
    textPassword?: string,
    replyToMessageId?: string,
    media?: string,
    mediaType?: string,
    mediaPassword?: string,
};

export type DecodedMessage = { kind: MessageKind, participants: string[], body: MessageBody };

export type MessageParticipantKey = { address: string, pubkey: string };

const ADDRESS_BYTES = 20;
const PUBLIC_KEY_BYTES = 33;
const VIEW_TAG_BYTES = 2;
const MESSAGE_KEY_BYTES = 32;
const WRAPPED_KEY_BYTES = MESSAGE_KEY_BYTES + 16;
const COMMITMENT_BYTES = 32;
const NONCE_BYTES = 12;
// Each wrapping key is used once, on one message key: a fixed nonce is safe.
const WRAP_NONCE = new Uint8Array(NONCE_BYTES);

const textEncoder = new TextEncoder();

const label = (name: string) => textEncoder.encode(`idena.social message v${MESSAGE_FORMAT_VERSION} ${name}`);

const concat = (...parts: Uint8Array[]) => {
    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        bytes.set(part, offset);
        offset += part.length;
    }
    return bytes;
};

const bytesEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, index) => byte === b[index]);

const isLowerCaseAddress = (value: unknown): value is string => typeof value === 'string' && /^0x[0-9a-f]{40}$/.test(value);

const addressBytes = (address: string) => {
    if (!isLowerCaseAddress(address)) {
        throw new Error(`Not a lowercase address: ${address}`);
    }
    return hexToUint8Array(address);
};

const bytesToAddress = (bytes: Uint8Array) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;

// An identity's public key as idena gives it (hex, usually uncompressed), compressed: both sides must derive from the
// same bytes.
export const compressPublicKey = (pubkey: string | Uint8Array) => {
    const hex = typeof pubkey === 'string' ? pubkey.replace(/^0x/i, '') : pubkey;
    return secp256k1.ProjectivePoint.fromHex(hex).toRawBytes(true);
};

const viewTag = (sharedSecret: Uint8Array, throwawayKey: Uint8Array, participantKey: Uint8Array) =>
    hkdf(sha256, sharedSecret, undefined, concat(label('view tag'), throwawayKey, participantKey), VIEW_TAG_BYTES);

const wrappingKey = (sharedSecret: Uint8Array, throwawayKey: Uint8Array, participantKey: Uint8Array, index: number) =>
    hkdf(sha256, sharedSecret, undefined, concat(label('wrapping key'), throwawayKey, participantKey, Uint8Array.of(index)), MESSAGE_KEY_BYTES);

const commitment = (messageKey: Uint8Array) => hkdf(sha256, messageKey, undefined, label('key commitment'), COMMITMENT_BYTES);

const contentKey = (messageKey: Uint8Array) => hkdf(sha256, messageKey, undefined, label('content key'), MESSAGE_KEY_BYTES);

const subtle = () => globalThis.crypto.subtle;

// Copies: WebCrypto takes ArrayBuffer-backed arrays only.
const own = (bytes: Uint8Array) => new Uint8Array(bytes);

const aesGcmEncrypt = async (key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array) => {
    const cryptoKey = await subtle().importKey('raw', own(key), 'AES-GCM', false, ['encrypt']);
    const params: AesGcmParams = { name: 'AES-GCM', iv: own(nonce), ...(additionalData && { additionalData: own(additionalData) }) };
    return new Uint8Array(await subtle().encrypt(params, cryptoKey, own(plaintext)));
};

// Undefined when the key, nonce or additional data don't match what it was encrypted with.
const aesGcmDecrypt = async (key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, additionalData?: Uint8Array) => {
    try {
        const cryptoKey = await subtle().importKey('raw', own(key), 'AES-GCM', false, ['decrypt']);
        const params: AesGcmParams = { name: 'AES-GCM', iv: own(nonce), ...(additionalData && { additionalData: own(additionalData) }) };
        return new Uint8Array(await subtle().decrypt(params, cryptoKey, own(ciphertext)));
    } catch {
        return;
    }
};

const randomBytes = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));

// The kind a message's content says it is, or undefined for content in no format this UI reads.
export const getMessageKind = (content: Uint8Array): MessageKind | undefined => {
    if (content.length < 2 || content[0] !== MESSAGE_FORMAT_VERSION) return;
    return (Object.keys(KIND_BYTES) as MessageKind[]).find((kind) => KIND_BYTES[kind] === content[1]);
};

// Participants: the sender first; then each other participant once. The one exception is a message to yourself, with
// you as its only two participants.
export const checkParticipants = (participants: unknown, sender: string, maxParticipants: number): participants is string[] => {
    if (!Array.isArray(participants) || participants.length < 2 || participants.length > maxParticipants) return false;
    if (!participants.every(isLowerCaseAddress) || participants[0] !== sender) return false;
    const toSelf = participants.length === 2 && participants[1] === sender;
    return toSelf || new Set(participants).size === participants.length;
};

const isOptionalString = (value: unknown) => value === undefined || typeof value === 'string';

// The body's fields, of the right types; text, or media and its type. Undefined otherwise.
const readBody = (parsed: Record<string, unknown>, kind: MessageKind): MessageBody | undefined => {
    const { text, textPassword, replyToMessageId, media, mediaType, mediaPassword } = parsed;

    if (typeof text !== 'string' || ![textPassword, replyToMessageId, media, mediaType, mediaPassword].every(isOptionalString)) return;
    if (kind === 'public' && (textPassword || mediaPassword)) return;
    if (replyToMessageId && !/^[1-9]\d{0,18}$/.test(replyToMessageId as string)) return;
    if ((media && !mediaType) || (!text && !media)) return;

    return {
        text,
        ...(textPassword ? { textPassword: textPassword as string } : {}),
        ...(replyToMessageId ? { replyToMessageId: replyToMessageId as string } : {}),
        ...(media ? { media: media as string, mediaType: mediaType as string } : {}),
        ...(media && mediaPassword ? { mediaPassword: mediaPassword as string } : {}),
    };
};

const parseJsonObject = (bytes: Uint8Array) => {
    try {
        const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
    } catch {
        return;
    }
};

const bodyFields = (body: MessageBody) => ({
    text: body.text,
    ...(body.textPassword ? { textPassword: body.textPassword } : {}),
    ...(body.replyToMessageId ? { replyToMessageId: body.replyToMessageId } : {}),
    ...(body.media ? { media: body.media, mediaType: body.mediaType } : {}),
    ...(body.media && body.mediaPassword ? { mediaPassword: body.mediaPassword } : {}),
});

export const encodePublicMessage = (participants: string[], body: MessageBody) => {
    if (!checkParticipants(participants, participants[0], MAX_PUBLIC_MESSAGE_PARTICIPANTS)) {
        throw new Error(`A public message names 1 to ${MAX_PUBLIC_MESSAGE_PARTICIPANTS - 1} other accounts, each once.`);
    }
    if (body.textPassword || body.mediaPassword) {
        throw new Error('A public message isn\'t encrypted.');
    }
    return concat(Uint8Array.of(MESSAGE_FORMAT_VERSION, KIND_BYTES.public), textEncoder.encode(JSON.stringify({ participants, ...bodyFields(body) })));
};

// sender: the address that sent the message, from its event.
export const decodePublicMessage = (content: Uint8Array, sender: string): DecodedMessage | undefined => {
    if (getMessageKind(content) !== 'public') return;

    const parsed = parseJsonObject(content.subarray(2));
    if (!parsed || !checkParticipants(parsed.participants, sender, MAX_PUBLIC_MESSAGE_PARTICIPANTS)) return;

    const body = readBody(parsed, 'public');
    return body && { kind: 'public', participants: parsed.participants as string[], body };
};

// participants: the sender first, each with the public key their entry is wrapped for.
export const encodePrivateMessage = async (kind: 'private' | 'clear', participants: MessageParticipantKey[], body: MessageBody) => {
    const addresses = participants.map((participant) => participant.address);

    if (!checkParticipants(addresses, addresses[0], MAX_PRIVATE_MESSAGE_PARTICIPANTS)) {
        throw new Error(`A message has 1 to ${MAX_PRIVATE_MESSAGE_PARTICIPANTS - 1} recipients, each once.`);
    }

    const messageKey = randomBytes(MESSAGE_KEY_BYTES);
    const nonce = randomBytes(NONCE_BYTES);
    const throwawaySecret = secp256k1.utils.randomSecretKey();
    const throwawayKey = secp256k1.getPublicKey(throwawaySecret, true);

    const entries: Uint8Array[] = [];

    for (let index = 0; index < participants.length; index++) {
        const participantKey = compressPublicKey(participants[index].pubkey);
        const sharedSecret = secp256k1.getSharedSecret(throwawaySecret, participantKey, true);
        const wrappedKey = await aesGcmEncrypt(wrappingKey(sharedSecret, throwawayKey, participantKey, index), WRAP_NONCE, messageKey);

        entries.push(kind === 'private' ? concat(viewTag(sharedSecret, throwawayKey, participantKey), wrappedKey) : wrappedKey);
    }

    const header = concat(
        Uint8Array.of(MESSAGE_FORMAT_VERSION, KIND_BYTES[kind]),
        throwawayKey,
        Uint8Array.of(participants.length),
        ...(kind === 'clear' ? addresses.map(addressBytes) : []),
        ...entries,
        commitment(messageKey),
        nonce,
    );

    const plaintext = textEncoder.encode(JSON.stringify(kind === 'private' ? { participants: addresses, ...bodyFields(body) } : bodyFields(body)));
    const ciphertext = await aesGcmEncrypt(contentKey(messageKey), nonce, plaintext, concat(addressBytes(addresses[0]), header));

    return concat(header, ciphertext);
};

type PrivateHeader = {
    kind: 'private' | 'clear',
    throwawayKey: Uint8Array,
    count: number,
    participants?: string[],
    tags: Uint8Array[],
    wrappedKeys: Uint8Array[],
    commitment: Uint8Array,
    nonce: Uint8Array,
    bytes: Uint8Array,
    ciphertext: Uint8Array,
};

// The header's parts, or undefined when the content isn't a private message's.
const readPrivateHeader = (content: Uint8Array): PrivateHeader | undefined => {
    const kind = getMessageKind(content);
    if (kind !== 'private' && kind !== 'clear') return;

    let offset = 2;
    const take = (length: number) => {
        if (offset + length > content.length) throw new Error('truncated');
        const part = content.subarray(offset, offset + length);
        offset += length;
        return part;
    };

    try {
        const throwawayKey = take(PUBLIC_KEY_BYTES);
        const count = take(1)[0];

        if (count < 2 || count > MAX_PRIVATE_MESSAGE_PARTICIPANTS) return;

        const participants = kind === 'clear' ? Array.from({ length: count }, () => bytesToAddress(take(ADDRESS_BYTES))) : undefined;
        const tags: Uint8Array[] = [];
        const wrappedKeys: Uint8Array[] = [];

        for (let index = 0; index < count; index++) {
            if (kind === 'private') tags.push(take(VIEW_TAG_BYTES));
            wrappedKeys.push(take(WRAPPED_KEY_BYTES));
        }

        const keyCommitment = take(COMMITMENT_BYTES);
        const nonce = take(NONCE_BYTES);
        const bytes = content.subarray(0, offset);
        const ciphertext = content.subarray(offset);

        // 16 bytes of authentication tag, then at least the body's braces.
        if (ciphertext.length < 18) return;

        return { kind, throwawayKey, count, participants, tags, wrappedKeys, commitment: keyCommitment, nonce, bytes, ciphertext };
    } catch {
        return;
    }
};

// The participants a clear message lists, read without any key: whether it's for you shows without decrypting it.
// Undefined for other messages.
export const getClearMessageParticipants = (content: Uint8Array) => readPrivateHeader(content)?.participants;

export type MessageReader = { address: string, privateKey: Uint8Array };

// Opens a private or clear message for reader. Undefined when it isn't for them, or breaks any rule of the format:
// a reader never sees a message other participants would see differently.
// sender: the address that sent the message, from its event.
export const decodePrivateMessage = async (content: Uint8Array, sender: string, reader: MessageReader): Promise<DecodedMessage | undefined> => {
    const header = readPrivateHeader(content);
    if (!header || !isLowerCaseAddress(sender) || !isLowerCaseAddress(reader.address)) return;

    // Clear: the entries the reader is listed at, found by address before any key computation.
    const listedAt = header.participants?.flatMap((participant, index) => participant === reader.address ? [index] : []);
    if (listedAt && !listedAt.length) return;

    let sharedSecret: Uint8Array;
    let readerKey: Uint8Array;
    try {
        sharedSecret = secp256k1.getSharedSecret(reader.privateKey, header.throwawayKey, true);
        readerKey = secp256k1.getPublicKey(reader.privateKey, true);
    } catch {
        return;
    }

    let candidates = listedAt;
    if (!candidates) {
        const tag = viewTag(sharedSecret, header.throwawayKey, readerKey);
        candidates = header.tags.flatMap((entryTag, index) => bytesEqual(entryTag, tag) ? [index] : []);
    }

    let messageKey: Uint8Array | undefined;
    const opened: number[] = [];

    for (const index of candidates) {
        const key = await aesGcmDecrypt(wrappingKey(sharedSecret, header.throwawayKey, readerKey, index), WRAP_NONCE, header.wrappedKeys[index]);
        if (!key) continue;
        // Two entries opening to different keys for one reader: not a message every participant reads the same.
        if (messageKey && !bytesEqual(messageKey, key)) return;
        messageKey = key;
        opened.push(index);
    }

    if (!messageKey || !bytesEqual(commitment(messageKey), header.commitment)) return;

    const plaintext = await aesGcmDecrypt(contentKey(messageKey), header.nonce, header.ciphertext, concat(addressBytes(sender), header.bytes));
    const parsed = plaintext && parseJsonObject(plaintext);
    if (!parsed) return;

    const participants = header.participants ?? parsed.participants;
    if (!checkParticipants(participants, sender, MAX_PRIVATE_MESSAGE_PARTICIPANTS) || participants.length !== header.count) return;

    // The reader opened exactly the entries at their places in the list: the sender's own is the first.
    const readerPlaces = participants.flatMap((participant, index) => participant === reader.address ? [index] : []);
    if (readerPlaces.length !== opened.length || !opened.every((index) => participants[index] === reader.address)) return;

    const body = readBody(parsed, header.kind);
    return body && { kind: header.kind, participants, body };
};

// Private conversations keep the key of conversations from before contract v7 (the sorted participants), so they carry on;
// clear and public ones have their own, so a conversation never mixes kinds.
export const getConversationKey = (kind: MessageKind, participants: string[]) => {
    const sorted = participants.map((participant) => participant.toLowerCase()).sort().join('-');
    return keccak256(kind === 'private' ? sorted : `${kind}:${sorted}`);
};

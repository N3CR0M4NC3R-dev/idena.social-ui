import Decimal from 'decimal.js';
import { CallContractAttachment, hexToUint8Array, Transaction, transactionType } from 'idena-sdk-js-lite';
import { keccak256 } from './keccak';
import { toTagList } from './userTags';

// The idena.social contract the app uses, v7, and how it's read: its events carry ids and addresses only, and a post's
// or message's content is read from the transaction's payload, after checking the transaction is the one the events
// came from. Contracts before v7 are read by preV7.

// Its address is written as the indexer writes it: applyIndexerApiUrl compares them exactly. It was deployed at block
// 11692747, but its history starts at the block and time the app started using it (firstBlock, from): its calls before
// then aren't shown, and contract v6's history ends then (preV7).
export const CONTRACT_ADDRESS = '0x4f6b6EcC66d23Ae91ff8074A56E840E9623e5CE6';
export const CONTRACT_FIRST_BLOCK = 11692747;
export const CONTRACT_FROM = 1797051785;

export const contractMethods = {
    makePost: 'makePost',
    sendTip: 'sendTip',
    sendMessage: 'sendMessage',
    sendPublicMessage: 'sendPublicMessage',
    deletePost: 'deletePost',
    like: 'like',
    unlike: 'unlike',
} as const;

export const allContractMethods: string[] = Object.values(contractMethods);

// Their content is only in the payload; the other methods' events hold all they need.
export const payloadMethods: string[] = [contractMethods.makePost, contractMethods.sendMessage, contractMethods.sendPublicMessage];

export type ContractEvent = { event: string, args: string[] };

const hexArgs = (args: unknown) => Array.isArray(args) && args.every((arg) => typeof arg === 'string') ? args as string[] : [];

// A node's receipt lists each event with the contract that emitted it: only contract's own count. contract lowercase.
export const readRpcEvents = (events: unknown, contract: string): ContractEvent[] => Array.isArray(events)
    ? events
        .filter((event) => typeof event?.event === 'string' && (!event.contract || String(event.contract).toLowerCase() === contract))
        .map((event) => ({ event: event.event, args: hexArgs(event.args) }))
    : [];

// The indexer lists events without their contract: the contract refuses calls made through another contract, so all
// of a transaction sent to it are its own.
export const readIndexerEvents = (events: unknown): ContractEvent[] => Array.isArray(events)
    ? events
        .filter((event) => typeof event?.eventName === 'string')
        .map((event) => ({ event: event.eventName, args: hexArgs(event.data) }))
    : [];

// The event a method emits, by name: the caller first.
export const findEvent = (events: ContractEvent[], name: string) => events.find((event) => event.event === name && !!event.args[0]);

// The identity event after a call: '_identity' when the contract had it cached, 'identity' after a lookup. Only one about
// the caller counts.
export const findIdentityEvent = (events: ContractEvent[], caller: string) =>
    events.find((event) => (event.event === '_identity' || event.event === 'identity') && event.args[0]?.toLowerCase() === caller);

export type IdentityDetails = { stake: number, state: string, age: number };

const identityStates: Record<number, string> = { 0: 'Undefined', 1: 'Invite', 2: 'Candidate', 3: 'Verified', 4: 'Suspended', 5: 'Killed', 6: 'Zombie', 7: 'Newbie', 8: 'Human' };

// A call without an identity event (its lookup ran out of gas) counts as unverified, never as verified.
export const unverifiedDetails: IdentityDetails = { stake: 0, state: 'Undefined', age: 0 };

const DNA_BASE = 10n ** 18n;

// Little-endian bytes (the contract's u32 and u64 values) as a bigint; undefined for anything else.
const readLittleEndian = (hex: string, maxBytes: number) => {
    let bytes: Uint8Array;
    try {
        bytes = hexToUint8Array(hex);
    } catch {
        return;
    }
    if (!bytes.length || bytes.length > maxBytes) return;
    return bytes.reduceRight((value, byte) => (value << 8n) | BigInt(byte), 0n);
};

// Big-endian bytes (amounts and stakes): a bigint, 0 for none.
export const readBigEndian = (hex: string) => {
    const bytes = hexToUint8Array(hex || '0x');
    if (bytes.length > 32) throw new Error('amount too long');
    return bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
};

export const readIdentityDetails = (event: ContractEvent | undefined): IdentityDetails => {
    if (!event) return unverifiedDetails;

    try {
        const stake = readBigEndian(event.args[1]);
        const state = Number(readLittleEndian(event.args[2], 4) ?? -1);
        const age = Number(readLittleEndian(event.args[3], 4) ?? -1);

        if (!identityStates[state] || age < 0) return unverifiedDetails;

        // Whole iDNA, rounded.
        return { stake: Number((stake + DNA_BASE / 2n) / DNA_BASE), state: identityStates[state], age };
    } catch {
        return unverifiedDetails;
    }
};

// An id as the contract emits it (16 bytes, little-endian): its decimal string, or undefined. Ids start at 1.
export const readId = (hex: string | undefined) => {
    const id = hex ? readLittleEndian(hex, 16) : undefined;
    return id ? id.toString() : undefined;
};

// A post id the contract wrote in canonical decimal: '' for none, undefined for anything else.
export const readPostIdText = (hex: string | undefined) => {
    let text: string;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(hexToUint8Array(hex || '0x'));
    } catch {
        return;
    }
    return text === '' || /^[1-9]\d{0,18}$/.test(text) ? text : undefined;
};

export const readText = (hex: string | undefined) => {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(hexToUint8Array(hex || '0x'));
    } catch {
        return;
    }
};

export const lowerAddress = (hex: string | undefined) => hex && /^0x[0-9a-fA-F]{40}$/.test(hex) ? hex.toLowerCase() : undefined;

// What the payload of a transaction must match before its content is used, or cached under its hash.
export type PayloadExpectation = { txHash: string, contract: string, method: string, sender: string };

const strip0x = (hex: string) => hex.replace(/^0x/i, '').toLowerCase();

const readAttachment = (payload: Uint8Array | null | undefined, method: string) => {
    if (!payload) return;
    try {
        const attachment = new CallContractAttachment().fromBytes(payload);
        return attachment.method === method ? attachment.args : undefined;
    } catch {
        return;
    }
};

// From the node (bcn_transaction): the call's arguments, or undefined when the transaction isn't the one expected.
export const readRpcTxPayload = (tx: unknown, expected: PayloadExpectation) => {
    if (!tx || typeof tx !== 'object') return;
    const { hash, type, to, from, payload } = tx as Record<string, unknown>;

    if (typeof hash !== 'string' || strip0x(hash) !== strip0x(expected.txHash)) return;
    if (type !== 'callContract' || typeof to !== 'string' || to.toLowerCase() !== expected.contract) return;
    if (typeof from !== 'string' || from.toLowerCase() !== expected.sender || typeof payload !== 'string') return;

    try {
        return readAttachment(hexToUint8Array(payload), expected.method);
    } catch {
        return;
    }
};

// From the indexer (/api/Transaction/{hash}/Raw): the signed transaction's bytes, which must hash to the transaction's
// hash. The call's arguments, or undefined when it isn't the one expected.
export const readRawTxPayload = (raw: unknown, expected: PayloadExpectation) => {
    if (typeof raw !== 'string') return;

    try {
        const bytes = hexToUint8Array(raw);
        if (keccak256(bytes) !== strip0x(expected.txHash)) return;

        const tx = Transaction.fromBytes(bytes);
        if (tx.type !== transactionType.CallContractTx || tx.to?.toLowerCase() !== expected.contract) return;
        if (tx.sender?.toLowerCase() !== expected.sender) return;

        return readAttachment(tx.payload, expected.method);
    } catch {
        return;
    }
};

// tags: the accounts its text tags (userTags.ts), as the post lists them.
export type PostContent = { message: string, media: string[], mediaType: string[], tags: string[] };

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

const isTagList = (value: unknown) => value === undefined || value === null
    || (Array.isArray(value) && value.every((item) => item === null || typeof item === 'string'));

// A post's content from its payload (makePost's JSON argument), with the checks the contract makes: undefined when it
// would refuse it. Ids aren't read from it: a payload could repeat a key, and the event's ids are the ones it checked.
export const readPostContent = (arg: Uint8Array | undefined): PostContent | undefined => {
    if (!arg) return;

    let parsed: unknown;
    try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(arg));
    } catch {
        return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

    const { message = '', media = [], mediaType = [], tags } = parsed as Record<string, unknown>;

    if (typeof message !== 'string' || !isStringArray(media) || !isStringArray(mediaType) || !isTagList(tags)) return;
    if (!message.length && !media.length) return;
    if (media.length !== mediaType.length) return;

    return { message, media, mediaType, tags: toTagList(Array.isArray(tags) ? tags : []) };
};

// The contract takes tips in base units (1 iDNA = 10^18) as 1 to 30 digits. A tip typed in iDNA as the contract takes it,
// or undefined when it can't be sent: not a positive number, or finer than a base unit.
export const tipToBaseUnits = (input: string) => {
    const typed = input.trim();
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(typed)) return;

    const [whole, fraction = ''] = typed.split('.');
    if (fraction.length > 18) return;

    const units = BigInt(whole || '0') * DNA_BASE + BigInt(fraction.padEnd(18, '0'));
    if (units <= 0n || units.toString().length > 30) return;

    return { baseUnits: units.toString(), amount: new Decimal(units.toString()).div(new Decimal(DNA_BASE.toString())) };
};

// A like or unlike: per post and liker, the latest wins.
export type LikeAction = {
    txHash: string,
    postId: string,
    liker: string,
    liked: boolean,
    timestamp: number,
    likerDetails_atTimeOfLike: IdentityDetails,
};

// Whether next replaces current as the liker's latest action on the post. Within a block (equal timestamps) only the
// forward scan, which reads a block in order, knows which came last.
export const isLaterLikeAction = (current: LikeAction | undefined, next: LikeAction, isRecurseForward: boolean) =>
    !current || next.timestamp > current.timestamp || (isRecurseForward && next.timestamp === current.timestamp && next.txHash !== current.txHash);

export type DeleteMarker = { txHash: string, postId: string, deleter: string, timestamp: number };

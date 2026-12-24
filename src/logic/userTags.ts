// Tagging an account in a post or message: "@0x…" in its text, on the blockchain always with the whole address. In the
// composers "@name" does too, with an idena-profile name, which is replaced by its holder's address when it's sent: a
// name can go to someone else later. idena-desktop and idena-mobile read "@0x…" the same way (idena-desktop's
// mentions.js, whose rules on what may surround a tag these are).
//
// A post also lists the addresses in the contract's "tags": its text can be on IPFS, which isn't read when it's scanned.
// The text decides: that list only says which of those texts to read then (getNotifications).

// How many accounts a post or message can tag. Read from one that has more, the first ones count.
export const MAX_TAGS = 10;

// Not inside a word, an e-mail address or a path. The group before is there instead of a lookbehind, which would stop
// the whole app from loading in browsers without them.
const BEFORE_TAG = '(^|[^\\p{L}\\p{N}_@./])';
const AFTER_TAG = '(?![\\p{L}\\p{N}_@])';
const ADDRESS_TAG_REGEX = new RegExp(`${BEFORE_TAG}@(0x[0-9a-f]{40})${AFTER_TAG}`, 'giu');
const TYPED_TAG_REGEX = new RegExp(`${BEFORE_TAG}@(0x[0-9a-f]{40}|[a-z0-9_]{3,20})${AFTER_TAG}`, 'giu');
const TAG_AT_END_REGEX = new RegExp(`${BEFORE_TAG}@(0x[0-9a-f]{40}|[a-z0-9_]{3,20})$`, 'iu');
const NOT_IN_WORD_REGEX = new RegExp(`^${AFTER_TAG}`, 'u');
const TAG_BEING_TYPED_REGEX = new RegExp(`${BEFORE_TAG}@(0x[0-9a-f]{0,40}|[a-z0-9_]{1,20})$`, 'iu');

const isAddress = (addressOrName: string) => /^0x[0-9a-f]{40}$/i.test(addressOrName);

// Nobody's, and what the app has as your address while you're logged out: tagging it would notify every visitor.
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

const isTextOnIpfs = (text: string) => text.startsWith('ipfs://');

export type TextPart = { text: string, address?: string };

// The text in parts, in order. A tag's has its address, in lowercase.
export const splitTags = (text: string): TextPart[] => {
    const parts: TextPart[] = [];
    let from = 0;

    for (const { 0: match, 1: before, 2: address, index } of text.matchAll(ADDRESS_TAG_REGEX)) {
        const start = index + before.length;
        if (start > from) parts.push({ text: text.slice(from, start) });
        from = index + match.length;
        parts.push({ text: text.slice(start, from), address: address.toLowerCase() });
    }

    if (from < text.length) parts.push({ text: text.slice(from) });

    return parts;
};

// Addresses, each once, as a text or a post's list of tags gives them.
export const toTagList = (addresses: unknown[]) => [...new Set(addresses
    .filter((address): address is string => typeof address === 'string' && isAddress(address))
    .map((address) => address.toLowerCase())
    .filter((address) => address !== ZERO_ADDRESS))].slice(0, MAX_TAGS);

// The accounts a text tags.
export const findTags = (text = '') => text.includes('@') ? toTagList(splitTags(text).map(({ address }) => address)) : [];

// Whether a post tags an account. 'unread' when only its list of tags says so: its text is on IPFS and not read yet.
export const getTagStatus = ({ message = '', tags = [] }: { message?: string, tags?: string[] }, address: string): 'tagged' | 'unread' | undefined => {
    const lowerCaseAddress = address.toLowerCase();
    if (isTextOnIpfs(message)) return tags.includes(lowerCaseAddress) ? 'unread' : undefined;
    return findTags(message).includes(lowerCaseAddress) ? 'tagged' : undefined;
};

// Where to cut a line so that no tag is cut in two: at, or where the tag it would cut starts.
export const cutOutsideTag = (line: string, at: number) => {
    let start = 0;

    for (const { text, address } of splitTags(line)) {
        const end = start + text.length;
        if (address && start < at && at < end) return start;
        if (end >= at) break;
        start = end;
    }

    return at;
};

export type ResolvedTags = { text: string, tags: string[] } | { error: string };

// What's sent for a text as typed: each "@name" with its holder's address in its place, and the accounts it tags. A name
// nobody holds stays as it is.
// lookUpName: a name's holder, '' for none, and undefined when it couldn't be looked up: then nothing should be sent, as
// the tag would be lost.
export const resolveTags = async (typedText: string, lookUpName: (name: string) => Promise<string | undefined>): Promise<ResolvedTags> => {
    const typed = [...typedText.matchAll(TYPED_TAG_REGEX)].map(([, , addressOrName]) => addressOrName.toLowerCase());
    const names = [...new Set(typed.filter((addressOrName) => !isAddress(addressOrName)))];
    const holders = new Map(await Promise.all(names.map(async (name) => [name, await lookUpName(name)] as const)));

    const failed = names.find((name) => holders.get(name) === undefined);
    if (failed) return { error: `@${failed} couldn't be looked up, so nothing was sent. Please try again.` };

    const text = typedText.replace(TYPED_TAG_REGEX, (match, before: string, addressOrName: string) => {
        const address = isAddress(addressOrName) ? addressOrName : holders.get(addressOrName.toLowerCase());
        return address ? `${before}@${address.toLowerCase()}` : match;
    });

    const tagged = new Set(splitTags(text).flatMap(({ address }) => address && address !== ZERO_ADDRESS ? [address] : []));
    if (tagged.size > MAX_TAGS) return { error: `You can tag up to ${MAX_TAGS} accounts, and this tags ${tagged.size}. Nothing was sent.` };

    return { text, tags: [...tagged] };
};

// The "@…" being typed at the caret, a name or an address, whole or not: where its "@" is, and what follows it, in
// lowercase. Undefined when there's none.
export const getTagBeingTyped = (text: string, caret: number) => {
    const match = TAG_BEING_TYPED_REGEX.exec(text.slice(0, caret));
    // The caret is inside a word: it's being edited, not typed.
    if (!match || /^[a-z0-9_]/i.test(text.slice(caret))) return;

    const query = match[2].toLowerCase();
    return { start: caret - query.length - 1, query };
};

// Whether what's being typed is an address rather than a name. A name can look like the start of one, and isn't suggested
// for it: it could be someone else's.
export const isAddressBeingTyped = (query: string) => /^0x[0-9a-f]+$/.test(query);

// The addresses to suggest for one being typed: of the known ones, those that start so, in order, and once it's whole,
// itself, known or not. None for one that can't be tagged.
export const findAddresses = (query: string, knownAddresses: string[], limit: number) =>
    toTagList(isAddress(query) ? [query] : knownAddresses.filter((address) => address.startsWith(query)).sort()).slice(0, limit);

// Where the tag starts that ends right at the caret, which Backspace deletes as a whole: one with an address, or with a
// name in pickedNames. A name that was only typed is still being written, or corrected. Undefined when there's none.
export const getTagToDelete = (text: string, caret: number, pickedNames: Set<string>) => {
    const match = TAG_AT_END_REGEX.exec(text.slice(0, caret));
    if (!match || !NOT_IN_WORD_REGEX.test(text.slice(caret))) return;

    const addressOrName = match[2].toLowerCase();
    return isAddress(addressOrName) || pickedNames.has(addressOrName) ? caret - addressOrName.length - 1 : undefined;
};

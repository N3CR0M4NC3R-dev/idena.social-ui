import { cutOutsideTag, findAddresses, findTags, getTagBeingTyped, getTagStatus, getTagToDelete, isAddressBeingTyped, MAX_TAGS, resolveTags, splitTags } from './userTags';

const mixedCase = `0x${'aB'.repeat(20)}`;
const address = mixedCase.toLowerCase();
const other = `0x${'11'.repeat(20)}`;
const numbered = (count: number) => Array.from({ length: count }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);

describe('splitTags', () => {
    it('gives the text in parts, tags with their lowercase address', () => {
        expect(splitTags(`(@${mixedCase}), hi @${other}!`)).toEqual([
            { text: '(' },
            { text: `@${mixedCase}`, address },
            { text: '), hi ' },
            { text: `@${other}`, address: other },
            { text: '!' },
        ]);
        expect(splitTags(`@${address} @${other}`).map((part) => part.address)).toEqual([address, undefined, other]);
        expect(splitTags('')).toEqual([]);
    });

    it('finds none in a word, an e-mail address, a path, a hash or an address alone, or for a name', () => {
        for (const text of [`me@${address}`, `a.b.@${address}`, `https://a.io/@${address}`, `@@${address}`, `@0x${'ab'.repeat(32)}`, `@${address}z`, `@${address}@a`, address, '@alice']) {
            expect(splitTags(text)).toEqual([{ text }]);
        }
    });
});

describe('findTags', () => {
    it('lists each account once, up to the maximum', () => {
        expect(findTags(`@${mixedCase}\n@${address} @${other}`)).toEqual([address, other]);
        expect(findTags(numbered(MAX_TAGS + 5).map((item) => `@${item}`).join(' '))).toEqual(numbered(MAX_TAGS));
        expect(findTags(undefined)).toEqual([]);
    });

    it('leaves out the zero address, which stands for being logged out', async () => {
        const zeroAddress = `0x${'0'.repeat(40)}`;
        expect(findTags(`@${zeroAddress} @${address}`)).toEqual([address]);
        expect(await resolveTags(`@${zeroAddress}`, async () => '')).toEqual({ text: `@${zeroAddress}`, tags: [] });
    });
});

describe('getTagStatus', () => {
    it('goes by the text, whatever the list says', () => {
        expect(getTagStatus({ message: `hi @${address}` }, mixedCase)).toBe('tagged');
        expect(getTagStatus({ message: 'hi', tags: [address] }, address)).toBeUndefined();
        expect(getTagStatus({ message: '', tags: [address] }, address)).toBeUndefined();
        expect(getTagStatus({ message: `hi @${address}` }, '')).toBeUndefined();
    });

    it('says a text on IPFS is unread when the list has the account', () => {
        expect(getTagStatus({ message: 'ipfs://cid', tags: [address] }, mixedCase)).toBe('unread');
        expect(getTagStatus({ message: 'ipfs://cid', tags: [other] }, address)).toBeUndefined();
        expect(getTagStatus({ message: 'ipfs://cid' }, address)).toBeUndefined();
    });
});

describe('cutOutsideTag', () => {
    it('moves a cut inside a tag to its start', () => {
        const line = `hi @${address} there`;
        const end = 3 + 1 + address.length;

        expect(cutOutsideTag(line, 20)).toBe(3);
        expect(cutOutsideTag(line, end - 1)).toBe(3);
        for (const at of [0, 2, 3, end, end + 2, line.length]) {
            expect(cutOutsideTag(line, at)).toBe(at);
        }
    });
});

describe('resolveTags', () => {
    const holders: Record<string, string> = { alice: address, bob: other };
    const lookUpName = async (name: string) => holders[name] ?? '';

    it('replaces names with their holders\' addresses', async () => {
        expect(await resolveTags('Hi @Alice, @bob and @alice!', lookUpName)).toEqual({
            text: `Hi @${address}, @${other} and @${address}!`,
            tags: [address, other],
        });
        expect(await resolveTags(`@${mixedCase}`, lookUpName)).toEqual({ text: `@${address}`, tags: [address] });
    });

    it('leaves the rest of the text alone', async () => {
        for (const text of ['Hi @nobody', 'me@alice.com', 'https://a.io/@alice', '@alice_2', '@al', 'no tags', `${address} alone`, '$& @nobody']) {
            expect(await resolveTags(text, lookUpName)).toEqual({ text, tags: [] });
        }
    });

    it('looks each name up once', async () => {
        const lookUp = vi.fn(lookUpName);
        await resolveTags('@alice @ALICE @bob', lookUp);
        expect(lookUp.mock.calls.map(([name]) => name)).toEqual(['alice', 'bob']);
    });

    it('refuses a text whose name can\'t be looked up', async () => {
        expect(await resolveTags('@alice @bob', async (name) => name === 'bob' ? undefined : address)).toEqual({ error: expect.stringContaining('@bob') });
    });

    it('refuses more than the maximum', async () => {
        const text = (count: number) => numbered(count).map((item) => `@${item}`).join(' ');
        expect(await resolveTags(text(MAX_TAGS), lookUpName)).toMatchObject({ tags: numbered(MAX_TAGS) });
        expect(await resolveTags(text(MAX_TAGS + 1), lookUpName)).toEqual({ error: expect.stringContaining(`${MAX_TAGS + 1}`) });
    });
});

describe('getTagBeingTyped', () => {
    it('is what follows the @ up to the caret', () => {
        expect(getTagBeingTyped('hi @al', 6)).toEqual({ start: 3, query: 'al' });
        expect(getTagBeingTyped('(@Bob', 5)).toEqual({ start: 1, query: 'bob' });
        expect(getTagBeingTyped('@a b', 2)).toEqual({ start: 0, query: 'a' });
    });

    it('can be an address, whole or not', () => {
        expect(getTagBeingTyped(`hi @${mixedCase}`, 46)).toEqual({ start: 3, query: address });
        expect(getTagBeingTyped(`hi @${address.slice(0, 30)}`, 34)).toEqual({ start: 3, query: address.slice(0, 30) });
        expect(getTagBeingTyped('@0x', 3)).toEqual({ start: 0, query: '0x' });
    });

    it('is none before a letter, inside a word or a path, for too long an address, or once ended', () => {
        expect(getTagBeingTyped('@', 1)).toBeUndefined();
        expect(getTagBeingTyped('me@example', 10)).toBeUndefined();
        expect(getTagBeingTyped('https://a.io/@al', 16)).toBeUndefined();
        expect(getTagBeingTyped('hi @al ', 7)).toBeUndefined();
        expect(getTagBeingTyped('hi @alice', 6)).toBeUndefined();
        expect(getTagBeingTyped(`@${address}a`, address.length + 2)).toBeUndefined();
        expect(getTagBeingTyped(`@${'a'.repeat(21)}`, 22)).toBeUndefined();
    });
});

describe('getTagToDelete', () => {
    const picked = new Set(['alice']);
    const atEnd = (text: string) => getTagToDelete(text, text.length, picked);

    it('is where the tag before the caret starts: a picked name or an address', () => {
        expect(atEnd('hi @alice')).toBe(3);
        expect(atEnd('@Alice')).toBe(0);
        expect(atEnd(`hi @${mixedCase}`)).toBe(3);
        expect(getTagToDelete('hi @alice, you', 9, picked)).toBe(3);
        expect(getTagToDelete('@alice @alice', 6, picked)).toBe(0);
    });

    it('is none for a name that was only typed, away from the tag\'s end, or for what isn\'t a tag', () => {
        for (const text of ['hi @bob', 'hi @alice ', 'hi @alic', 'me@alice', 'alice', address, `@${address.slice(0, -1)}`, '']) {
            expect(atEnd(text)).toBeUndefined();
        }
        expect(getTagToDelete('hi @alice', 6, picked)).toBeUndefined();
        expect(getTagToDelete('hi @alices', 9, picked)).toBeUndefined();
    });
});

describe('findAddresses', () => {
    const known = [other, `0x12${'0'.repeat(38)}`, `0x1100${'f'.repeat(36)}`];

    it('gives the known addresses that start with what was typed, in order', () => {
        expect(findAddresses('0x1', known, 6)).toEqual([known[2], other, known[1]]);
        expect(findAddresses('0x11', known, 6)).toEqual([known[2], other]);
        expect(findAddresses('0x1', known, 2)).toEqual([known[2], other]);
        expect(findAddresses('0x3', known, 6)).toEqual([]);
    });

    it('gives a whole address itself, known or not, unless it can\'t be tagged', () => {
        expect(findAddresses(address, known, 6)).toEqual([address]);
        expect(findAddresses(other, known, 6)).toEqual([other]);
        expect(findAddresses(`0x${'0'.repeat(40)}`, known, 6)).toEqual([]);
        expect(findAddresses(address.slice(0, -1), known, 6)).toEqual([]);
    });
});

describe('isAddressBeingTyped', () => {
    it('tells an address from a name', () => {
        for (const query of ['0x1', '0xab', address]) expect(isAddressBeingTyped(query)).toBe(true);
        for (const query of ['0', '0x', 'ab', '0xalice']) expect(isAddressBeingTyped(query)).toBe(false);
    });
});

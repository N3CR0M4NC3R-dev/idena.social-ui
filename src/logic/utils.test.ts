import { filterTransactionsByCutoffTimestamp, getContractAt, getMessageLines, getNextContract, getNotifications, getMaxPostMedia, getTextWithDisplayTags } from './utils';
import type { Post, Poster } from './asyncUtils';
import type { PreparedLongVideo } from './longVideoPrepare';
import { MAX_POST_MEDIA_ITEMS } from './media';

describe('contracts', () => {
    // Newest first, as App lists them.
    const contracts = [
        { address: 'c', until: Number.POSITIVE_INFINITY },
        { address: 'b', until: 200 },
        { address: 'a', until: 100 },
    ];
    const addresses = contracts.map(({ address }) => address);

    it('finds the contract in use at a time', () => {
        expect(getContractAt(contracts, 99)).toBe('a');
        expect(getContractAt(contracts, 100)).toBe('b');
        expect(getContractAt(contracts, 199)).toBe('b');
        expect(getContractAt(contracts, 200)).toBe('c');
        expect(getContractAt(contracts.slice(1), 200)).toBeUndefined();
    });

    it('goes on to the next older contract', () => {
        expect(getNextContract('c', addresses)).toBe('b');
        expect(getNextContract('a', addresses)).toBeUndefined();
    });

    it('drops a contract\'s calls from after it was replaced', () => {
        const transactions = [{ txHash: '0x1', timestamp: 150 }, { txHash: '0x2', timestamp: 250 }];
        const cutoffs = contracts.map(({ address, until }) => ({ contract: address, timestamp: Math.min(until, 300) }));

        expect(filterTransactionsByCutoffTimestamp('b', transactions, cutoffs)).toEqual([{ txHash: '0x1', timestamp: 150 }]);
        expect(filterTransactionsByCutoffTimestamp('c', transactions, cutoffs)).toEqual(transactions);
    });
});

describe('getMaxPostMedia', () => {
    const picture = { file: new File([], 'a.png', { type: 'image/png' }) };
    const longVideo = { file: new File([], 'a.mp4', { type: 'video/mp4' }), longVideo: {} as PreparedLongVideo };

    it('is one for a post with a long video, also once its pieces are stored', () => {
        expect(getMaxPostMedia([longVideo])).toBe(1);
        expect(getMaxPostMedia([{ ...longVideo, ipfsUrl: 'ipfs://cid' }])).toBe(1);
    });

    it('is the usual maximum otherwise', () => {
        expect(getMaxPostMedia()).toBe(MAX_POST_MEDIA_ITEMS);
        expect(getMaxPostMedia([])).toBe(MAX_POST_MEDIA_ITEMS);
        expect(getMaxPostMedia([picture])).toBe(MAX_POST_MEDIA_ITEMS);
    });
});

describe('tags', () => {
    const you = '0x' + 'aB'.repeat(20);
    const yours = you.toLowerCase();
    const other = '0x' + 'cd'.repeat(20);

    describe('getNotifications', () => {
        const post = (extra: Partial<Post>): Post => ({ postId: '9', poster: other, timestamp: 5, message: 'hi', postLevel: 'Post', replyToPostId: '', channelPostId: '', isLike: false, ...extra } as Post);
        const posts = (...items: Post[]) => ({ current: Object.fromEntries(items.map((item) => [item.postId, item])) }) as React.RefObject<Record<string, Post>>;
        const types = (newPost: Post, ...others: Post[]) => getNotifications(newPost, you, posts(newPost, ...others)).map(({ type }) => type);

        const yourPost = post({ postId: '1', poster: yours });
        const othersPost = post({ postId: '2' });
        const tagsYou = `hi @${you}`;

        it('notifies you of a post, reply or comment that tags you', () => {
            expect(getNotifications(post({ message: tagsYou }), you, posts())).toEqual([{ timestamp: 5, postId: '9', type: 'tag', read: false }]);
            expect(types(post({ message: tagsYou, postLevel: 'Reply', replyToPostId: '2' }), othersPost)).toEqual(['tag']);
            expect(types(post({ message: tagsYou, postLevel: 'Comment', replyToPostId: '2', channelPostId: '2' }), othersPost)).toEqual(['tag']);
        });

        it('notifies you once of a reply or comment to you that also tags you', () => {
            const yourComment = post({ postId: '3', poster: yours, postLevel: 'Comment', channelPostId: '2' });

            expect(types(post({ message: tagsYou, postLevel: 'Reply', replyToPostId: '1' }), yourPost)).toEqual(['reply']);
            expect(types(post({ message: tagsYou, postLevel: 'Comment', replyToPostId: '1', channelPostId: '1' }), yourPost)).toEqual(['commentReply']);
            expect(types(post({ message: tagsYou, postLevel: 'Comment', replyToPostId: '3', channelPostId: '2' }), yourComment, othersPost)).toEqual(['commentReply']);
        });

        it('goes by the text, and by the list of tags only while the text is on IPFS', () => {
            expect(types(post({ message: 'ipfs://cid', tags: [yours] }))).toEqual(['tag']);
            expect(types(post({ message: 'ipfs://cid', tags: [other] }))).toEqual([]);
            expect(types(post({ message: 'hi', tags: [yours] }))).toEqual([]);
            expect(types(post({ message: `hi @${other}` }))).toEqual([]);
        });
    });

    it('are shown as names, and as short addresses for those without one', () => {
        const posters = { [yours]: { name: 'alice' } as Poster };

        expect(getTextWithDisplayTags(`Hi @${you} and @${other}!`, posters)).toBe('Hi @alice and @0xcdc...dcd!');
        expect(getTextWithDisplayTags('no tags')).toBe('no tags');
    });

    it('aren\'t cut in two by "Show more"', () => {
        const filler = 'a'.repeat(630);
        const { textOverflows, truncatedMessageLines } = getMessageLines(`${filler} @${you} ${'b'.repeat(200)}`, true);

        expect(textOverflows).toBe(true);
        expect(truncatedMessageLines).toEqual([`${filler} `]);
    });
});

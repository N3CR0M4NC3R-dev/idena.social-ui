import { describe, expect, it } from 'vitest';
import type { Post, Tip } from './asyncUtils';
import { getActivityDetails, getPostActivityKey, getTipActivityKey, mergeActivityFeed } from './activityFeed';

const makePost = (postId: string, fields: Partial<Post> = {}) => ({
    postId,
    poster: `poster-${postId}`,
    posterDetails_atTimeOfPost: { stake: 0, state: 'Human', age: 1 },
    timestamp: 100,
    replyToPostId: '',
    channelPostId: '',
    postLevel: 'Post',
    isLike: false,
    ...fields,
} as Post);

const makeTip = (txHash: string, postId: string, timestamp = 100) => ({
    txHash,
    postId,
    timestamp,
    tipper: `tipper-${txHash}`,
    tipperDetails_atTimeOfTip: { stake: 0, state: 'Verified', age: 1 },
    amount: 1,
    burnAmount: 0,
} as Tip);

describe('getActivityDetails', () => {
    const posts: Record<string, Post> = {
        p: makePost('p'),
        r: makePost('r', { postLevel: 'Reply', replyToPostId: 'p' }),
        'discuss:r': { orphaned: false } as Post,
        c: makePost('c', { postLevel: 'Comment', channelPostId: 'r' }),
        cr: makePost('cr', { postLevel: 'Comment', channelPostId: 'r', replyToPostId: 'c' }),
        likeP: makePost('likeP', { postLevel: 'Reply', replyToPostId: 'p', isLike: true }),
        likeR: makePost('likeR', { postLevel: 'Comment', channelPostId: 'r', replyToPostId: 'r', isLike: true }),
        orphanLike: makePost('orphanLike', { postLevel: 'Reply', replyToPostId: 'missing', isLike: true }),
    };
    const tips: Record<string, Tip> = {
        t1: makeTip('t1', 'c', 200),
        t2: makeTip('t2', 'missing'),
    };
    const details = (key: string) => getActivityDetails(key, posts, tips);

    it('describes each kind of activity and what it links to', () => {
        expect(details(getPostActivityKey('p'))).toMatchObject({ kind: 'post', actor: 'poster-p', message: 'A new post', targetPost: posts.p, activityPost: posts.p });
        expect(details(getPostActivityKey('r'))).toMatchObject({ kind: 'reply', message: 'A post has received a reply', targetPost: posts.r });
        expect(details(getPostActivityKey('c'))).toMatchObject({ kind: 'comment', message: 'A reply has received a comment', targetPost: posts.c });
        expect(details(getPostActivityKey('cr'))).toMatchObject({ kind: 'commentReply', message: 'A comment has received a reply comment', targetPost: posts.cr });
        expect(details(getPostActivityKey('likeP'))).toMatchObject({ kind: 'like', message: 'A post has received a like', targetPost: posts.p, activityPost: posts.likeP });
        expect(details(getPostActivityKey('likeR'))).toMatchObject({ kind: 'like', message: 'A reply has received a like', targetPost: posts.r });
    });

    it('names the tipper and what was tipped', () => {
        const tipDetails = details(getTipActivityKey('t1'));
        expect(tipDetails).toMatchObject({ kind: 'tip', actor: 'tipper-t1', actorState: 'Verified', timestamp: 200, message: 'A comment has received a tip', targetPost: posts.c });
        expect(tipDetails?.activityPost).toBeUndefined();
    });

    it("is undefined until the item and what it's on have loaded", () => {
        expect(details(getPostActivityKey('missing'))).toBeUndefined();
        expect(details(getPostActivityKey('discuss:r'))).toBeUndefined();
        expect(details(getPostActivityKey('orphanLike'))).toBeUndefined();
        expect(details(getTipActivityKey('t2'))).toBeUndefined();
        expect(details(getTipActivityKey('missing'))).toBeUndefined();
    });
});

describe('mergeActivityFeed', () => {
    it('returns the same list when nothing is new', () => {
        const sorted = [getPostActivityKey('a')];
        expect(mergeActivityFeed(sorted, [], {}, {}, true)).toBe(sorted);
    });

    it('places posts and tips by time, newest first', () => {
        const posts = { a: makePost('a', { timestamp: 30 }), b: makePost('b', { timestamp: 10 }) };
        const tips = { t: makeTip('t', 'a', 20) };
        const merged = mergeActivityFeed([getPostActivityKey('a')], [getPostActivityKey('b'), getTipActivityKey('t')], posts, tips, true);
        expect(merged).toEqual([getPostActivityKey('a'), getTipActivityKey('t'), getPostActivityKey('b')]);
    });

    it('matches sorting everything again, over random steps', () => {
        let seed = 11;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

        const posts: Record<string, Post> = {};
        const tips: Record<string, Tip> = {};
        const timeOf = (key: string) => (key.startsWith('tip:') ? tips[key.slice(4)] : posts[key.slice(5)]).timestamp;

        // newest first; ties keep the order the keys were seen in, forward steps' before older keys, backward steps' after
        let seen: string[] = [];
        let sorted: string[] = [];
        let next = 0;

        for (let step = 0; step < 200; step++) {
            const isRecurseForward = random() < 0.5;
            const newKeys = Array.from({ length: Math.floor(random() * 5) }, () => {
                const id = `i${next++}`;
                const timestamp = Math.floor(random() * 50);
                if (random() < 0.3) {
                    tips[id] = makeTip(id, 'x', timestamp);
                    return getTipActivityKey(id);
                }
                posts[id] = makePost(id, { timestamp });
                return getPostActivityKey(id);
            });

            seen = isRecurseForward ? [...newKeys, ...seen] : [...seen, ...newKeys];
            sorted = mergeActivityFeed(sorted, newKeys, posts, tips, isRecurseForward);

            expect(sorted).toEqual([...seen].sort((a, b) => timeOf(b) - timeOf(a)));
        }
    });
});

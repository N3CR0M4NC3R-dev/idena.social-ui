import { describe, expect, it } from 'vitest';
import { getNewPostLatestActivity, type Post } from './asyncUtils';
import { insertByTime, mergeSortedByTime, mergeLatestActivity } from './latestActivity';

// The reference: sort the whole posts list by latest activity, a stable sort.
const sortAll = (latestPosts: string[], latestActivity: Record<string, number>) =>
    [...latestPosts].sort((a, b) => (latestActivity[b] ?? 0) - (latestActivity[a] ?? 0));

describe('mergeLatestActivity', () => {
    it('places new posts by time', () => {
        const activity = { a: 50, b: 30, c: 10, d: 40, e: 5 };
        expect(mergeLatestActivity(['a', 'b', 'c'], ['d', 'e'], new Set(), activity, true)).toEqual(['a', 'd', 'b', 'c', 'e']);
    });

    it('moves a listed post whose activity changed', () => {
        const activity = { a: 50, b: 30, c: 60 };
        expect(mergeLatestActivity(['a', 'b', 'c'], [], new Set(['c']), activity, true)).toEqual(['c', 'a', 'b']);
    });

    it('ignores changed ids that are not listed', () => {
        const activity = { a: 50, b: 30, reply: 99 };
        const sorted = ['a', 'b'];
        expect(mergeLatestActivity(sorted, [], new Set(['reply']), activity, true)).toBe(sorted);
    });

    it('returns the same list when nothing changed', () => {
        const sorted = ['a', 'b'];
        expect(mergeLatestActivity(sorted, [], new Set(), { a: 2, b: 1 }, false)).toBe(sorted);
    });

    it('breaks ties as the stable sort did: forward before, backward after', () => {
        const activity = { a: 20, b: 10, n1: 10, n2: 10 };
        // forward: the posts list was [...new, ...old]
        expect(mergeLatestActivity(['a', 'b'], ['n1', 'n2'], new Set(), activity, true)).toEqual(sortAll(['n1', 'n2', 'a', 'b'], activity));
        // backward: the posts list was [...old, ...new]
        expect(mergeLatestActivity(['a', 'b'], ['n1', 'n2'], new Set(), activity, false)).toEqual(sortAll(['a', 'b', 'n1', 'n2'], activity));
    });

    it('matches sorting everything again, over random steps with distinct times', () => {
        let seed = 7;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const times = new Set<number>();
        const uniqueTime = () => {
            let time;
            do { time = Math.floor(random() * 1e9); } while (times.has(time));
            times.add(time);
            return time;
        };

        const activity: Record<string, number> = {};
        let latestPosts: string[] = [];
        let sorted: string[] = [];
        let next = 0;

        for (let step = 0; step < 200; step++) {
            const isRecurseForward = random() < 0.5;
            const newPostIds = Array.from({ length: Math.floor(random() * 4) }, () => `p${next++}`);
            newPostIds.forEach((postId) => { activity[postId] = uniqueTime(); });

            const changed = new Set<string>();
            for (let index = 0; index < 3 && latestPosts.length; index++) {
                if (random() < 0.5) {
                    const postId = latestPosts[Math.floor(random() * latestPosts.length)];
                    activity[postId] = uniqueTime();
                    changed.add(postId);
                }
            }
            changed.add('not-listed');

            latestPosts = isRecurseForward ? [...newPostIds, ...latestPosts] : [...latestPosts, ...newPostIds];
            sorted = mergeLatestActivity(sorted, newPostIds, changed, activity, isRecurseForward);

            expect(sorted).toEqual(sortAll(latestPosts, activity));
        }
    });
});

describe('getNewPostLatestActivity, scanning forward', () => {
    const post = { postId: '1', replyToPostId: '', postLevel: 'Post', timestamp: 10 } as Post;
    const reply = (timestamp: number) => ({ postId: `r${timestamp}`, replyToPostId: '1', postLevel: 'Reply', timestamp }) as Post;
    const activityAfter = (activity: Record<string, number>, newPost: Post) => getNewPostLatestActivity(true, newPost, { current: { 1: post } }, { current: activity });

    it('gives the post the time of a new reply', () => {
        expect(activityAfter({ 1: 10 }, reply(50))).toEqual({ r50: 50, 1: 50 });
    });

    it('keeps the later time of your own reply, shown before an earlier block was scanned', () => {
        expect(activityAfter({ 1: 50 }, reply(40))).toEqual({ r40: 40, 1: 50 });
    });
});

describe('insertByTime', () => {
    it('gives what merging gives, ties included', () => {
        for (let run = 0; run < 300; run++) {
            const isRecurseForward = run % 2 === 0;
            const times: Record<string, number> = {};
            let inserted: string[] = [];
            let merged: string[] = [];

            for (let index = 0; index < 12; index++) {
                const id = String(index);
                times[id] = Math.floor(Math.random() * 6) + 1;
                inserted = insertByTime(inserted, id, (other) => times[other], isRecurseForward);
                merged = mergeSortedByTime(merged, [id], (other) => times[other], isRecurseForward);
            }

            expect(inserted).toEqual(merged);
        }
    });

    it('doesn\'t go past ids whose time isn\'t known, which stay where they are', () => {
        const times: Record<string, number> = { a: 30, b: 10, c: 40 };
        const timeOf = (id: string): number | undefined => times[id];

        expect(insertByTime(['a', 'unknown'], 'b', timeOf, false)).toEqual(['a', 'unknown', 'b']);
        expect(insertByTime(['unknown', 'a'], 'c', timeOf, true)).toEqual(['c', 'unknown', 'a']);
    });
});

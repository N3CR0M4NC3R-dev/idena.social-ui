import { describe, expect, it } from 'vitest';
import { mergeLatestActivity } from './latestActivity';

// What App did before: sort the whole posts list by latest activity, a stable sort.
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

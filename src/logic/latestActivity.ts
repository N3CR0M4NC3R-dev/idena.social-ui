// The "Latest activity" feed: the posts sorted by their latest activity, newest first. A scan step adds a few posts
// and moves the few whose activity it changed, so they're merged into the sorted list instead of sorting it all again.
//
// Ties keep the order a stable sort of the posts list would give them: scanning forward, new posts go before posts
// with the same time (they're prepended to the posts list); scanning backward, after them (they're appended).

export const mergeLatestActivity = (
    sorted: string[],
    newPostIds: string[],
    changedPostIds: Set<string>,
    latestActivity: Record<string, number>,
    isRecurseForward: boolean,
) => {
    const timeOf = (postId: string) => latestActivity[postId] ?? 0;

    // Posts already listed whose activity changed come out, to go back in at their new place. Changed ids that aren't
    // listed (replies, comments, posts not loaded) are left out.
    const kept: string[] = [];
    const moved: string[] = [];

    for (let index = 0; index < sorted.length; index++) {
        const postId = sorted[index];
        (changedPostIds.has(postId) ? moved : kept).push(postId);
    }

    if (!newPostIds.length && !moved.length) {
        return sorted;
    }

    return mergeSortedByTime(kept, [...newPostIds, ...moved], timeOf, isRecurseForward);
};

// Merges unsorted new ids into a list sorted newest first. Ties: scanning forward, the new ids go before ids already
// listed with the same time; scanning backward, after them. New ids with the same time keep their order.
export const mergeSortedByTime = (
    sorted: string[],
    newIds: string[],
    timeOf: (id: string) => number,
    isRecurseForward: boolean,
) => {
    const inserted = [...newIds].sort((a, b) => timeOf(b) - timeOf(a));
    const merged: string[] = new Array(sorted.length + inserted.length);

    let sortedIndex = 0;
    let insertedIndex = 0;

    for (let index = 0; index < merged.length; index++) {
        const takeInserted = insertedIndex < inserted.length && (sortedIndex >= sorted.length || (isRecurseForward
            ? timeOf(inserted[insertedIndex]) >= timeOf(sorted[sortedIndex])
            : timeOf(inserted[insertedIndex]) > timeOf(sorted[sortedIndex])));

        merged[index] = takeInserted ? inserted[insertedIndex++] : sorted[sortedIndex++];
    }

    return merged;
};

// Adds an id to a list sorted newest first, at the end the scan adds at, but for the ids it belongs behind there: one you
// sent is added once it's in a block, before the scan gets to those ahead of it. Ties as in mergeSortedByTime. An id
// whose time isn't known (undefined) isn't passed.
export const insertByTime = (sorted: string[], newId: string, timeOf: (id: string) => number | undefined, isRecurseForward: boolean) => {
    const time = timeOf(newId) ?? 0;
    let index = isRecurseForward ? 0 : sorted.length;

    if (isRecurseForward) {
        while (index < sorted.length && (timeOf(sorted[index]) ?? 0) > time) index++;
    } else {
        while (index > 0 && (timeOf(sorted[index - 1]) ?? time) < time) index--;
    }

    return [...sorted.slice(0, index), newId, ...sorted.slice(index)];
};

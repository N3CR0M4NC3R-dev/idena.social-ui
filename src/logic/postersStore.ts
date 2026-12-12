import type { FetchedPoster, Poster } from './asyncUtils';
import { getDb, POSTERS_STORE } from './db';

export const POSTER_TTL_MS = 24 * 60 * 60 * 1000;
// An incomplete poster is looked up again on its next sighting after this.
export const POSTER_RETRY_MS = 5 * 60 * 1000;

export const loadPostersCache = async () => {
    const storedPosters = {} as Record<string, Poster>;

    try {
        const db = await getDb();
        if (!db) return storedPosters;

        const records = await db.getAll(POSTERS_STORE);

        for (let index = 0; index < records.length; index++) {
            const record = records[index];
            storedPosters[record.address] = record;
        }

    } catch (error) {
        console.warn(`could not load ${POSTERS_STORE} content cache`, error);
    }

    return storedPosters;
};

export const cachePoster = async (newPoster: Poster) => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.put(POSTERS_STORE, newPoster);
    } catch (error) {
        console.warn('could not save content cache', error);
    }
};

export const clearPostersCache = async () => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.clear(POSTERS_STORE);
    } catch (error) {
        console.warn('could not clear content caches', error);
    }
};

// A lookup's parts that failed to load (a slow IPFS read, a node or indexer error) keep what was known before, or else
// show as missing, and the poster is marked incomplete. Cached as they came, they'd hide a profile picture for a day.
export const completePoster = (fetched: FetchedPoster, previous?: Poster): Poster => {
    const incomplete = fetched.state === undefined || fetched.age === undefined || fetched.name === undefined
        || fetched.bio === undefined || fetched.picture === undefined || !fetched.robohash1 || !fetched.robohash5;
    // Nothing read before it either, neither a picture nor its absence: the profile page offers a retry.
    const pictureUnavailable = fetched.picture === undefined && (previous?.picture === undefined || !!previous.pictureUnavailable);

    return {
        ...fetched,
        state: fetched.state ?? previous?.state ?? 'Not validated',
        age: fetched.age ?? previous?.age ?? 0,
        name: fetched.name ?? previous?.name ?? '',
        bio: fetched.bio ?? previous?.bio ?? '',
        picture: fetched.picture !== undefined ? fetched.picture : previous?.picture ?? null,
        robohash1: fetched.robohash1 ?? previous?.robohash1,
        robohash5: fetched.robohash5 ?? previous?.robohash5,
        ...(incomplete ? { incomplete } : {}),
        ...(pictureUnavailable ? { pictureUnavailable } : {}),
    };
};

export const isPosterMissingOrStale = (poster?: Poster) => {
    const maxAge = poster?.incomplete ? POSTER_RETRY_MS : POSTER_TTL_MS;
    return !poster?.address || !poster.fetchedAt || Date.now() - poster.fetchedAt > maxAge;
};

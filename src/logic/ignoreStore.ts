import { getDb, IGNORES_STORE } from './db';

// owner: for a message that couldn't be read, the address whose key tried: another address may read it.
export type IgnoreItem = { txHash: string, method: string, reason: string, owner?: string };

// pre-v7: the ignore reason for messages sent to contracts before v6, which no one can read.
export const MESSAGE_BEFORE_CONTRACT_V6 = 'before-contract-v6';

// Whether the scanners skip a transaction: a private or clear message that couldn't be read only for the address that
// tried, since another address's key may read it; anything else for everyone.
export const isIgnored = (ignore: IgnoreItem | undefined, address: string, messageMethod: string) => {
    if (!ignore) return false;
    if (ignore.method !== messageMethod || ignore.reason === MESSAGE_BEFORE_CONTRACT_V6) return true;
    return ignore.owner === address.toLowerCase();
};

export const loadIgnoresCache = async () => {
    const storedIgnores = {} as Record<string, IgnoreItem>;

    try {
        const db = await getDb();
        if (!db) return storedIgnores;

        const records = await db.getAll(IGNORES_STORE);

        for (let index = 0; index < records.length; index++) {
            const record = records[index];
            storedIgnores[record.txHash] = record;
        }

    } catch (error) {
        console.warn(`could not load ${IGNORES_STORE} content cache`, error);
    }

    return storedIgnores;
};

export const cacheIgnore = async (newIgnore: IgnoreItem) => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.put(IGNORES_STORE, newIgnore);
    } catch (error) {
        console.warn('could not save content cache', error);
    }
};

export const clearIgnoresCache = async () => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.clear(IGNORES_STORE);
    } catch (error) {
        console.warn('could not clear content caches', error);
    }
};

// The messages an address couldn't read. The store has no owner index: it's read through once.
export const clearIgnoresCacheForOwner = async (owner: string) => {
    try {
        const db = await getDb();
        if (!db) return;

        const tx = db.transaction(IGNORES_STORE, 'readwrite');
        const lowerCaseOwner = owner.toLowerCase();

        for await (const cursor of tx.store.iterate()) {
            if ((cursor.value as IgnoreItem).owner === lowerCaseOwner) {
                await cursor.delete();
            }
        }

        await tx.done;
    } catch (error) {
        console.warn('could not clear ignores for owner', error);
    }
};

import { openDB, type IDBPDatabase } from 'idb';

const DB_NAME = 'idena-social';
const DB_VERSION = 6;
export const POSTS_STORE = 'posts';
export const POSTERS_STORE = 'posters';
export const TIPS_STORE = 'tips';
export const MESSAGES_STORE = 'messages';
export const IGNORES_STORE = 'ignores';
export const BLOCKS_CAPTURED_RANGE_STORE = 'blocks_captured_range';
export const NOTIFICATIONS_STORE = 'notifications';
export const MESSAGE_READ_STATUS_STORE = 'message_read_status';
export const MODERATION_EVENTS_STORE = 'moderation_events';
export const MODERATION_META_STORE = 'moderation_meta';
export const LIKES_STORE = 'likes';
export const DELETES_STORE = 'deletes';
export const PUBLIC_MESSAGES_STORE = 'public_messages';

let dbPromise: Promise<IDBPDatabase | undefined> | undefined;

export const getDb = () => {
    if (!dbPromise) {
        dbPromise = openDB(DB_NAME, DB_VERSION, {
            // Async, awaiting only the upgrade's own requests: the upgrade transaction stays open until they're done.
            async upgrade(db, oldVersion, _newVersion, transaction) {
                if (!db.objectStoreNames.contains(POSTS_STORE)) {
                    db.createObjectStore(POSTS_STORE, { keyPath: 'txHash' });
                }
                if (!db.objectStoreNames.contains(TIPS_STORE)) {
                    db.createObjectStore(TIPS_STORE, { keyPath: 'txHash' });
                }
                if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
                    const messagesStore = db.createObjectStore(MESSAGES_STORE, { keyPath: ['txHash', 'owner'] });
                    messagesStore.createIndex('owner_idx', 'owner');
                }
                if (!db.objectStoreNames.contains(POSTERS_STORE)) {
                    db.createObjectStore(POSTERS_STORE, { keyPath: 'address' });
                }
                if (!db.objectStoreNames.contains(IGNORES_STORE)) {
                    db.createObjectStore(IGNORES_STORE, { keyPath: 'txHash' });
                }
                if (!db.objectStoreNames.contains(BLOCKS_CAPTURED_RANGE_STORE)) {
                    db.createObjectStore(BLOCKS_CAPTURED_RANGE_STORE, { keyPath: 'start_block_height' });
                }
                if (!db.objectStoreNames.contains(NOTIFICATIONS_STORE)) {
                    const notificationsStore = db.createObjectStore(NOTIFICATIONS_STORE, { keyPath: ['key', 'owner'] });
                    notificationsStore.createIndex('owner_idx', 'owner');
                }
                if (!db.objectStoreNames.contains(MESSAGE_READ_STATUS_STORE)) {
                    const messageReadStatusStore = db.createObjectStore(MESSAGE_READ_STATUS_STORE, { keyPath: ['messageId', 'owner'] });
                    messageReadStatusStore.createIndex('owner_idx', 'owner');
                }
                // v4: the moderation contract's decoded events, and where the replay of them got to.
                if (!db.objectStoreNames.contains(MODERATION_EVENTS_STORE)) {
                    db.createObjectStore(MODERATION_EVENTS_STORE, { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains(MODERATION_META_STORE)) {
                    db.createObjectStore(MODERATION_META_STORE, { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains(LIKES_STORE)) {
                    db.createObjectStore(LIKES_STORE, { keyPath: 'txHash' });
                }
                if (!db.objectStoreNames.contains(DELETES_STORE)) {
                    db.createObjectStore(DELETES_STORE, { keyPath: 'txHash' });
                }
                if (!db.objectStoreNames.contains(PUBLIC_MESSAGES_STORE)) {
                    db.createObjectStore(PUBLIC_MESSAGES_STORE, { keyPath: 'txHash' });
                }
                // v6 (contract v7): earlier contracts' ids got a version prefix. Everything but the moderation data (its
                // replay has its own version) is cleared once, so history is scanned again as in a new browser.
                // post_activity: the notifications' old store.
                if (oldVersion >= 1 && oldVersion < 6) {
                    if (db.objectStoreNames.contains('post_activity')) {
                        db.deleteObjectStore('post_activity');
                    }
                    for (const store of [
                        POSTS_STORE, POSTERS_STORE, TIPS_STORE, MESSAGES_STORE, IGNORES_STORE, BLOCKS_CAPTURED_RANGE_STORE,
                        NOTIFICATIONS_STORE, MESSAGE_READ_STATUS_STORE, LIKES_STORE, DELETES_STORE, PUBLIC_MESSAGES_STORE,
                    ]) {
                        await transaction.objectStore(store).clear();
                    }
                }
            },
            blocking(_currentVersion, _blockedVersion, event) {
                (event.target as IDBDatabase)?.close();
                dbPromise = undefined;
            },
        }).catch((error) => {
            console.warn('indexeddb cache unavailable, falling back to memory only', error);
            return undefined;
        });
    }

    return dbPromise;
};

// Deletes what a store's owner_idx index lists under any of these owners.
export const deleteByOwner = async (storeName: string, owners: string[]) => {
    try {
        const db = await getDb();
        if (!db) return;

        const tx = db.transaction(storeName, 'readwrite');
        const index = tx.store.index('owner_idx');

        for (const owner of new Set(owners)) {
            const keys = await index.getAllKeys(owner);
            await Promise.all(keys.map((key) => tx.store.delete(key)));
        }

        await tx.done;
    } catch (error) {
        console.warn(`could not clear ${storeName} for owner`, error);
    }
};

export const createTxHashStore = <T extends { txHash: string }>(storeName: string) => ({
    load: async () => {
        const stored = {} as Record<string, T>;

        try {
            const db = await getDb();
            if (!db) return stored;

            const records: T[] = await db.getAll(storeName);
            for (const record of records) {
                stored[record.txHash] = record;
            }
        } catch (error) {
            console.warn(`could not load ${storeName} content cache`, error);
        }

        return stored;
    },
    put: async (item: T) => {
        try {
            const db = await getDb();
            if (!db) return;

            await db.put(storeName, item);
        } catch (error) {
            console.warn('could not save content cache', error);
        }
    },
    clear: async () => {
        try {
            const db = await getDb();
            if (!db) return;

            await db.clear(storeName);
        } catch (error) {
            console.warn('could not clear content caches', error);
        }
    },
});

import { decryptTextWithPrivateKey, encryptTextWithPrivateKey, type Message } from './asyncUtils';
import { createTxHashStore, deleteByOwner, getDb, MESSAGES_STORE, PUBLIC_MESSAGES_STORE } from './db';
import type { UnlockKey } from './signedTx';

export type StoredMessage = { txHash: string; owner: string; encryptedMessage: string };

let loadedMessagesOwner = '';

export const loadMessagesCache = async (owner: string, unlockKey: UnlockKey) => {
    const messagesOwner = owner.toLowerCase();

    if (loadedMessagesOwner === messagesOwner) return;

    loadedMessagesOwner = messagesOwner;

    const storedMessages = {} as Record<string, Message>;

    try {
        const db = await getDb();
        if (!db) return storedMessages;

        const records = await db.getAllFromIndex(MESSAGES_STORE, 'owner_idx', owner);

        for (let index = 0; index < records.length; index++) {
            const record = records[index];
            const stringifiedMessage = await decryptTextWithPrivateKey(record.encryptedMessage, unlockKey);
            const message = JSON.parse(stringifiedMessage);
            // A media file does not survive JSON (it comes back as {}), so the media is fetched again.
            delete message.image;
            delete message.video;
            delete message.audio;
            storedMessages[record.txHash] = { ...message, mediaResolved: !message.media };
        }

    } catch (error) {
        console.warn(`could not load ${MESSAGES_STORE} content cache`, error);
    }

    if (loadedMessagesOwner !== messagesOwner) return;

    return storedMessages;
};

export const cacheMessage = async (newMessage: Message, owner: string, unlockKey: UnlockKey) => {
    try {
        const db = await getDb();
        if (!db) return;

        const stringifiedMessage = JSON.stringify(newMessage);
        const { encryptedMessage } = await encryptTextWithPrivateKey(stringifiedMessage, unlockKey);

        await db.put(MESSAGES_STORE, { txHash: newMessage.txHash, owner, encryptedMessage });
    } catch (error) {
        console.warn('could not save content cache', error);
    }
};

// Anyone can read public messages: cached once for every account, unencrypted.
export const publicMessagesStore = createTxHashStore<Message>(PUBLIC_MESSAGES_STORE);

// Private and clear messages are cached encrypted for their owner, so only with their key.
export const cacheAnyMessage = async (message: Message, owner: string, unlockKey: UnlockKey | undefined) => {
    if (message.kind === 'public') {
        await publicMessagesStore.put(message);
    } else if (unlockKey) {
        await cacheMessage(message, owner, unlockKey);
    }
};

export const clearMessagesCache = async () => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.clear(MESSAGES_STORE);
    } catch (error) {
        console.warn('could not clear content caches', error);
    }
};

// An address's messages are stored under the address as it was given: both casings are cleared.
export const clearMessagesCacheForOwner = (owner: string) => deleteByOwner(MESSAGES_STORE, [owner, owner.toLowerCase()]);

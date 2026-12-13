import type { NotificationItem } from '../App.exports';
import { deleteByOwner, getDb, NOTIFICATIONS_STORE } from './db';
import { getNotificationKey } from './utils';

export type StoredNotification = { key: string; owner: string; notification: NotificationItem };

export const loadNotificationsCache = async (owner: string) => {
    const storedNotifications = new Map<string, NotificationItem>();

    try {
        const db = await getDb();
        if (!db) return storedNotifications;

        const records: StoredNotification[] = await db.getAllFromIndex(NOTIFICATIONS_STORE, 'owner_idx', owner.toLowerCase());

        for (let index = 0; index < records.length; index++) {
            const record = records[index];
            storedNotifications.set(record.key, record.notification);
        }

    } catch (error) {
        console.warn(`could not load ${NOTIFICATIONS_STORE} content cache`, error);
    }

    return storedNotifications;
};

export const cacheNotification = async (newNotification: NotificationItem, owner: string) => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.put(NOTIFICATIONS_STORE, { key: getNotificationKey(newNotification), owner: owner.toLowerCase(), notification: newNotification });
    } catch (error) {
        console.warn('could not save content cache', error);
    }
};

export const deleteNotification = async (notificationKey: string, owner: string) => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.delete(NOTIFICATIONS_STORE, [notificationKey, owner.toLowerCase()]);
    } catch (error) {
        console.warn('could not delete from content cache', error);
    }
};

export const clearNotificationsCache = async () => {
    try {
        const db = await getDb();
        if (!db) return;

        await db.clear(NOTIFICATIONS_STORE);
    } catch (error) {
        console.warn('could not clear content caches', error);
    }
};

export const clearNotificationsCacheForOwner = (owner: string) => deleteByOwner(NOTIFICATIONS_STORE, [owner.toLowerCase()]);

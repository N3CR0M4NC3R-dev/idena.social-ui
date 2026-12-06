import { clearIgnoresCacheForOwner } from './ignoreStore';
import { clearMessageReadStatusCacheForOwner } from './messageReadStatusStore';
import { clearMessagesCacheForOwner } from './messagesStore';
import { forgetModeratorReports } from './moderationReports';
import { clearNotificationsCacheForOwner } from './notificationsStore';

// Everything this browser keeps about an account besides its session: its messages, which of them it read, its
// notifications, the messages it couldn't read and, as a moderator, the reports it dismissed and saw. What's public
// on chain (posts, posters, tips, moderation) stays cached for everyone.
export const clearAccountData = async (address: string) => {
    forgetModeratorReports(address);

    await Promise.all([
        clearMessagesCacheForOwner(address),
        clearMessageReadStatusCacheForOwner(address),
        clearNotificationsCacheForOwner(address),
        clearIgnoresCacheForOwner(address),
    ]);
};

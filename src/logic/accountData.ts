import { clearBlocksCapturedRange } from './blocksCapturedStore';
import { clearIgnoresCacheForOwner } from './ignoreStore';
import { forgetKeptCopies } from './longVideoKeepCopy';
import { clearMessageReadStatusCacheForOwner } from './messageReadStatusStore';
import { clearMessagesCacheForOwner } from './messagesStore';
import { forgetModeratorReports } from './moderationReports';
import { clearNotificationsCacheForOwner } from './notificationsStore';
import { announceLogout, endSession } from './session';

// Everything this browser keeps about an account besides its session: its messages, which of them it read, its
// notifications, the messages it couldn't read, the long videos it kept a copy of and, as a moderator, the reports it
// dismissed and saw. What's public
// on chain (posts, posters, tips, moderation) stays cached for everyone.
export const clearAccountData = async (address: string) => {
    forgetModeratorReports(address);
    forgetKeptCopies(address);

    await Promise.all([
        clearMessagesCacheForOwner(address),
        clearMessageReadStatusCacheForOwner(address),
        clearNotificationsCacheForOwner(address),
        clearIgnoresCacheForOwner(address),
    ]);
};

// Logs out and forgets the account in this browser (its session, and the data above), then starts the app again logged
// out. Other tabs logged in with it log out too.
export const logOutAndForget = (address: string) => {
    endSession({ manual: true });
    announceLogout(address);
    Promise.all([clearAccountData(address), clearBlocksCapturedRange()]).then(() => window.location.replace('/'));
};

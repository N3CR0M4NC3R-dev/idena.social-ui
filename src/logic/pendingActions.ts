import type { TxOutcome } from './pendingTx';
import { getCallReceiptErrors } from './signedTx';
import { getDisplayTipAmount } from './utils';

// Your likes, unlikes, tips and deletes from when you send them until they're in a block. They're kept apart from the scanned
// ones, and never cached: one that fails is only left out again. Once in a block, the scanner's own code adds it.

// signing: opened in the Idena Web App, and not signed yet as far as the node knows.
export type PendingStatus = 'sending' | 'signing' | 'unconfirmed';

// postId: what it's for, which for a message is messagePrefix and its id. amount: a tip's, in base units. payloadArgs: a
// message's like's, which is a message itself. following: stops waiting for it.
export type PendingAction = { kind: 'like' | 'unlike' | 'tip' | 'delete', postId: string, amount?: number, payloadArgs?: Uint8Array[], status: PendingStatus, txHash?: string, following: AbortController };

export type PendingDelete = PendingAction & { kind: 'delete' };

// A like or tip as a list shows it, unless it's in a block.
export type WithPendingStatus<T> = T & { pendingStatus?: PendingStatus };

export const pendingStatusTexts: Record<PendingStatus, string> = {
    sending: 'Sending…',
    signing: 'Waiting for you to sign',
    unconfirmed: 'Unconfirmed',
};

// The last like or unlike of a post you sent: the heart shows what it does, whatever came before.
export const getPendingLike = (pending: PendingAction[], postId: string) => pending.filter((action) => action.postId === postId && (action.kind === 'like' || action.kind === 'unlike')).at(-1);

// Of your post, reply or comment: it's still there until this is in a block.
export const getPendingDelete = (pending: PendingAction[], postId: string) => pending.find((action): action is PendingDelete => action.postId === postId && action.kind === 'delete');

// Of a message, newest first: each one counts, as a message's likes can't be undone.
export const getPendingMessageLikes = (pending: PendingAction[], postId: string) => pending.filter((action) => action.postId === postId && action.kind === 'like').reverse();

// Newest first, as a post's tips are listed.
export const getPendingTips = (pending: PendingAction[], postId: string) => pending.filter((action) => action.postId === postId && action.kind === 'tip').reverse();

// What didn't go through. Transactions are mined in order, so one dropped before a block takes the later ones with it:
// those share one notice, as do the others the contract didn't refuse.
// id: a post's or message's (pendingContent.ts), which is still shown, as failed, until it's sent again or dismissed.
// path: the page to see what it was for, or the failed post or message itself.
export type FailedSend = { kind: PendingAction['kind'] | 'post' | 'reply' | 'comment' | 'message', amount?: number, id?: string, path: string };
export type FailedOutcome = { status: 'rejected' | 'dropped' | 'replaced' | 'notFound', reason?: string };
export type SendFailure = FailedOutcome & { id: number, sends: FailedSend[] };

// Undefined when it didn't fail, or is only no longer waited for.
export const getFailedOutcome = (outcome: TxOutcome): FailedOutcome | undefined => {
    if (outcome.status === 'stopped') return undefined;
    if (outcome.status === 'mined') return outcome.receipt.success ? undefined : { status: 'rejected', reason: getCallReceiptErrors(outcome.receipt)[0] };

    return { status: outcome.status };
};

export const addSendFailure = (failures: SendFailure[], send: FailedSend, outcome: FailedOutcome): SendFailure[] => {
    const { status } = outcome;

    return status !== 'rejected' && failures.some((failure) => failure.status === status)
        ? failures.map((failure) => failure.status === status ? { ...failure, sends: [...failure.sends, send] } : failure)
        : [...failures, { id: (failures.at(-1)?.id ?? 0) + 1, ...outcome, sends: [send] }];
};

// Without the post or message of this id: it's been sent again or dismissed.
export const withoutFailedSend = (failures: SendFailure[], id: string) => failures
    .map((failure) => ({ ...failure, sends: failure.sends.filter((send) => send.id !== id) }))
    .filter(({ sends }) => sends.length);

// "like", "2 likes and tip of 10 iDNA".
const describeSends = (sends: FailedSend[]) => {
    const counts = new Map<string, number>();

    for (const { kind, amount } of sends) {
        const key = kind === 'tip' ? `tip| of ${getDisplayTipAmount(amount ?? 0)} iDNA` : `${kind}|`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const parts = [...counts].map(([key, count]) => {
        const [noun, rest] = key.split('|');
        return count > 1 ? `${count} ${noun === 'reply' ? 'replies' : `${noun}s`}${rest}` : `${noun}${rest}`;
    });

    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
};

export const getSendFailureText = ({ status, reason, sends }: SendFailure) => {
    const what = describeSends(sends);
    const several = sends.length > 1;
    const [ it, its, was, isnt, wasnt ] = several ? ['they', 'their', 'were', 'aren\'t', 'weren\'t'] : ['it', 'its', 'was', 'isn\'t', 'wasn\'t'];
    const nothingCharged = `othing was charged for ${several ? 'them' : 'it'}`;

    switch (status) {
    case 'rejected':
        return `Your ${what} failed: ${reason?.replace(/\.$/, '') || 'the contract refused it'}. The fee was still charged${sends[0].kind === 'tip' ? ', but the tip wasn\'t taken' : ''}.`;
    case 'dropped':
        return `Your ${what} ${was} dropped before ${it} ${was} in a block, so n${nothingCharged}. You can try again.`;
    case 'replaced':
        return `Your ${what} ${wasnt} sent: another transaction from your account took ${its} place. N${nothingCharged}.`;
    case 'notFound':
        return `Your ${what} ${isnt} confirmed: ${it} ${wasnt} in a block after 10 minutes. If you signed ${several ? 'them' : 'it'}, ${it} can still go through.`;
    }
};

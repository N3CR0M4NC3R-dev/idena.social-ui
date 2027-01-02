import { addSendFailure, getFailedOutcome, getPendingDelete, getPendingLike, getPendingMessageLikes, getPendingTips, getSendFailureText, withoutFailedSend, type FailedSend, type PendingAction, type SendFailure } from './pendingActions';
import type { TxOutcome, TxReceipt } from './pendingTx';

const action = (kind: PendingAction['kind'], postId = '1', amount?: number): PendingAction => ({ kind, postId, amount, status: 'unconfirmed', following: new AbortController() });
const send = (kind: FailedSend['kind'], amount?: number, id?: string): FailedSend => ({ kind, amount, id, path: '/post/1' });
const iDNA = 1e18;
const rejected = (receipt: Partial<TxReceipt>): TxOutcome => ({ status: 'mined', txHash: '0x1', timestamp: 1, receipt: { success: false, txFee: '0', gasCost: '0', ...receipt } });
const dropped: TxOutcome = { status: 'dropped', txHash: '0x1' };

const fail = (...items: [FailedSend, TxOutcome][]) => items.reduce<SendFailure[]>((failures, [item, outcome]) => addSendFailure(failures, item, getFailedOutcome(outcome)!), []);
const texts = (failures: SendFailure[]) => failures.map(getSendFailureText);

describe('pending likes, tips and deletes', () => {
    it('follows the last like or unlike sent for a post', () => {
        const pending = [action('like'), action('like', '2'), action('tip'), action('unlike'), action('tip')];

        expect(getPendingLike(pending, '1')).toBe(pending[3]);
        expect(getPendingLike(pending, '2')).toBe(pending[1]);
        expect(getPendingLike(pending, '3')).toBeUndefined();
    });

    it('lists a post\'s tips newest first', () => {
        const pending = [action('tip'), action('like'), action('tip', '2'), action('tip')];

        expect(getPendingTips(pending, '1')).toEqual([pending[3], pending[0]]);
    });

    it('keeps a post\'s delete apart from its likes and tips', () => {
        const pending = [action('like'), action('delete'), action('tip', '2')];

        expect(getPendingDelete(pending, '1')).toBe(pending[1]);
        expect(getPendingDelete(pending, '2')).toBeUndefined();
        expect(getPendingLike(pending, '1')).toBe(pending[0]);
        expect(getPendingTips(pending, '1')).toEqual([]);
    });

    it('counts each like of a message, and not those of the post with the same id', () => {
        const pending = [action('like', 'message:1'), action('like', '1'), action('like', 'message:1')];

        expect(getPendingMessageLikes(pending, 'message:1')).toEqual([pending[2], pending[0]]);
        expect(getPendingLike(pending, '1')).toBe(pending[1]);
    });
});

describe('the notice of what failed', () => {
    it('gives the contract\'s reason, and what it cost', () => {
        expect(texts(fail([send('like'), rejected({ error: 'non-existent post' })]))).toEqual(['Your like failed: non-existent post. The fee was still charged.']);
        expect(texts(fail([send('tip', 10 * iDNA), rejected({ error: 'non-existent post.' })]))).toEqual(['Your tip of 10 iDNA failed: non-existent post. The fee was still charged, but the tip wasn\'t taken.']);
        expect(texts(fail([send('unlike'), rejected({})]))).toEqual(['Your unlike failed: the contract refused it. The fee was still charged.']);
    });

    it('takes the reason from the call\'s actions when the receipt itself has none', () => {
        expect(texts(fail([send('like'), rejected({ actionResult: { success: false, error: 'out of gas' } })]))[0]).toContain('failed: out of gas.');
    });

    it('is shared by those dropped together, and by none the contract refused', () => {
        const failures = fail(
            [send('like'), rejected({ error: 'a' })],
            [send('like'), dropped],
            [send('tip', 10 * iDNA), dropped],
            [send('like'), dropped],
            [send('like'), rejected({ error: 'b' })],
        );

        expect(texts(failures)).toEqual([
            'Your like failed: a. The fee was still charged.',
            'Your 2 likes and tip of 10 iDNA were dropped before they were in a block, so nothing was charged for them. You can try again.',
            'Your like failed: b. The fee was still charged.',
        ]);
        expect(new Set(failures.map(({ id }) => id)).size).toBe(3);
    });

    it('reads well for one, and for several', () => {
        expect(texts(fail([send('like'), dropped]))).toEqual(['Your like was dropped before it was in a block, so nothing was charged for it. You can try again.']);
        expect(texts(fail([send('tip', iDNA / 2), { status: 'replaced' }]))).toEqual(['Your tip of 0.5 iDNA wasn\'t sent: another transaction from your account took its place. Nothing was charged for it.']);
        expect(texts(fail([send('like'), { status: 'notFound' }]))).toEqual(['Your like isn\'t confirmed: it wasn\'t in a block after 10 minutes. If you signed it, it can still go through.']);
        expect(texts(fail([send('like'), dropped], [send('unlike'), dropped], [send('tip', iDNA), dropped], [send('tip', iDNA), dropped]))[0]).toMatch(/^Your like, unlike and 2 tips of 1 iDNA were dropped/);
    });

    it('names posts, replies, comments and messages', () => {
        expect(texts(fail([send('post'), rejected({ error: 'a' })]))).toEqual(['Your post failed: a. The fee was still charged.']);
        expect(texts(fail([send('reply'), dropped], [send('reply'), dropped], [send('comment'), dropped]))[0]).toMatch(/^Your 2 replies and comment were dropped/);
        expect(texts(fail([send('message'), dropped], [send('message'), dropped]))[0]).toMatch(/^Your 2 messages were dropped/);
    });

    it('names deletes', () => {
        expect(texts(fail([send('delete'), rejected({ error: 'a' })]))).toEqual(['Your delete failed: a. The fee was still charged.']);
        expect(texts(fail([send('delete'), dropped], [send('delete'), dropped]))[0]).toMatch(/^Your 2 deletes were dropped/);
    });

    it('goes once the posts in it are sent again or dismissed', () => {
        const failures = fail([send('post', undefined, 'pending:1'), dropped], [send('like'), dropped], [send('post', undefined, 'pending:2'), rejected({ error: 'a' })]);

        expect(texts(withoutFailedSend(failures, 'pending:1'))[0]).toMatch(/^Your like was dropped/);
        expect(withoutFailedSend(failures, 'pending:2')).toEqual([failures[0]]);
        expect(withoutFailedSend(failures, 'pending:3')).toEqual(failures);
    });

    it('isn\'t shown for one that went through, or that you stopped waiting for', () => {
        expect(getFailedOutcome(rejected({ success: true }))).toBeUndefined();
        expect(getFailedOutcome({ status: 'stopped' })).toBeUndefined();
    });
});

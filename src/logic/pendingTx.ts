import type { RpcClient } from './asyncUtils';
import { confirmSentTx, findBuiltTx, recheckSentNonces, wait, WEB_APP_CONFIRM_TIMEOUT_MS, type BuiltTx, type CallReceipt, type SentTx } from './signedTx';
import { isMined, MAX_MISSING_POLLS, POLL_MS } from './storePacing';

// Follows the contract calls sent from this browser until each is in a block, or never will be, in one loop for all of
// them. Time passing, or a node that doesn't answer, never makes one count as failed.

export type ReceiptEvent = { contract?: string, event: string, args: string[] };
export type TxReceipt = CallReceipt & { contract?: string, method?: string, events?: ReceiptEvent[] | null };

// mined: in a block, where the contract can still have refused it (receipt.success), and the fee is charged either way.
// timestamp: its block's.
// dropped: the node no longer knows it, so nothing was charged for it.
// replaced, notFound: opened in the Idena Web App, where another transaction took its place, or it wasn't signed in time.
// stopped: by the signal.
export type TxOutcome =
    | { status: 'mined', txHash: string, timestamp: number, receipt: TxReceipt }
    | { status: 'dropped', txHash: string }
    | { status: 'replaced' | 'notFound' | 'stopped' };

type FollowedTx = {
    rpcClient: RpcClient,
    from: string,
    txHash?: string,
    // Opened in the Idena Web App, until it's signed.
    unsigned?: { built: BuiltTx, onSigned?: () => void },
    missingPolls: number,
    heldPolls: number,
    outcome?: TxOutcome,
    give: (outcome: TxOutcome) => void,
};

// A node holds up to 64 pending transactions per address. They're mined in order, so the first ones tell enough.
const TXS_AT_ONCE = 10;
// About a minute of waiting for the ones sent before it, whose outcome a node that lags can miss.
const MAX_HELD_POLLS = 20;

// In the order they were sent.
const followed: FollowedTx[] = [];
let polling = false;

const lookUp = async (tx: FollowedTx) => {
    const txHash = tx.txHash!;
    const { result } = await tx.rpcClient('bcn_transaction', [txHash], true);

    // No answer.
    if (result === undefined) return;

    if (result === null) {
        if (++tx.missingPolls >= MAX_MISSING_POLLS) {
            tx.outcome = { status: 'dropped', txHash };
            recheckSentNonces();
        }
        return;
    }

    tx.missingPolls = 0;

    // The receipt is only asked for once it's in a block: for a pending transaction, the node's request fails (idena-go's
    // TxReceipt). Several nodes answer as the public one, so that can still happen: it's then asked for again.
    if (!isMined(result)) return;

    confirmSentTx(tx.from, txHash);

    const { result: receipt } = await tx.rpcClient('bcn_txReceipt', [txHash], true);

    if (receipt && result.timestamp) {
        tx.outcome = { status: 'mined', txHash, timestamp: result.timestamp, receipt };
    }
};

// The Idena Web App doesn't tell when one is signed, but the node counts its nonce as taken then.
const checkSigned = async (tx: FollowedTx) => {
    const { built, onSigned } = tx.unsigned!;
    const { result: balance } = await tx.rpcClient('dna_getBalance', [built.from], true);

    if (balance?.mempoolNonce >= built.nonce && followed.includes(tx)) {
        tx.unsigned = undefined;
        onSigned?.();
    }
};

// Gives the outcomes that are known, in the order the transactions were sent.
const giveOutcomes = () => {
    let waiting = false;

    for (const tx of [...followed]) {
        if (tx.outcome && (!waiting || tx.heldPolls >= MAX_HELD_POLLS)) {
            followed.splice(followed.indexOf(tx), 1);
            tx.give(tx.outcome);
        } else {
            waiting = true;
        }
    }
};

const poll = async () => {
    if (polling) return;

    polling = true;

    while (followed.length) {
        await wait(POLL_MS);
        await Promise.allSettled([
            ...followed.filter((tx) => tx.txHash && !tx.outcome).slice(0, TXS_AT_ONCE).map(lookUp),
            ...followed.filter((tx) => tx.unsigned?.onSigned && !tx.txHash && !tx.outcome).slice(0, TXS_AT_ONCE).map(checkSigned),
        ]);

        followed.forEach((tx) => {
            if (tx.outcome) tx.heldPolls++;
        });
        giveOutcomes();
    }

    polling = false;
};

// Finds the hash of one opened in the Idena Web App, by then in a block: looked up at once.
const findSigned = async (tx: FollowedTx, { built }: SentTx, signal?: AbortSignal) => {
    const found = built && await findBuiltTx(tx.rpcClient, built, { deadline: Date.now() + WEB_APP_CONFIRM_TIMEOUT_MS, signal }).catch(() => undefined);

    if (signal?.aborted) return;

    if (found && 'txHash' in found) {
        tx.txHash = found.txHash;
        await lookUp(tx).catch(() => undefined);
    } else {
        tx.outcome = { status: found ? 'replaced' : 'notFound' };
    }

    if (!signal?.aborted) giveOutcomes();
};

// Gives what became of a contract call the node took, or that was opened in the Idena Web App (logged in with your
// address), which has 10 minutes to be signed and mined: onSigned runs once it's signed. Those sent first are given
// first. The signal stops following it.
export const followTx = (rpcClient: RpcClient, from: string, sent: SentTx, { signal, onSigned }: { signal?: AbortSignal, onSigned?: () => void } = {}) => new Promise<TxOutcome>((resolve) => {
    if (signal?.aborted) {
        resolve({ status: 'stopped' });
        return;
    }

    const stop = () => {
        followed.splice(followed.indexOf(tx), 1);
        resolve({ status: 'stopped' });
        giveOutcomes();
    };

    const tx: FollowedTx = {
        rpcClient,
        from,
        txHash: sent.txHash,
        unsigned: sent.built && { built: sent.built, onSigned },
        missingPolls: 0,
        heldPolls: 0,
        give: (outcome) => {
            signal?.removeEventListener('abort', stop);
            resolve(outcome);
        },
    };

    signal?.addEventListener('abort', stop, { once: true });
    followed.push(tx);

    if (!tx.txHash) {
        findSigned(tx, sent, signal);
    }

    poll();
});

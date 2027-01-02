import Decimal from 'decimal.js';
import type { RpcClient } from './asyncUtils';

// A long video's pieces are sent a few per block rather than all at once, because of three limits in idena-go:
// - a node keeps at most 64 pending transactions per address (32 executable, 32 queued) and refuses more;
// - a block holds 5,120,000 gas, and a 900 KB piece takes about 1,800,000: at most 2 pieces a block;
// - each block over half full raises the next block's fee per gas by up to 12.5% (FeeSensitivityCoef 0.25).
// So the next piece is sent once fewer than 2 of the poster's transactions are pending (2 pieces a block, +5% each), but
// only once none are while the fee is more than 5% above where storing started (1 piece a block, -4% each). The fee stays
// within about 10% of the cost preview, and below the max fee each transaction is sent with (twice the fee then), so
// none get stuck.
//
// Your own node counts its pending transactions. Several nodes answer as the public one, and some of them miss
// transactions sent seconds ago (seen on mainnet, 2026-12-27), so each piece's transaction is also looked up by its hash
// until it's in a block. That finds one the node dropped as well, and the ones after it: say, once the balance no longer
// held its max fee.

export const BLOCK_SECONDS = 20;
// On average, alternating between 2 and 1.
const PIECES_PER_BLOCK = 1.5;
const FEE_RISE_LIMIT = 1.05;
// How far above the start the fee gets while storing, at most (one block of 2 pieces over FEE_RISE_LIMIT).
export const MAX_FEE_RISE = 1.1;
export const POLL_MS = 3000;
// About a minute of the node not answering before storing stops (posting again goes on from there).
const MAX_FAILED_POLLS = 20;
// About a minute, or 3 blocks, of the node not knowing a transaction before it counts as dropped.
export const MAX_MISSING_POLLS = 20;

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// How long storing [pieces] takes, roughly.
export const estimateStoreSeconds = (pieces: number) => Math.ceil(pieces / PIECES_PER_BLOCK) * BLOCK_SECONDS;

// "1 min", "45 min", "1 h 5 min": whole minutes, at least 1.
export const formatStoreTime = (seconds: number) => {
    const minutes = Math.max(1, Math.ceil(seconds / 60));

    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
};

// Files being stored before a post or message is sent: a long video's pieces (kept on the poster's node, or by the
// network), or its media and text.
export type StoringProgress = { kind: 'video' | 'hostedVideo' | 'files', done: number, total: number };

// The composer's Post or Send button meanwhile.
export const getStoringText = ({ kind, done, total }: StoringProgress) =>
    kind === 'files' ? `Uploading ${done + 1}/${total}...` : kind === 'hostedVideo' ? `Saving video ${done}/${total}...` : `Storing video ${done}/${total} · ${formatStoreTime(estimateStoreSeconds(total - done))} left...`;

export const getFeePerGas = async (rpcClient: RpcClient) => {
    const { result } = await rpcClient('bcn_feePerGas', [], true);

    if (result === undefined || result === null) throw new Error('The node did not give the fee per gas.');

    return new Decimal(result);
};

// A piece whose transaction hasn't been seen in a block yet. index: the pieces' order of storing.
export type UnminedPiece = { index: number, txHash: string };

export const NODE_STOPPED = 'The node stopped answering';
export const DROPPED_TX = 'transaction was dropped before it was in a block';

// Whether a transaction the node gave is in a block: a pending one's block hash is all zeros.
export const isMined = (tx: { blockHash?: string } | null | undefined) => /[1-9a-f]/i.test(tx?.blockHash?.slice(2) ?? '');

// Leaves the pieces found in a block out of unmined, and gives the first one the node doesn't know. undefined when it
// doesn't answer.
const checkUnmined = async (rpcClient: RpcClient, unmined: UnminedPiece[]): Promise<{ missing?: UnminedPiece } | undefined> => {
    const pieces = [...unmined];
    const txs = (await Promise.all(pieces.map(({ txHash }) => rpcClient('bcn_transaction', [txHash], true)))).map(({ result }) => result);

    if (txs.includes(undefined)) return undefined;

    unmined.splice(0, unmined.length, ...pieces.filter((_, index) => !isMined(txs[index])));

    return { missing: pieces.find((_, index) => !txs[index]) };
};

// Polls until isReady, asked only while the node knows every piece in unmined, says so. Gives the index of a piece whose
// transaction was dropped instead, leaving it and those after it out of unmined: they have to be stored again. Throws
// when the node stops answering (isReady gives undefined).
const pollUntil = async (rpcClient: RpcClient, unmined: UnminedPiece[], wait: (ms: number) => Promise<void>, isReady: () => Promise<boolean | undefined>): Promise<number | undefined> => {
    for (let failedPolls = 0, missingPolls = 0; ;) {
        const checked = await checkUnmined(rpcClient, unmined);
        const missing = checked?.missing;
        const ready = checked && (missing ? false : await isReady());

        if (ready) return undefined;

        if (ready === undefined) {
            if (++failedPolls >= MAX_FAILED_POLLS) throw new Error(`${NODE_STOPPED}.`);
        } else {
            failedPolls = 0;
            missingPolls = missing ? missingPolls + 1 : 0;

            if (missing && missingPolls >= MAX_MISSING_POLLS) {
                unmined.splice(0, unmined.length, ...unmined.filter(({ index }) => index < missing.index));

                return missing.index;
            }
        }

        await wait(POLL_MS);
    }
};

// Resolves once the next piece may be sent (see above), or with the index of a piece that has to be stored again, its
// transaction dropped; throws when the node stops answering. unmined: the pieces sent so far.
export const waitForStoreRoom = (rpcClient: RpcClient, address: string, startFeePerGas: Decimal, { unmined = [], wait = defaultWait }: { unmined?: UnminedPiece[], wait?: (ms: number) => Promise<void> } = {}) =>
    pollUntil(rpcClient, unmined, wait, async () => {
        const [{ result: balance }, { result: feePerGas }] = await Promise.all([
            rpcClient('dna_getBalance', [address], true),
            rpcClient('bcn_feePerGas', [], true),
        ]);

        if (typeof balance?.nonce !== 'number' || typeof balance?.mempoolNonce !== 'number' || feePerGas === undefined || feePerGas === null) return undefined;

        const pending = Math.max(balance.mempoolNonce - balance.nonce, unmined.length);
        const allowedPending = new Decimal(feePerGas).gt(startFeePerGas.mul(FEE_RISE_LIMIT)) ? 1 : 2;

        return pending < allowedPending;
    });

// Resolves once every piece in unmined is in a block, or with the index of one that has to be stored again, its
// transaction dropped; throws when the node stops answering.
export const waitUntilMined = (rpcClient: RpcClient, unmined: UnminedPiece[], wait = defaultWait) =>
    pollUntil(rpcClient, unmined, wait, async () => !unmined.length);

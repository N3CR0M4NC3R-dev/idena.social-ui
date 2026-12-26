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

export const BLOCK_SECONDS = 20;
// On average, alternating between 2 and 1.
const PIECES_PER_BLOCK = 1.5;
const FEE_RISE_LIMIT = 1.05;
// How far above the start the fee gets while storing, at most (one block of 2 pieces over FEE_RISE_LIMIT).
export const MAX_FEE_RISE = 1.1;
const POLL_MS = 3000;
// About a minute of the node not answering before storing stops (posting again goes on from there).
const MAX_FAILED_POLLS = 20;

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

// Resolves once the next piece may be sent (see above); throws when the node stops answering.
export const waitForStoreRoom = async (rpcClient: RpcClient, address: string, startFeePerGas: Decimal, wait = defaultWait) => {
    for (let failedPolls = 0; ;) {
        const [{ result: balance }, { result: feePerGas }] = await Promise.all([
            rpcClient('dna_getBalance', [address], true),
            rpcClient('bcn_feePerGas', [], true),
        ]);

        if (typeof balance?.nonce === 'number' && typeof balance?.mempoolNonce === 'number' && feePerGas !== undefined && feePerGas !== null) {
            failedPolls = 0;

            const pending = balance.mempoolNonce - balance.nonce;
            const allowedPending = new Decimal(feePerGas).gt(startFeePerGas.mul(FEE_RISE_LIMIT)) ? 1 : 2;

            if (pending < allowedPending) return;
        } else if (++failedPolls >= MAX_FAILED_POLLS) {
            throw new Error('The node stopped answering.');
        }

        await wait(POLL_MS);
    }
};

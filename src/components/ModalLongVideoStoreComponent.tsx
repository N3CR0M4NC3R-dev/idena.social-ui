import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react';
import Decimal from 'decimal.js';
import type { LongVideoHosting } from '../App.exports';
import type { RpcClient } from '../logic/asyncUtils';
import { getNetworkStoreJob, getNetworkStorePieces, getStorePiece, quoteNetworkStore, runNetworkStore, stopNetworkStore, subscribeNetworkStoreJobs, type NetworkStoreQuote } from '../logic/longVideoNetworkStore';
import { getIpfsFetchPiece } from '../logic/longVideoPlayer';
import type { LoginMethod } from '../logic/session';
import type { TxSigner } from '../logic/signedTx';
import { estimateStoreSeconds, formatStoreTime } from '../logic/storePacing';

type ModalLongVideoStoreComponentProps = {
    video: LongVideoHosting,
    rpcClientRef: React.RefObject<RpcClient | undefined>,
    postersAddress: string,
    loginMethod: LoginMethod,
    sessionVerified: boolean,
    getTxSigner: () => TxSigner,
    openLogin: () => void,
    closeModal: () => void,
};

// Fees rounded up, the balance down: neither makes storing look more affordable than it is.
const formatFee = (value: Decimal) => value.toSignificantDigits(3, Decimal.ROUND_UP).toFixed();
const formatBalance = (value: Decimal) => value.toDecimalPlaces(4, Decimal.ROUND_DOWN).toFixed();

const countPieces = (count: number) => `${count} ${count === 1 ? 'piece' : 'pieces'}`;

// Anyone logged in with a key or their node can store a long video posted without network storage on the network (see
// longVideoNetworkStore.ts), after seeing what it costs. Who did isn't tracked, so it says someone may have already.
// Storing goes on with the modal closed, while the tab is open.
function ModalLongVideoStoreComponent(props: ModalLongVideoStoreComponentProps) {

    const {
        video,
        rpcClientRef,
        postersAddress,
        loginMethod,
        sessionVerified,
        getTxSigner,
        openLogin,
        closeModal,
    } = props;

    const { firstCid, firstSize, list } = video;
    const job = useSyncExternalStore(subscribeNetworkStoreJobs, () => getNetworkStoreJob(firstCid));
    const total = list.pieces.length + 1;
    const done = job?.done ?? 0;

    const canStore = sessionVerified && (loginMethod === 'key' || loginMethod === 'rpc');
    const needsQuote = canStore && job?.state !== 'storing' && job?.state !== 'stored';

    // What storing from piece startAt on costs; another startAt means it's being worked out again.
    const [estimate, setEstimate] = useState<{ startAt: number, quote?: NetworkStoreQuote, error?: string }>();

    const getQuote = useEffectEvent((startAt: number) =>
        quoteNetworkStore(rpcClientRef.current!, postersAddress, getNetworkStorePieces(firstCid, firstSize, list), startAt));

    useEffect(() => {
        if (!needsQuote) return;

        let current = true;

        getQuote(done).then(
            (quote) => current && setEstimate({ startAt: done, quote }),
            (error) => current && setEstimate({ startAt: done, error: (error as Error)?.message || 'the node did not answer.' }),
        );

        return () => {
            current = false;
        };
    }, [needsQuote, done]);

    // Every piece was sent, but the last ones weren't seen in a block: going on only looks for them again.
    const allSent = done === total;
    const estimating = estimate?.startAt !== done;
    const quote = estimating ? undefined : estimate?.quote;
    const insufficient = !!quote && quote.balance.lt(quote.most);

    const storeHandler = () => {
        const rpcClient = rpcClientRef.current!;
        const storePiece = getStorePiece(rpcClient, postersAddress, getTxSigner());

        if (!storePiece) return;

        runNetworkStore({ firstCid, pieces: getNetworkStorePieces(firstCid, firstSize, list), rpcClient, address: postersAddress, storePiece, fetchPiece: getIpfsFetchPiece(rpcClientRef) });
    };

    const costRow = (label: string, value: string, className = '') => <div className={`flex items-baseline justify-between gap-3 ${className}`}>
        <p className="min-w-0">{label}</p>
        <p className="flex-none whitespace-nowrap">{value}</p>
    </div>;

    const box = (content: ReactNode) => <div className="mt-3 rounded-2xl border border-line px-4 py-3 text-[15px]/5" role="status">{content}</div>;

    const getStatus = () => {
        if (job?.state === 'stored') {
            return box(<p>Stored on the network: nodes across it now keep a copy.</p>);
        }

        if (job?.state === 'storing') {
            return box(<>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                    <div className="h-full bg-accent" style={{ width: `${Math.round(done / total * 100)}%` }} />
                </div>
                <p className="mt-2">{`Storing: ${done}/${total} pieces · ${formatStoreTime(estimateStoreSeconds(total - done))} left`}</p>
                <p className="mt-1 text-[13px] text-ink-muted">You can close this window, but keep the tab open until every piece is stored.</p>
            </>);
        }

        if (loginMethod === 'none') {
            return box(<p>Log in with a private key or with your node to store it.</p>);
        }

        if (loginMethod === 'address') {
            return box(<p>{`Storing it takes a login with a private key or with your node: with an address, each of its ${countPieces(total)} would have to be signed in the Idena Web App.`}</p>);
        }

        if (!sessionVerified) {
            return box(<p className="text-ink-muted">Your login is still being checked…</p>);
        }

        return box(<>
            {job && <p className="mb-2">{`${done} of ${countPieces(total)} ${allSent ? 'sent' : 'stored'}. ${job.error ? `${job.error}.` : 'Stopped.'}`}</p>}
            {estimating && <p className="text-ink-muted">Working out the cost…</p>}
            {!estimating && estimate?.error && <p className="text-danger">{`The cost could not be worked out: ${estimate.error}`}</p>}
            {quote && !allSent && <>
                {costRow(`Storing ${job ? 'the other ' : ''}${countPieces(quote.pieces)}`, `about ${formatFee(quote.total)} iDNA`, 'font-bold')}
                {costRow('Time', `about ${formatStoreTime(quote.seconds)}`)}
                {costRow('Balance', `${formatBalance(quote.balance)} iDNA`, 'mt-2 border-t border-line pt-2 text-ink-muted')}
                {insufficient && <p className="mt-2 text-[13px] text-danger">{`Not enough iDNA. Each transaction is only taken while the balance holds its max fee, so storing needs up to ${formatFee(quote.most)} iDNA. Only the fees used are spent.`}</p>}
            </>}
        </>);
    };

    return (<>
        <div className="w-screen max-w-full sm:w-[600px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">Store it on the network</h2>
            </div>
            <div className="px-4 pb-4 text-[15px]/5">
                <p>This video was posted without network storage: it plays while the poster's node, or a node keeping a copy, is online.</p>
                <p className="mt-2">{`Storing it on the network pays for each of its ${countPieces(total)} with a transaction. Nodes across the network then keep a copy, so it also plays while the poster's node is offline.`}</p>
                <p className="mt-2 text-ink-muted">Anyone can store it, so someone may have already. Storing it again still adds copies.</p>
                {getStatus()}
                <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                    <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={closeModal}>Close</button>
                    {job?.state === 'storing' && <button type="button" className="btn-outline h-9 px-4 text-[15px]" disabled={job.stopRequested} onClick={() => stopNetworkStore(firstCid)}>{job.stopRequested ? 'Stopping…' : 'Stop'}</button>}
                    {loginMethod === 'none' && <button type="button" className="btn-primary h-9 px-4 text-[15px]" onClick={openLogin}>Log in</button>}
                    {needsQuote && <button type="button" className="btn-primary h-9 px-4 text-[15px]" disabled={!quote || insufficient} onClick={storeHandler}>{allSent ? 'Check again' : job ? 'Store the rest' : 'Store'}</button>}
                </div>
            </div>
        </div>
    </>);
}

export default ModalLongVideoStoreComponent;

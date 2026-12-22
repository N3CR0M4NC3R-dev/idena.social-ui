import { useSyncExternalStore } from 'react';
import type { LongVideoHosting } from '../App.exports';
import type { RpcClient } from '../logic/asyncUtils';
import { getKeepCopyJob, getLongVideoCids, isCopyKept, keepCopy, subscribeKeepCopyJobs } from '../logic/longVideoKeepCopy';

type ModalLongVideoKeepCopyComponentProps = {
    video: LongVideoHosting,
    rpcClientRef: React.RefObject<RpcClient | undefined>,
    postersAddress: string,
    closeModal: () => void,
};

const formatMegabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

// A viewer logged in with their own node can keep a copy on it of a long video posted without network storage (see
// longVideoKeepCopy.ts), after seeing what it means. It goes on with the modal closed.
function ModalLongVideoKeepCopyComponent(props: ModalLongVideoKeepCopyComponentProps) {

    const {
        video,
        rpcClientRef,
        postersAddress,
        closeModal,
    } = props;

    const { firstCid, list } = video;
    const job = useSyncExternalStore(subscribeKeepCopyJobs, () => getKeepCopyJob(firstCid));
    const cids = getLongVideoCids(firstCid, list);
    const kept = job?.state === 'kept' || (!job && isCopyKept(postersAddress, firstCid));

    const keepHandler = () => {
        keepCopy({ firstCid, cids, rpcClient: rpcClientRef.current!, address: postersAddress });
    };

    return (<>
        <div className="w-screen max-w-full sm:w-[600px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">Keep a copy on your node</h2>
            </div>
            <div className="px-4 pb-4 text-[15px]/5">
                <p>This video was posted without network storage: it plays while the poster's node, or a node keeping a copy, is online.</p>
                <p className="mt-2">{`Your node can keep a copy of its ${cids.length} pieces (about ${formatMegabytes(list.size)}), for free. This helps the video stay available on the network: it then also plays while your node is online, even if the poster's is offline.`}</p>
                <p className="mt-2 text-ink-muted">idena.social can't remove the copy later. If you kept one from another browser, you don't need to again.</p>
                {(kept || job) && <div className="mt-3 rounded-2xl border border-line px-4 py-3" role="status">
                    {kept && <p>A copy is kept on your node.</p>}
                    {job?.state === 'keeping' && <>
                        <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                            <div className="h-full bg-accent" style={{ width: `${Math.round(job.done / job.total * 100)}%` }} />
                        </div>
                        <p className="mt-2">{`Keeping a copy: ${job.done}/${job.total} pieces`}</p>
                    </>}
                    {job?.state === 'failed' && <p className="text-danger">{`${job.error}.`}</p>}
                </div>}
                <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                    <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={closeModal}>Close</button>
                    {!kept && <button type="button" className="btn-primary h-9 px-4 text-[15px]" disabled={job?.state === 'keeping'} onClick={keepHandler}>{job?.state === 'failed' ? 'Try again' : 'Keep a copy'}</button>}
                </div>
            </div>
        </div>
    </>);
}

export default ModalLongVideoKeepCopyComponent;

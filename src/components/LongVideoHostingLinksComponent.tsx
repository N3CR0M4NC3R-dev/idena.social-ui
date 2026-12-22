import { useSyncExternalStore } from 'react';
import { useAppContext } from '../AppContext';
import type { LongVideoHosting } from '../App.exports';
import { getKeepCopyJob, isCopyKept, subscribeKeepCopyJobs } from '../logic/longVideoKeepCopy';
import { getNetworkStoreJob, subscribeNetworkStoreJobs } from '../logic/longVideoNetworkStore';

type LongVideoHostingLinksComponentProps = {
    video: LongVideoHosting,
    canKeepCopy?: boolean,
};

// Under a long video posted without network storage: links to the modals where it can be stored on the network
// (ModalLongVideoStoreComponent) and, for a viewer logged in with their own node, kept on that node
// (ModalLongVideoKeepCopyComponent). Both go on with their modal closed, so the links say how far they are.
function LongVideoHostingLinksComponent(props: LongVideoHostingLinksComponentProps) {

    const {
        video,
        canKeepCopy,
    } = props;

    const { postersAddress, handleOpenLongVideoHostingModal } = useAppContext();
    const storeJob = useSyncExternalStore(subscribeNetworkStoreJobs, () => getNetworkStoreJob(video.firstCid));
    const keepJob = useSyncExternalStore(subscribeKeepCopyJobs, () => getKeepCopyJob(video.firstCid));

    const getStoreText = () => {
        if (!storeJob) return 'Store it on the network';
        if (storeJob.state === 'stored') return 'Stored on the network';
        if (storeJob.state === 'storing') return `Storing on the network: ${storeJob.done}/${storeJob.total}`;
        return `Store the rest on the network (${storeJob.done}/${storeJob.total} stored)`;
    };

    const getKeepText = () => {
        if (keepJob?.state === 'kept' || (!keepJob && isCopyKept(postersAddress, video.firstCid))) return 'Copy kept on your node';
        if (!keepJob) return 'Keep a copy on your node';
        if (keepJob.state === 'keeping') return `Keeping a copy: ${keepJob.done}/${keepJob.total}`;
        return `Keeping a copy stopped at ${keepJob.done}/${keepJob.total}`;
    };

    const link = (text: string, kind: 'longVideoStore' | 'longVideoKeepCopy') =>
        <button type="button" className="cursor-pointer text-link hover:underline" onClick={(e) => handleOpenLongVideoHostingModal(e, kind, video)}>{text}</button>;

    return (
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" onClick={(e) => e.stopPropagation()}>
            {link(getStoreText(), 'longVideoStore')}
            {canKeepCopy && link(getKeepText(), 'longVideoKeepCopy')}
        </div>
    );
}

export default LongVideoHostingLinksComponent;

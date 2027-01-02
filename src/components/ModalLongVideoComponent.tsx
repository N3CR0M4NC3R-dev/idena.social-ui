import { useEffect, useRef, useState } from 'react';
import Decimal from 'decimal.js';
import type { PostMediaAttachment } from '../App.exports';
import type { RpcClient } from '../logic/asyncUtils';
import { LONG_VIDEO_PIECE_BYTES } from '../logic/longVideo';
import { DEFAULT_LONG_VIDEO_QUALITY, estimateLongVideoBytes, estimateLongVideoPieces, getQualitiesFor, isTooLongAt, prepareLongVideo, readVideoDetails, type LongVideoQualityId, type VideoDetails } from '../logic/longVideoPrepare';
import { estimateStoreFee } from '../logic/storeFile';
import { estimateStoreSeconds, formatStoreTime } from '../logic/storePacing';

type ModalLongVideoComponentProps = {
    attachmentId: string,
    file: File,
    rpcClient: RpcClient,
    postersAddress: string,
    // Logged in with your own node.
    canKeepOnNode: boolean,
    onPrepared: (attachmentId: string, attachment: PostMediaAttachment) => void,
    closeModal: () => void,
};

const radioClassName = 'col-start-1 row-start-1 cursor-pointer appearance-none rounded-full border-2 border-line-strong bg-transparent checked:bg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:border-line forced-colors:appearance-auto';

function RadioCheckMark() {
    return (
        <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 size-3.5 self-center justify-self-center stroke-btn-ink opacity-0 group-has-checked:opacity-100">
            <path d="M3 8L6 11L11 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

const formatDuration = (seconds: number) => {
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const rest = String(total % 60).padStart(2, '0');

    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
};

const formatMegabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

const formatIdna = (value: Decimal) => Number(value.toSignificantDigits(2, Decimal.ROUND_UP)).toLocaleString('en-US');

// Where a long video's pieces are kept: stored with storeToIpfs (paid; nodes across the network keep copies), or only
// added to the poster's node's IPFS (free; the video plays while that node, or one keeping a copy, is online).
const HOSTING_OPTIONS = [
    { id: 'network', hostedByPoster: false, label: 'Stored by the network', detail: 'Nodes across the network keep a copy. Each piece is stored with a paid transaction.' },
    { id: 'poster', hostedByPoster: true, label: 'Kept on your node only', detail: 'Free, but the video plays only while your node, or a node keeping a copy, is online.' },
];

// Picking a video of more than 900 KB: it's posted in pieces (longVideo.ts), encoded again at a chosen quality first.
// Where they're kept is only asked logged in with your own node: with a private key, there's no node to keep them on.
// Closing the modal stops the conversion.
function ModalLongVideoComponent(props: ModalLongVideoComponentProps) {

    const {
        attachmentId,
        file,
        rpcClient,
        postersAddress,
        canKeepOnNode,
        onPrepared,
        closeModal,
    } = props;

    const [details, setDetails] = useState<VideoDetails | { error: string }>();
    const [qualityId, setQualityId] = useState<LongVideoQualityId>(DEFAULT_LONG_VIDEO_QUALITY);
    const [hostedByPoster, setHostedByPoster] = useState(false);
    const [feePerPiece, setFeePerPiece] = useState<Decimal>();
    const [progress, setProgress] = useState<number>();
    const [error, setError] = useState('');
    const abortRef = useRef<AbortController>(undefined);

    useEffect(() => {
        let current = true;

        readVideoDetails(file).then((read) => {
            if (!current) return;

            setDetails(read);

            if (!('error' in read)) {
                const qualities = getQualitiesFor(read).filter((quality) => !isTooLongAt(estimateLongVideoBytes(read, quality)));
                const preferred = qualities.find((quality) => quality.id === DEFAULT_LONG_VIDEO_QUALITY) ?? qualities.filter((quality) => quality.shortSide).pop() ?? qualities[0];
                if (preferred) setQualityId(preferred.id);
            }
        });

        estimateStoreFee(rpcClient, postersAddress, LONG_VIDEO_PIECE_BYTES).then((fee) => current && setFeePerPiece(fee), () => {});

        return () => {
            current = false;
            abortRef.current?.abort();
        };
    }, [file, rpcClient, postersAddress]);

    const readDetails = details && !('error' in details) ? details : undefined;
    const qualities = readDetails ? getQualitiesFor(readDetails) : [];
    const preparing = progress !== undefined;
    const selected = readDetails && qualities.find((quality) => quality.id === qualityId);
    const selectedBytes = selected && estimateLongVideoBytes(readDetails, selected);
    const canPrepare = !!selectedBytes && !isTooLongAt(selectedBytes);

    const prepareHandler = async () => {
        const quality = selected;

        if (!readDetails || !quality || !canPrepare) return;

        const abort = new AbortController();
        abortRef.current = abort;
        setError('');
        setProgress(0);

        const prepared = await prepareLongVideo(file, readDetails, quality, setProgress, abort.signal);

        if (abort.signal.aborted) return;

        setProgress(undefined);

        if ('error' in prepared) {
            setError(prepared.error);
            return;
        }

        // Small enough at this quality to be one file: posted as any other video.
        onPrepared(attachmentId, prepared.cut.rest.length ? { file: prepared.file, longVideo: { ...prepared, hostedByPoster } } : { file: prepared.file });
        closeModal();
    };

    const cancelHandler = () => {
        if (preparing) {
            abortRef.current?.abort();
            setProgress(undefined);
            return;
        }

        closeModal();
    };

    return (<>
        <div className="w-screen max-w-full sm:w-[600px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">Long video</h2>
            </div>
            <div className="px-4 pb-4 text-[15px]/5">
                <p className="truncate font-bold">{file.name || 'Video'}</p>
                {!details && <p className="mt-1 text-ink-muted">Reading the video…</p>}
                {details && 'error' in details && <p className="mt-1 text-danger">{details.error}</p>}
                {readDetails && <>
                    <p className="mt-1 text-ink-muted">{`${formatDuration(readDetails.duration)} · ${readDetails.width}×${readDetails.height} · ${formatMegabytes(readDetails.fileSize)}`}</p>
                    <p className="mt-3 text-[13px] text-ink-muted">{`Videos over 900 KB are posted on IPFS in pieces of up to 900 KB. ${canKeepOnNode ? '' : 'Each piece is stored with a paid transaction, and nodes across the network keep a copy. '}idena.social plays the whole video; other apps show its first seconds.`}</p>
                    {canKeepOnNode && <fieldset className="mt-3 rounded-2xl border border-line px-4 py-2" disabled={preparing}>
                        <legend className="sr-only">Where it's kept</legend>
                        {HOSTING_OPTIONS.map((option) => (
                            <div key={option.id} className="flex items-start gap-3 py-2">
                                <div className="group mt-0.5 grid size-5 flex-none grid-cols-1">
                                    <input id={`long-video-hosting-${option.id}`} type="radio" name="longVideoHosting" value={option.id} checked={hostedByPoster === option.hostedByPoster} onChange={() => setHostedByPoster(option.hostedByPoster)} className={radioClassName} />
                                    <RadioCheckMark />
                                </div>
                                <label htmlFor={`long-video-hosting-${option.id}`} className="min-w-0 flex-1 cursor-pointer">
                                    {option.label}
                                    <span className="block text-[13px] text-ink-muted">{option.detail}</span>
                                </label>
                            </div>
                        ))}
                    </fieldset>}
                    <fieldset className="mt-3 rounded-2xl border border-line px-4 py-2" disabled={preparing}>
                        <legend className="sr-only">Quality</legend>
                        {qualities.map((quality) => {
                            const bytes = estimateLongVideoBytes(readDetails, quality);
                            const tooLong = isTooLongAt(bytes);
                            // Storing is charged by size, so a piece smaller than 900 KB costs less.
                            const cost = feePerPiece && feePerPiece.mul(bytes).div(LONG_VIDEO_PIECE_BYTES);

                            return (
                                <div key={quality.id} className={`flex items-start gap-3 py-2 ${tooLong ? 'opacity-50' : ''}`}>
                                    <div className="group grid size-5 flex-none grid-cols-1">
                                        <input id={`long-video-quality-${quality.id}`} type="radio" name="longVideoQuality" value={quality.id} checked={qualityId === quality.id} disabled={tooLong} onChange={() => setQualityId(quality.id)} className={radioClassName} />
                                        <RadioCheckMark />
                                    </div>
                                    <label htmlFor={`long-video-quality-${quality.id}`} className={`min-w-0 flex-1 ${tooLong ? '' : 'cursor-pointer'}`}>
                                        {quality.label}
                                        {hostedByPoster && !tooLong && quality.id === 'original' && <span className="block text-[13px] text-ink-muted">Free, but users are less likely to keep a copy if it's too large.</span>}
                                    </label>
                                    <p className="flex-none whitespace-nowrap text-ink-muted">
                                        {tooLong ? 'too long at this quality' : `about ${formatMegabytes(bytes)}${hostedByPoster ? ' · free' : cost ? ` · about ${formatIdna(cost)} iDNA` : ''}`}
                                    </p>
                                </div>
                            );
                        })}
                    </fieldset>
                    <p className="mt-3 text-[13px] text-ink-muted">
                        {hostedByPoster
                            ? 'The video is converted in your browser, which can take a while. When you post, its pieces are saved on your node: keep it running for the video to keep playing.'
                            : `The video is converted in your browser, which can take a while. When you post, its pieces are stored a few per block, so that fees don't rise${selectedBytes ? `: about ${formatStoreTime(estimateStoreSeconds(estimateLongVideoPieces(selectedBytes)))}` : ''}. Keep this page open until your post is confirmed.`}
                    </p>
                </>}
                {preparing && <div className="mt-3" role="status">
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                        <div className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
                    </div>
                    <p className="mt-2 text-[13px] text-ink-muted">{`Converting… ${Math.floor(progress * 100)}%`}</p>
                </div>}
                {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
                <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                    <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={cancelHandler}>Cancel</button>
                    {readDetails && <button type="button" className="btn-primary h-9 px-4 text-[15px]" disabled={preparing || !canPrepare} onClick={prepareHandler}>Prepare video</button>}
                </div>
            </div>
        </div>
    </>);
}

export default ModalLongVideoComponent;

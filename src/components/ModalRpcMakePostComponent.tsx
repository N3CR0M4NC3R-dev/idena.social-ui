import { useEffect, useEffectEvent, useState } from 'react';
import Decimal from 'decimal.js';
import RpcPostMessageUIComponent from './RpcPostMessageUIComponent';
import OwnBanNoticeComponent from './OwnBanNoticeComponent';
import type { PostCost } from '../logic/postCost';

type ModalRpcMakePostComponentProps = {
    modalRpcMakePostRef: React.RefObject<{ location: string; replyToPostId?: string; channelId?: string; }>,
    // The post holds a long video: where its pieces go was chosen in ModalLongVideoComponent, and it's the only media.
    longVideo: boolean,
    estimatePostCostHandler: (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => Promise<PostCost>,
    submitPostHandler: (location: string, replyToPostId?: string | undefined, channelId?: string | undefined, storeTextIpfs?: boolean | undefined, storeMediaIpfs?: boolean | undefined) => Promise<void>,
    postersAddress: string,
    closeModal: () => void,
};

// Fees rounded up, the balance down: neither makes the post look more affordable than it is.
const formatFee = (value: Decimal) => value.toSignificantDigits(3, Decimal.ROUND_UP).toFixed();
const formatBalance = (value: Decimal) => value.toDecimalPlaces(4, Decimal.ROUND_DOWN).toFixed();

function ModalRpcMakePostComponent(props: ModalRpcMakePostComponentProps) {

    const {
        modalRpcMakePostRef,
        longVideo,
        estimatePostCostHandler,
        submitPostHandler,
        postersAddress,
        closeModal,
    } = props;

    const [storeTextIpfs, setStoreTextIpfs] = useState<boolean>(true);
    const [storeMediaIpfs, setStoreMediaIpfs] = useState<boolean>(true);

    // The estimate of the choices in key; another key means it's being estimated again.
    const [estimate, setEstimate] = useState<{ key: string, cost?: PostCost, error?: string }>();
    const estimateKey = `${storeTextIpfs}-${storeMediaIpfs}`;

    const estimateCost = useEffectEvent((storeText: boolean, storeMedia: boolean) => {
        const { location, replyToPostId, channelId } = modalRpcMakePostRef.current;
        return estimatePostCostHandler(location, replyToPostId, channelId, storeText, storeMedia);
    });

    useEffect(() => {
        let current = true;
        const key = `${storeTextIpfs}-${storeMediaIpfs}`;

        estimateCost(storeTextIpfs, storeMediaIpfs).then(
            (cost) => current && setEstimate({ key, cost }),
            (error) => current && setEstimate({ key, error: error instanceof Error ? error.message : String(error) }),
        );

        return () => {
            current = false;
        };
    }, [storeTextIpfs, storeMediaIpfs]);

    const estimating = estimate?.key !== estimateKey;
    const cost = estimating ? undefined : estimate?.cost;
    const error = estimating ? undefined : estimate?.error;
    const insufficient = !!cost && cost.balance.lt(cost.most);
    const storeTotal = cost?.storeFees.reduce((sum, fee) => sum.add(fee), new Decimal(0));

    const localSubmitPostHandler = () => {
        const { location, replyToPostId, channelId } = modalRpcMakePostRef.current;
        submitPostHandler(location, replyToPostId, channelId, storeTextIpfs, storeMediaIpfs);
        closeModal();
    };

    const costRow = (label: string, value: string, className = '') => <div className={`flex items-baseline justify-between gap-3 ${className}`}>
        <p className="min-w-0">{label}</p>
        <p className="flex-none whitespace-nowrap">{value}</p>
    </div>;

    return (<>
        <div className="w-screen max-w-full sm:w-[600px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">Make Post</h2>
            </div>
            <div className="px-4 pb-4">
                <OwnBanNoticeComponent postersAddress={postersAddress} className="mb-3" />
                <RpcPostMessageUIComponent
                    storeTextIpfs={storeTextIpfs}
                    setStoreTextIpfs={setStoreTextIpfs}
                    storeMediaIpfs={storeMediaIpfs}
                    setStoreMediaIpfs={setStoreMediaIpfs}
                    hideStoreMedia={longVideo}
                    localSubmitHandler={localSubmitPostHandler}
                    submitText={'Post'}
                    submitDisabled={estimating || !!error || insufficient}
                >
                    <div className="mt-2 rounded-2xl border border-line px-4 py-3 text-[15px]/5" role="status">
                        {estimating && <p className="text-ink-muted">Estimating the fees…</p>}
                        {error && <p className="text-danger">{`Can't post: ${error}`}</p>}
                        {cost && <>
                            <p className="mb-2 text-[13px] text-ink-muted">Estimated before anything is sent</p>
                            {cost.storeFees.length > 0 && costRow(`Storing ${cost.storeFees.length} ${cost.storeFees.length === 1 ? 'file' : 'files'} on IPFS`, `${formatFee(storeTotal!)} iDNA`)}
                            {costRow('Post fee', `${formatFee(cost.postFee)} iDNA`)}
                            {!cost.amount.isZero() && costRow('Sent with the post', `${formatFee(cost.amount)} iDNA`)}
                            {costRow('Total', `${formatFee(cost.total)} iDNA`, 'font-bold')}
                            {costRow('Balance', `${formatBalance(cost.balance)} iDNA`, 'mt-2 border-t border-line pt-2 text-ink-muted')}
                            {insufficient && <p className="mt-2 text-[13px] text-danger">{`Not enough iDNA. Each transaction is only taken while the balance holds its max fee, so this post needs up to ${formatFee(cost.most)} iDNA. Only the fees used are spent.`}</p>}
                        </>}
                    </div>
                </RpcPostMessageUIComponent>
            </div>
        </div>
    </>);
}

export default ModalRpcMakePostComponent;

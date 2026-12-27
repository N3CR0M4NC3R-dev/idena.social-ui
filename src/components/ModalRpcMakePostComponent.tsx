import { useState } from 'react';
import RpcPostMessageUIComponent from './RpcPostMessageUIComponent';
import OwnBanNoticeComponent from './OwnBanNoticeComponent';
import SendCostComponent from './SendCostComponent';
import type { PostCost } from '../logic/postCost';
import { useSendCost } from '../logic/useSendCost';

type ModalRpcMakePostComponentProps = {
    modalRpcMakePostRef: React.RefObject<{ location: string; replyToPostId?: string; channelId?: string; onSend?: (sent: Promise<boolean>) => void; }>,
    // Otherwise, everything goes in the transaction.
    canStoreOnIpfs: boolean,
    // Text in the transaction can always be read. On IPFS, only your own node is sure to keep it (it pins it), so it's
    // left in the transaction unless you choose otherwise when logged in with a private key.
    storeTextByDefault: boolean,
    // Whether the post has any text.
    hasTextToStore: boolean,
    // Whether the post holds media that can go either way. Media picked by IPFS url is already stored, and where a long
    // video's pieces go was chosen in ModalLongVideoComponent.
    hasMediaToStore: boolean,
    estimatePostCostHandler: (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => Promise<PostCost>,
    submitPostHandler: (location: string, replyToPostId?: string | undefined, channelId?: string | undefined, storeTextIpfs?: boolean | undefined, storeMediaIpfs?: boolean | undefined) => Promise<boolean>,
    postersAddress: string,
    closeModal: () => void,
};

function ModalRpcMakePostComponent(props: ModalRpcMakePostComponentProps) {

    const {
        modalRpcMakePostRef,
        canStoreOnIpfs,
        storeTextByDefault,
        hasTextToStore,
        hasMediaToStore,
        estimatePostCostHandler,
        submitPostHandler,
        postersAddress,
        closeModal,
    } = props;

    const [storeTextIpfs, setStoreTextIpfs] = useState<boolean>(canStoreOnIpfs && storeTextByDefault);
    const [storeMediaIpfs, setStoreMediaIpfs] = useState<boolean>(canStoreOnIpfs);

    const sendCost = useSendCost(`${storeTextIpfs}-${storeMediaIpfs}`, () => {
        const { location, replyToPostId, channelId } = modalRpcMakePostRef.current;
        return estimatePostCostHandler(location, replyToPostId, channelId, storeTextIpfs, storeMediaIpfs);
    });

    const localSubmitPostHandler = () => {
        const { location, replyToPostId, channelId, onSend } = modalRpcMakePostRef.current;
        const sent = submitPostHandler(location, replyToPostId, channelId, storeTextIpfs, storeMediaIpfs);
        onSend?.(sent);
        closeModal();
    };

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
                    hideStoreText={!canStoreOnIpfs || !hasTextToStore}
                    hideStoreMedia={!canStoreOnIpfs || !hasMediaToStore}
                    localSubmitHandler={localSubmitPostHandler}
                    submitText={'Post'}
                    submitDisabled={!sendCost.cost || sendCost.insufficient}
                >
                    <SendCostComponent what="post" sendCost={sendCost} postersAddress={postersAddress} />
                </RpcPostMessageUIComponent>
            </div>
        </div>
    </>);
}

export default ModalRpcMakePostComponent;

import { useState } from 'react';
import RpcPostMessageUIComponent from './RpcPostMessageUIComponent';
import SendCostComponent from './SendCostComponent';
import type { MessageKind } from '../logic/messageFormat';
import type { PostCost } from '../logic/postCost';
import { useSendCost } from '../logic/useSendCost';

type ModalRpcSendMessageComponentProps = {
    modalRpcSendMessageRef: React.RefObject<{ location: string; recipients: string[]; kind: MessageKind; replyToMessageId?: string; onSend?: (sent: Promise<boolean>) => void; }>,
    // Otherwise, everything goes in the transaction.
    canStoreOnIpfs: boolean,
    // Text in the transaction can always be read. On IPFS, only your own node is sure to keep it (it pins it), so it's
    // left in the transaction unless you choose otherwise when logged in with a private key.
    storeTextByDefault: boolean,
    // Whether the message has any text.
    hasTextToStore: boolean,
    // Whether the message holds media that can go either way: media picked by IPFS url is already stored.
    hasMediaToStore: boolean,
    estimateMessageCostHandler: (location: string, recipients: string[], kind: MessageKind, replyToMessageId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => Promise<PostCost>,
    submitMessageHandler: (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => Promise<boolean>,
    postersAddress: string,
    closeModal: () => void,
};

function ModalRpcSendMessageComponent(props: ModalRpcSendMessageComponentProps) {

    const {
        modalRpcSendMessageRef,
        canStoreOnIpfs,
        storeTextByDefault,
        hasTextToStore,
        hasMediaToStore,
        estimateMessageCostHandler,
        submitMessageHandler,
        postersAddress,
        closeModal,
    } = props;

    const [storeTextIpfs, setStoreTextIpfs] = useState<boolean>(canStoreOnIpfs && storeTextByDefault);
    const [storeMediaIpfs, setStoreMediaIpfs] = useState<boolean>(canStoreOnIpfs);

    const sendCost = useSendCost(`${storeTextIpfs}-${storeMediaIpfs}`, () => {
        const { location, recipients, kind, replyToMessageId } = modalRpcSendMessageRef.current;
        return estimateMessageCostHandler(location, recipients, kind, replyToMessageId, storeTextIpfs, storeMediaIpfs);
    });

    const localSubmitMessageHandler = () => {
        const { location, recipients, kind, replyToMessageId, onSend } = modalRpcSendMessageRef.current;
        const sent = submitMessageHandler(location, recipients, kind, replyToMessageId, storeTextIpfs, storeMediaIpfs);
        onSend?.(sent);
        closeModal();
    };

    return (<>
        <div className="w-screen max-w-full sm:w-[600px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">Send Message</h2>
            </div>
            <div className="px-4 pb-4">
                <RpcPostMessageUIComponent
                    storeTextIpfs={storeTextIpfs}
                    setStoreTextIpfs={setStoreTextIpfs}
                    storeMediaIpfs={storeMediaIpfs}
                    setStoreMediaIpfs={setStoreMediaIpfs}
                    hideStoreText={!canStoreOnIpfs || !hasTextToStore}
                    hideStoreMedia={!canStoreOnIpfs || !hasMediaToStore}
                    localSubmitHandler={localSubmitMessageHandler}
                    submitText={'Send'}
                    submitDisabled={!sendCost.cost || sendCost.insufficient}
                >
                    <SendCostComponent what="message" sendCost={sendCost} postersAddress={postersAddress} />
                </RpcPostMessageUIComponent>
            </div>
        </div>
    </>);
}

export default ModalRpcSendMessageComponent;

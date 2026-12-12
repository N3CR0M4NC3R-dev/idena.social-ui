import { useState } from 'react';
import RpcPostMessageUIComponent from './RpcPostMessageUIComponent';
import type { MessageKind } from '../logic/messageFormat';

type ModalRpcSendMessageComponentProps = {
    modalRpcSendMessageRef: React.RefObject<{ location: string; recipients: string[]; kind: MessageKind; replyToMessageId?: string; }>,
    submitMessageHandler: (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => Promise<void>,
    closeModal: () => void,
};

function ModalRpcSendMessageComponent(props: ModalRpcSendMessageComponentProps) {

    const {
        modalRpcSendMessageRef,
        submitMessageHandler,
        closeModal,
    } = props;

    const [storeTextIpfs, setStoreTextIpfs] = useState<boolean>(true);
    const [storeMediaIpfs, setStoreMediaIpfs] = useState<boolean>(true);

    const localSubmitMessageHandler = () => {
        const { location, recipients, kind, replyToMessageId } = modalRpcSendMessageRef.current;
        submitMessageHandler(location, recipients, kind, replyToMessageId, storeTextIpfs, storeMediaIpfs);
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
                    localSubmitHandler={localSubmitMessageHandler}
                    submitText={'Send'}
                />
            </div>
        </div>
    </>);
}

export default ModalRpcSendMessageComponent;

import SendCostComponent from './SendCostComponent';
import type { PostCost } from '../logic/postCost';
import { useSendCost } from '../logic/useSendCost';

export type SendToConfirm = { what: 'like' | 'unlike' | 'tip', estimateCost: () => Promise<PostCost>, submit: () => Promise<void> };

type ModalSendCostComponentProps = {
    send: SendToConfirm,
    postersAddress: string,
    closeModal: () => void,
};

const headings = { like: 'Like', unlike: 'Unlike', tip: 'Send Tip' };

// What a like, unlike or tip costs, before it's sent. Posts and messages have windows of their own.
function ModalSendCostComponent({ send, postersAddress, closeModal }: ModalSendCostComponentProps) {
    const { what } = send;
    const sendCost = useSendCost(what, send.estimateCost);

    const handleSubmit = () => {
        send.submit();
        closeModal();
    };

    return (
        <div className="w-screen max-w-full sm:w-[400px]">
            <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 pl-14 pr-4 backdrop-blur-md">
                <h2 className="text-xl/6 font-extrabold">{headings[what]}</h2>
            </div>
            <div className="px-4 pb-4">
                <SendCostComponent what={what} sendCost={sendCost} postersAddress={postersAddress} />
                <div className="mt-3 flex justify-end">
                    <button type="button" className="btn-primary h-9 px-4 text-[15px]" disabled={!sendCost.cost || sendCost.insufficient} onClick={handleSubmit}>{headings[what]}</button>
                </div>
            </div>
        </div>
    );
}

export default ModalSendCostComponent;

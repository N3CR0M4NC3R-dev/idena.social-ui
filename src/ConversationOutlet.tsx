import { useNavigate, useParams } from "react-router";
import { useAppContext } from "./AppContext";
import ConversationComponent from "./components/ConversationComponent";
import PageHeaderComponent from "./components/PageHeaderComponent";
import LdsSpinnerComponent from "./components/LdsSpinnerComponent";
import LoginPromptComponent from "./components/LoginPromptComponent";
import { messagesNeedKeyNotice } from "./App.exports";

function ConversationOutlet() {
    const { conversationKey } = useParams();
    const navigate = useNavigate();

    const {
        conversationsRef,
        sessionVerified,
        canUseMessages,
        messagingDisabled,
        noMorePastBlocks,
    } = useAppContext();

    const handleGoBack = () => {
        navigate(-1);
    };

    // Anyone can read a public conversation by its link; a private one needs your key (canUseMessages).
    const candidate = conversationsRef.current[conversationKey!];
    const conversation = candidate && (candidate.kind === 'public' || canUseMessages) ? candidate : undefined;

    const notLoaded = noMorePastBlocks
        ? <p className="px-8 py-6 text-center text-[15px] text-ink-muted">No messages found for this conversation yet.</p>
        : <>
            <LdsSpinnerComponent />
            <p className="px-8 pb-6 text-center text-[15px] text-ink-muted">This conversation hasn't loaded yet. It will appear here once its messages have been scanned. Use “Scan more past blocks” below to search further back.</p>
        </>;

    const conversationUnavailable = !sessionVerified
        ? <>{notLoaded}<LoginPromptComponent action="read your private messages" className="px-4" /></>
        : !canUseMessages
            ? <>{notLoaded}<p className="px-8 py-6 text-center text-[15px] text-ink-muted">{messagesNeedKeyNotice}</p></>
            : messagingDisabled
                ? <p className="px-8 py-6 text-center text-[15px] text-danger">Messaging is unavailable while the node isn't answering. Please try again later.</p>
                : notLoaded;

    return (<>
        <PageHeaderComponent title="Conversation" onBack={handleGoBack} />
        {conversation ? <ConversationComponent
            conversationKey={conversationKey!}
            isConversationOutlet={true}
        /> : conversationUnavailable}
    </>);
}

export default ConversationOutlet;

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

    // Logged in with your address, there's no key to read or send messages with.
    const conversation = canUseMessages ? conversationsRef.current[conversationKey!] : undefined;

    const conversationUnavailable = !sessionVerified
        ? <LoginPromptComponent action="read your messages" className="px-4" />
        : !canUseMessages
            ? <p className="px-8 py-6 text-center text-[15px] text-ink-muted">{messagesNeedKeyNotice}</p>
            : messagingDisabled
                ? <p className="px-8 py-6 text-center text-[15px] text-danger">Messaging is unavailable while the node isn't answering. Please try again later.</p>
                : noMorePastBlocks
                    ? <p className="px-8 py-6 text-center text-[15px] text-ink-muted">No messages found for this conversation yet.</p>
                    : <>
                        <LdsSpinnerComponent />
                        <p className="px-8 pb-6 text-center text-[15px] text-ink-muted">This conversation hasn't loaded yet. It will appear here once its messages have been scanned. Use “Scan more past blocks” below to search further back.</p>
                    </>;

    return (<>
        <PageHeaderComponent title="Conversation" onBack={handleGoBack} />
        {conversation ? <ConversationComponent
            conversationKey={conversationKey!}
            isConversationOutlet={true}
        /> : conversationUnavailable}
    </>);
}

export default ConversationOutlet;

import { useReducer, useState } from "react";
import { useLocation } from "react-router";
import { useAppContext } from "./AppContext";
import { getPosterPromise } from "./logic/asyncUtils";
import { isValidAddress } from "./logic/utils";
import { initDomSettings, messagesNeedKeyNotice, zeroAddress, type MouseEventLocal } from "./App.exports";
import ConversationComponent from "./components/ConversationComponent";
import MediaComponent from "./components/MediaComponent";
import PageHeaderComponent from "./components/PageHeaderComponent";
import ComposerToolbarComponent from "./components/ComposerToolbarComponent";
import LoginPromptComponent from './components/LoginPromptComponent';
import TagTextareaComponent from './components/TagTextareaComponent';
import { CloseIcon, UserPlusIcon } from "./components/icons";
import { getMediaKind } from "./logic/media";
import { getStoringText } from "./logic/storePacing";
import { useInfiniteScroll } from "./logic/useInfiniteScroll";
import { getConversationKey, MAX_PRIVATE_MESSAGE_PARTICIPANTS, MAX_PUBLIC_MESSAGE_PARTICIPANTS, type MessageKind } from "./logic/messageFormat";

const messageKinds: { kind: MessageKind, label: string, description: string }[] = [
    { kind: 'private', label: 'Private', description: 'Only you and your recipients can read it. Who it\'s between stays hidden. Choose it when who you talk to is nobody else\'s business. Costs the most: roughly 2½ times a public message.' },
    { kind: 'clear', label: 'Private, recipients shown', description: 'Only you and your recipients can read it. Anyone can see who it\'s between. Choose it when you want it on record that you contacted them, while keeping what you said private. Costs roughly twice a public message.' },
    { kind: 'public', label: 'Public', description: 'Anyone can read it, and see who it names. Each message shows as its sender\'s only. Choose it for a conversation you\'re happy for anyone to follow, such as an open question or announcement. Costs the least.' },
];

function Messages() {

    const {
        submitMessageHandler,
        postersAddress,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,
        sessionVerified,
        canUseMessages,
        postersRef,
        rpcClientRef,
        latestConversationActivity,
        submittingMessage,
        storingFiles,
        inputPostDisabled,
        submitting,
        postMediaAttachmentsRef,
        handleOpenAddMediaModal,
        handleSubmitPubkeyModal,
        lookUpPubkey,
        showsCost,
        handleOpenRpcSendMessageModal,
        messagingDisabled,
        findPostsWithRef,
        indexerApiUrlRef,
        messageReadStatusRef,
        unreadMessagesThisVisitRef,
        markAllMessagesRead,
    } = useAppContext();

    const [addNewRecipient, setAddNewRecipient] = useState<string>('');
    const [loadingNewRecipient, setLoadingNewRecipient] = useState<boolean>(false);
    const [addressInvalid, setAddressInvalid] = useState<string>('');

    const [recipients, setRecipients] = useState<string[]>([]);
    const [kind, setKind] = useState<MessageKind>('private');

    const maxRecipients = (kind === 'public' ? MAX_PUBLIC_MESSAGE_PARTICIPANTS : MAX_PRIVATE_MESSAGE_PARTICIPANTS) - 1; // besides you

    // The rest of the form shows once there's a recipient, and until the message is sent.
    const formShown = recipients.length > 0 || submittingMessage === 'main';

    const [, forceUpdate] = useReducer(x => x + 1, 0);

    const { key: locationKey } = useLocation();

    const { visibleItems: visibleConversationKeys, hasMore, sentinelRef } = useInfiniteScroll(latestConversationActivity, locationKey);

    const mainPostMediaAttachment = postMediaAttachmentsRef.current['message-main']?.[0];

    // App clears the text and media as it starts sending them, and the recipients go with them. Until then, a failure
    // keeps all of the message; after that, it puts all of it back (localSubmitMessageHandler). Who it's for and its kind
    // can't be changed meanwhile, like its text: they would end up with a text meant for others, or meant to be private.
    const [lastSubmittingMessage, setLastSubmittingMessage] = useState<string>(submittingMessage);

    if (submittingMessage !== lastSubmittingMessage) {
        setLastSubmittingMessage(submittingMessage);
        if (submittingMessage === 'main') setRecipients([]);
    }

    const addRecipient = async (messageKind = kind) => {

        try {
            setLoadingNewRecipient(true);

            const candidate = addNewRecipient.trim().toLowerCase();

            if (!isValidAddress(candidate)) {
                throw 'enter an address: 0x and 40 hex characters';
            }

            if (candidate === zeroAddress) {
                throw 'cannot add zero address';
            }

            if (recipients.includes(candidate)) {
                throw 'already a recipient';
            }

            if (recipients.length >= maxRecipients) {
                throw `a ${kind === 'public' ? 'public' : 'private'} message has up to ${maxRecipients} recipients`;
            }

            let recipient = await getPosterPromise(
                candidate,
                postersRef,
                findPostsWithRef.current === 'indexer-api',
                rpcClientRef.current!,
                indexerApiUrlRef,
            );

            if (!recipient) {
                setAddressInvalid('not found');
                throw 'not found';
            }

            if (!recipient.pubkey) {
                recipient = { ...recipient, pubkey: await lookUpPubkey(recipient.address) };
                postersRef.current = { ...postersRef.current, [candidate]: recipient };

                if (!recipient.pubkey && messageKind !== 'public') {
                    setAddressInvalid('pubkey missing');
                    throw 'pubkey missing';
                }
            }

            setAddressInvalid('');
            setAddNewRecipient('');

            if (messageKind !== kind) setKind(messageKind);
            setRecipients(current => [ ...current, candidate ]);

        } catch (error) {
            alert(error);
        } finally {
            setLoadingNewRecipient(false);
        }
    };

    const removeMediaHandler = (e: MouseEventLocal, location: string) => {
        e?.stopPropagation();

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [`message-${location}`]: undefined };
        forceUpdate();
    };

    const localSubmitMessageHandler = async (location: string, replyToMessageId?: string) => {
        if (!recipients.length) {
            alert('No recipients');
            return;
        }

        if (recipients.length > maxRecipients) {
            alert(`A ${kind === 'public' ? 'public' : 'private'} message has up to ${maxRecipients} recipients.`);
            return;
        }

        const onSend = async (sent: Promise<boolean>) => {
            // Opens the conversation, to show the message in it.
            const conversationKey = getConversationKey(kind, [postersAddress, ...recipients]);
            const postDomSettings = browserStateHistoryRef.current[locationKey]?.postDomSettings;
            const conversationSettings = { ...initDomSettings, ...postDomSettings?.[conversationKey]?.[conversationKey], repliesHidden: false };
            setBrowserStateHistorySettings({ postDomSettings: { ...postDomSettings, [conversationKey]: { [conversationKey]: conversationSettings } } }, true);

            if (!await sent) setRecipients(recipients);
        };

        if (showsCost) {
            handleOpenRpcSendMessageModal(location, recipients, kind, replyToMessageId, onSend);
            return;
        }

        onSend(submitMessageHandler(location, recipients, kind, replyToMessageId));
    };

    const removeRecipient = (recipient: string) => {
        setRecipients(recipients.filter((item) => item !== recipient));
    };

    const conversationList = (<>
        <div>
            {visibleConversationKeys.map(conversationKey => {
                return <ConversationComponent
                    key={conversationKey}
                    conversationKey={conversationKey}
                />;
            })}
        </div>
        {hasMore && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
    </>);

    // Logged in with your address: no key for private messages. Public conversations naming you still show.
    if (sessionVerified && !canUseMessages) {
        return (<>
            <PageHeaderComponent title="Messages" />
            <p className="border-b border-line px-4 py-3 text-[15px]/5 text-ink-muted">{messagesNeedKeyNotice}</p>
            {conversationList}
        </>);
    }

    // checked before the conversations below mark their shown messages read and highlight them for this visit
    const hasUnread = unreadMessagesThisVisitRef.current.size > 0 || [...messageReadStatusRef.current.values()].some((read) => read === false);

    return (<>
        <PageHeaderComponent
            title="Messages"
            action={<button type="button" className="btn-outline h-8 px-4 text-sm" disabled={!hasUnread} onClick={markAllMessagesRead}>Mark All Read</button>}
        />
        <div className="flex flex-col gap-3 border-b border-line px-4 py-3">
            {!sessionVerified ? <LoginPromptComponent action="send messages" /> : <>
                {messagingDisabled && <p className="text-[13px] text-danger">Messaging is unavailable while the node isn't answering. Please try again later.</p>}
                <div className="flex flex-col gap-1.5">
                    <p className="text-[13px] text-ink-muted">Start New Conversation</p>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input className="form-field min-w-0 flex-1 text-[12px] md:text-[15px]" placeholder="Recipient address (0x...)" disabled={submitting} value={addNewRecipient} onChange={e => { setAddressInvalid(''); setAddNewRecipient(e.target.value); }} />
                        <button type="button" className="btn-outline h-8 flex-none self-start px-4 text-[14px] sm:self-auto" disabled={loadingNewRecipient || submitting} onClick={() => addRecipient()}>
                            <UserPlusIcon className="size-4" />
                            {loadingNewRecipient ? 'Loading...' : 'Add Recipient'}
                        </button>
                    </div>
                    {addressInvalid && <div className="flex flex-wrap gap-x-2 text-[13px] text-danger">
                        <span>Invalid address: {addressInvalid}.</span>
                        {addressInvalid === 'pubkey missing' && addNewRecipient !== zeroAddress && <><span className="cursor-pointer text-link hover:underline" onClick={(e) => handleSubmitPubkeyModal(e, addNewRecipient.toLowerCase())}>Manually Provide Pubkey</span><span>then try again{!recipients.length && ', or'}</span></>}
                        {/* The kind can't be chosen before there's a recipient, and a public message needs no pubkey. */}
                        {addressInvalid === 'pubkey missing' && !recipients.length && <button type="button" className="cursor-pointer text-link hover:underline" disabled={loadingNewRecipient || submitting} onClick={() => addRecipient('public')}>Send a Public Message</button>}
                    </div>}
                </div>
                {/* Hidden rather than removed, as the text box holds its own text: removing the last recipient keeps the draft. */}
                <div className={formShown ? 'flex flex-col gap-3' : 'hidden'}>
                    <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Conversation">
                        <div className="flex flex-wrap gap-2">
                            {messageKinds.map((item) => <button key={item.kind} type="button" role="radio" aria-checked={kind === item.kind} disabled={submitting} className={`h-8 cursor-pointer rounded-full border px-3 text-[13px] disabled:cursor-default ${kind === item.kind ? 'border-accent bg-accent/25 text-ink ring-1 ring-accent' : 'border-line-strong text-ink-muted enabled:hover:bg-ink/5'}`} onClick={() => setKind(item.kind)}>{item.label}</button>)}
                        </div>
                        <p className="text-[13px] text-ink-muted">{messageKinds.find((item) => item.kind === kind)!.description}</p>
                    </div>
                    {!!recipients.length && <div className="flex flex-col gap-1.5">
                        <p className="text-[13px] text-ink-muted">{`Recipients (${recipients.length} of up to ${maxRecipients})`}</p>
                        <div className="flex flex-wrap gap-2">
                            {recipients.map(recipient => <div key={recipient} className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border border-line-strong pr-1 pl-3 text-[13px] sm:text-[14px]">
                                <span className="min-w-0 break-all">{recipient}</span>
                                <button type="button" aria-label="Remove recipient" title="Remove recipient" disabled={submitting} className="inline-flex size-6 flex-none cursor-pointer items-center justify-center rounded-full enabled:hover:bg-ink/10 disabled:cursor-default" onClick={() => removeRecipient(recipient)}>
                                    <CloseIcon className="size-3.5" />
                                </button>
                            </div>)}
                        </div>
                    </div>}
                    <TagTextareaComponent
                        id='message-input-main'
                        rows={4}
                        className="field-sizing-content max-h-[520px] min-h-[104px] w-full resize-none rounded-2xl bg-field px-4 py-3 text-[15px]/5 outline-none scrollbar-thin placeholder:text-ink-muted focus:ring-1 focus:ring-accent"
                        placeholder={kind === 'public' ? 'Start a new public message' : 'Start a new message'}
                        disabled={inputPostDisabled || submitting || messagingDisabled}
                    />
                    {mainPostMediaAttachment && <div className="relative w-fit max-w-full">
                        <MediaComponent className="max-h-120 max-w-full sm:max-w-100 size-auto rounded-2xl border border-line" file={mainPostMediaAttachment.file} />
                        {getMediaKind(mainPostMediaAttachment.file.type) !== 'audio' && <button type="button" aria-label="Remove media" title="Remove media" className="absolute top-1 left-1 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/75 text-white backdrop-blur-sm hover:bg-black/60" onClick={(e) => removeMediaHandler(e, 'main')}>
                            <CloseIcon className="size-[18px]" />
                        </button>}
                    </div>}
                    <ComposerToolbarComponent
                        attachmentCount={mainPostMediaAttachment ? 1 : 0}
                        maxAttachments={1}
                        onAddImage={(e) => handleOpenAddMediaModal(e, 'main', 'message')}
                        onRemoveImage={(e) => removeMediaHandler(e, 'main')}
                        submitText={storingFiles?.attachmentId === 'message-main' ? getStoringText(storingFiles) : submittingMessage === 'main' ? 'Sending...' : 'Send'}
                        onSubmit={() => localSubmitMessageHandler('main')}
                        submitDisabled={inputPostDisabled || submitting || messagingDisabled}
                    />
                </div>
            </>}
        </div>
        {conversationList}
    </>);
}

export default Messages;

import { getDisplayAddressShort, getDisplayDateTime, getDisplayTimeAgo, getIdentityStatus, getMessageLines, getProfilePic, getTextWithDisplayTags, likeEmoji } from "../logic/utils";
import { initDomSettings, messagePrefix, SET_NEW_POSTS_ADDED_DELAY, type MouseEventLocal, type PostDomSettings } from "../App.exports";
import { useAppContext } from "../AppContext";
import { getChildPostIds, getMediaFile, getPlaceholderPoster, hasRetryableMediaError } from "../logic/asyncUtils";
import * as preV7 from "../logic/preV7";
import { getMediaKind } from "../logic/media";
import { getStoringText } from "../logic/storePacing";
import { useLocation, useNavigate } from "react-router";
import { useEffect, useReducer, useRef } from "react";
import MediaComponent from "./MediaComponent";
import MediaRetryButtonComponent from "./MediaRetryButtonComponent";
import OneOnOneConversationHeaderComponent from "./OneOnOneConversationHeaderComponent";
import GroupConversationHeaderComponent from "./GroupConversationHeaderComponent";
import ObjectUrlImageComponent from "./ObjectUrlImageComponent";
import ComposerToolbarComponent from "./ComposerToolbarComponent";
import LoginPromptComponent from './LoginPromptComponent';
import { CloseIcon, HeartIcon, ReplyIcon } from "./icons";
import { cacheMessageReadStatus } from "../logic/messageReadStatusStore";
import BannedLabelComponent from './BannedLabelComponent';
import TaggedTextComponent from './TaggedTextComponent';
import TagTextareaComponent from './TagTextareaComponent';
import PendingNoteComponent from './PendingNoteComponent';
import PendingStatusComponent from './PendingStatusComponent';
import { pendingStatusTexts } from '../logic/pendingActions';
import { getAddressBan, isAddressBanned, isPublicMessageHidden, moderationConfig } from '../logic/moderation';

type ConversationComponentProps = {
    conversationKey: string,
    isConversationOutlet?: boolean,
};

function ConversationComponent(props: ConversationComponentProps) {

    const location = useLocation();
    const navigate = useNavigate();

    const {
        conversationKey,
        isConversationOutlet,
    } = props;

    const {
        postersAddress,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        postersRef,
        conversationsRef,
        messagesRef,
        postMediaAttachmentsRef,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,
        inputPostDisabled,
        submitting,
        messagingDisabled,
        sessionVerified,
        submitMessageHandler,
        submitMessageLikeHandler,
        showsCost,
        handleOpenRpcSendMessageModal,
        handleOpenLikesModal,
        handleSubmitPubkeyModal,
        handleOpenAddMediaModal,
        handleExpandImageModal,
        retryMessageMediaHandler,
        submittingMessage,
        storingFiles,
        getPendingMessages,
        getPendingMessageLikes,
        getPostListKey,
        editPendingHandler,
        unsentQuotesRef,
        messageReadStatusRef,
        unreadMessagesThisVisitRef,
        moderatorRole,
        handleOpenModerationSheet,
    } = useAppContext();

    const [, forceUpdate] = useReducer(x => x + 1, 0);

    const { key: locationKey } = location;


    const handleClickAddress = (e: MouseEventLocal, to: string) => {
        e.stopPropagation();
        if (to !== location.pathname) {
            navigate(to);
        }
    };

    const getPostDomSettings = (conversationKey: string): PostDomSettings => {
        return browserStateHistoryRef.current[locationKey]?.postDomSettings?.[conversationKey]?.[conversationKey] ?? ({ ...initDomSettings, ...(isConversationOutlet && { repliesHidden: false }) });
    };

    const setPostDomSettings = (conversationKey: string, postDomSettings: Partial<PostDomSettings>, rerender?: boolean) => {
        const postDomSettingsUpdated = {
            ...browserStateHistoryRef.current[locationKey]?.postDomSettings ?? {},
            [conversationKey]: {
                ...browserStateHistoryRef.current[locationKey]?.postDomSettings?.[conversationKey] ?? {},
                [conversationKey]: {
                    ...getPostDomSettings(conversationKey),
                    ...postDomSettings,
                }
            }
        };

        setBrowserStateHistorySettings({ postDomSettings: postDomSettingsUpdated }, rerender);
    };

    const setDiscussReplyToPostIdHandler = (conversationKey: string, discussReplyToPostId?: string) => {
        setPostDomSettings(conversationKey, { discussReplyToPostId }, true);

        if (inputPostDisabled || submitting || messagingDisabled) {
            return;
        }

        setTimeout(() => {
            const postTextareaElement = document.getElementById(`message-input-${conversationKey}`) as HTMLTextAreaElement;
            postTextareaElement.focus();
        }, 20);
    };

    const removeMediaHandler = (e: MouseEventLocal, location: string) => {
        e?.stopPropagation();

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [`message-${location}`]: undefined };
        forceUpdate();
    };

    const localSubmitMessageHandler = async (location: string, recipients: string[], replyToMessageId?: string) => {
        if (inputPostDisabled || submitting || messagingDisabled) {
            return;
        }

        if (kind !== 'public' && recipients.some(recipient => !postersRef.current[recipient]?.pubkey)) {
            alert('Recipient pubkey missing');
            return;
        }

        // The message quoted is no longer, unless the reply isn't sent.
        const onSend = async (sent: Promise<boolean>) => {
            const conversation = conversationsRef.current[location];
            if (!conversation) return;

            setDiscussReplyToPostIdHandler(location);

            if (!await sent && !getPostDomSettings(location).discussReplyToPostId) {
                setPostDomSettings(location, { discussReplyToPostId: replyToMessageId }, true);
            }
        };

        if (showsCost) {
            handleOpenRpcSendMessageModal(location, recipients, kind, replyToMessageId, onSend);
            return;
        }

        onSend(submitMessageHandler(location, recipients, kind, replyToMessageId));
    };

    const localSubmitLikeHandler = async (location: string, recipients: string[], replyToMessageId: string) => {
        if (inputPostDisabled || submitting || messagingDisabled || preV7.isId(replyToMessageId)) {
            return;
        }

        await submitMessageLikeHandler(likeEmoji, location, recipients, kind, replyToMessageId);
    };

    const editPendingMessageHandler = async (pendingId: string) => {
        if (!await editPendingHandler(pendingId, conversationKey)) return;

        setTimeout(() => document.getElementById(`message-input-${conversationKey}`)?.focus(), SET_NEW_POSTS_ADDED_DELAY);
    };

    const toggleShowConversationHandler = (e: MouseEventLocal, conversationKey: string) => {
        e.stopPropagation();

        const newRepliesHidden = !getPostDomSettings(conversationKey).repliesHidden;
        setPostDomSettings(conversationKey, { repliesHidden: newRepliesHidden }, true);

        if (!newRepliesHidden) {
            setTimeout(() => {
                const messageInputTextareaElement = document.getElementById(`message-input-${conversationKey}`) as HTMLTextAreaElement | null;
                messageInputTextareaElement?.focus();
            }, SET_NEW_POSTS_ADDED_DELAY);
        }
    };

    const handleConversationClick = (conversationKey: string) => {
        const to = `/conversation/${conversationKey}`;
        if (to !== location.pathname) {
            navigate(to);
        }
    };

    const conversation = conversationsRef.current[conversationKey];
    const pendingMessages = getPendingMessages(conversationKey);
    const messages = [
        ...pendingMessages.map(({ message }) => message),
        ...conversation.messages.map((messageId) => messagesRef.current[messageId]).filter(message => message && !message.isLike && !isPublicMessageHidden(message)),
    ];
    // One that failed isn't counted, as nobody else sees it.
    const messagesCount = messages.length - pendingMessages.filter(({ failure }) => failure).length;
    const participants = conversation.participants;
    // Fixed when the conversation started (getConversationKey): replies are of its kind.
    const kind = conversation.kind;
    const ownAddress = postersAddress.toLowerCase();
    const isParticipant = participants.includes(ownAddress);
    // Anyone can name anyone in a public conversation: until you reply there, it's a request, not yours.
    const isPublicRequest = kind === 'public' && isParticipant && !messages.some((message) => message.sender === ownAddress);

    const newMessagesCount = messages.filter(message => messageReadStatusRef.current.get(message.messageId) === false || unreadMessagesThisVisitRef.current.get(message.messageId) === location.pathname).length;
    const showNewMessages = !isConversationOutlet && !!newMessagesCount;

    const participantsExcludingSelf = participants.filter(item => item.toLowerCase() !== postersAddress.toLowerCase());
    if (!participantsExcludingSelf.length) {
        participantsExcludingSelf.push(postersAddress.toLowerCase());
    }
    const conversationPartners = participantsExcludingSelf.map(participant => postersRef.current[participant] ?? getPlaceholderPoster(participant));

    const partner = conversationPartners.length === 1 && participantsExcludingSelf[0].toLowerCase() !== postersAddress.toLowerCase() ? participantsExcludingSelf[0].toLowerCase() : undefined;
    const partnerActions = isConversationOutlet && partner && moderationConfig
        ? [
            ...(!isAddressBanned(partner) && getAddressBan(postersAddress)?.source !== 'contract' ? [{ label: 'Report', request: { kind: 'reportAccount' as const, address: partner } }] : []),
            ...(moderatorRole ? [{ label: 'Moderate', request: { kind: 'moderate' as const, address: partner } }] : []),
        ]
        : [];

    const postDomSettingsItem = getPostDomSettings(conversationKey);
    const discussReplyToPostId = postDomSettingsItem.discussReplyToPostId;
    const discussReplyToPost = discussReplyToPostId ? messagesRef.current[discussReplyToPostId!] : undefined;

    const showReplies = !postDomSettingsItem.repliesHidden;

    // Yours comes into view as you send it: a conversation can be scrolled back, and moves to the top of the Messages page.
    const lastMessageRef = useRef<HTMLLIElement>(null);
    const sendingMessageId = pendingMessages.find(({ status }) => status === 'sending')?.id;

    useEffect(() => {
        if (sendingMessageId) lastMessageRef.current?.scrollIntoView({ block: 'nearest' });
    }, [sendingMessageId]);

    // One put back in the composer quotes what it quoted.
    useEffect(() => {
        if (!isConversationOutlet || !(conversationKey in unsentQuotesRef.current)) return;

        setPostDomSettings(conversationKey, { discussReplyToPostId: unsentQuotesRef.current[conversationKey] || undefined }, true);
        delete unsentQuotesRef.current[conversationKey];
    });

    // a message holds one media
    const postMediaAttachment = postMediaAttachmentsRef.current[`message-${conversationKey}`]?.[0];

    return <>
        <div className={`flex flex-col gap-1 border-b border-line px-4 py-3 ${showNewMessages ? 'bg-btn/50' : ''} ${!isConversationOutlet ? 'cursor-pointer' : ''}`} onClick={() => handleConversationClick(conversationKey)}>
            {conversationPartners.length === 1
                ? <OneOnOneConversationHeaderComponent conversationPartner={conversationPartners[0]} handleSubmitPubkeyModal={handleSubmitPubkeyModal} />
                : <GroupConversationHeaderComponent conversationPartners={conversationPartners} handleSubmitPubkeyModal={handleSubmitPubkeyModal} />}
            <div className={`flex items-center gap-2 ${conversationPartners.length === 1 ? 'ml-[52px]' : ''}`}>
                {kind !== 'private' && <span className={`flex h-[18px] items-center rounded-full px-1.5 text-[11px]/none font-bold ${kind === 'public' ? 'bg-accent/15 text-accent' : 'bg-ink/10 text-ink-muted'}`} title={kind === 'public' ? 'Anyone can read this conversation.' : 'Anyone can see who this conversation is between.'}>
                    <span className="[text-box:trim-both_cap_alphabetic]">{kind === 'public' ? (isPublicRequest ? 'Public · Request' : 'Public') : 'Recipients shown'}</span>
                </span>}
                <button type="button" className="cursor-pointer text-[13px] text-link hover:underline" onClick={(e) => toggleShowConversationHandler(e, conversationKey)}>Messages ({messagesCount})</button>
                {!showReplies && pendingMessages.length > 0 && <PendingStatusComponent pending={pendingMessages[0]} className="text-[13px]" />}
                {showNewMessages && <span className="flex h-[18px] items-center rounded-full bg-btn-hover px-1.5 text-[11px]/none font-bold text-btn-ink">
                    <span className="[text-box:trim-both_cap_alphabetic]">{newMessagesCount} new</span>
                </span>}
                {partnerActions.length > 0 && <span className="ml-auto flex gap-3">
                    {partnerActions.map((action) => <button key={action.label} type="button" className="cursor-pointer text-[13px] text-ink-muted hover:text-ink hover:underline" onClick={(e) => handleOpenModerationSheet(e, action.request)}>{action.label}</button>)}
                </span>}
            </div>
        </div>
        {showReplies && <div className={`border-b border-line ${isConversationOutlet ? 'flex grow flex-col' : ''}`}>
            <ul className={`flex flex-col flex-col-reverse gap-3 ${isConversationOutlet ? 'min-h-50 grow basis-0' : 'max-h-100'} overflow-y-auto scrollbar-thin px-4 py-3`}>
                {messages.map((message, index) => {
                    const pendingMessage = pendingMessages[index];
                    const posterDisplayAddress = getDisplayAddressShort(message.sender, postersRef.current[message.sender]);
                    const posterStake = message.sendersDetails_atTimeOfMessage.stake;
                    const posterState = message.sendersDetails_atTimeOfMessage.state;
                    const posterAge = message.sendersDetails_atTimeOfMessage.age;
                    const posterPic = getProfilePic(postersRef.current[message.sender], posterState);
                    const { displayDate, displayTime } = getDisplayDateTime(message.timestamp);
                    const { messageLines } = getMessageLines(message.message);
                    // Quoted only from the same conversation: a private message is never shown inside a public one.
                    const replyToMessageCandidate = messagesRef.current[message.replyToMessageId];
                    const replyToMessage = replyToMessageCandidate?.conversationKey === message.conversationKey ? replyToMessageCandidate : undefined;
                    const replyToMessagePosterPic = getProfilePic(postersRef.current[replyToMessage?.sender ?? ''], replyToMessage?.sendersDetails_atTimeOfMessage.state);
                    const awaitingReplyToMessage = message.replyToMessageId && !replyToMessage;

                    const messageParentId = messagePrefix + message.messageId;
                    const repliesToThisMessage = [ ...getChildPostIds(messageParentId, replyPostsTreeRef.current).reverse(), ...getChildPostIds(messageParentId, deOrphanedReplyPostsTreeRef.current) ];
                    const replyMessages = repliesToThisMessage.map(replyMessageId => messagesRef.current[replyMessageId]);
                    const pendingLikes = getPendingMessageLikes(message.messageId);
                    const replyLikes = [...pendingLikes, ...replyMessages.filter(replyMessage => replyMessage.isLike)];
                    const likeLabel = pendingLikes.length ? `Like · ${pendingStatusTexts[pendingLikes[0].pendingStatus!]}` : 'Like';

                    const isOwnMessage = message.sender === postersAddress.toLowerCase();

                    if (messageReadStatusRef.current.get(message.messageId) === false) {
                        unreadMessagesThisVisitRef.current.set(message.messageId, location.pathname);
                        messageReadStatusRef.current.set(message.messageId, true);
                        cacheMessageReadStatus(message.messageId, true, postersAddress);
                    }

                    const messageMediaFile = getMediaFile(message);
                    const fadedClassName = pendingMessage ? 'opacity-60' : '';
                    const messageMedia = messageMediaFile && <MediaComponent className={`max-h-80 max-w-full sm:max-w-74 size-auto rounded-2xl border border-line ${fadedClassName}`} file={messageMediaFile} onExpandImage={(e) => handleExpandImageModal(e, [{ file: messageMediaFile, cid: message.cid ?? '' }], 0)} />;

                    return (
                        <li key={pendingMessage ? message.messageId : getPostListKey(messagePrefix + message.messageId)} ref={index ? undefined : lastMessageRef} className={`flex scroll-my-16 items-end gap-2 ${isOwnMessage ? 'flex-row-reverse' : ''}`}>
                            {!isOwnMessage && <ObjectUrlImageComponent className="mb-8 size-8 flex-none rounded-full bg-surface object-cover" file={posterPic} />}
                            <div className={`flex min-w-0 max-w-[80%] flex-col gap-1 ${isOwnMessage ? 'items-end' : 'items-start'}`}>
                                {/* Being named in a public message isn't taking part: each one shows its sender. */}
                                {(conversationPartners.length > 1 || kind === 'public') && <div className="flex max-w-full items-center gap-1 text-[13px]">
                                    <span className={`cursor-pointer whitespace-nowrap font-bold hover:underline ${isOwnMessage ? 'text-ink-muted' : ''}`} onClick={(e) => handleClickAddress(e, `/profile/${message.sender}`)}>{posterDisplayAddress}</span>
                                    <BannedLabelComponent address={message.sender} />
                                    <span className="min-w-0 truncate text-ink-muted" title={`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}>{`(${posterAge}, ${getIdentityStatus(posterState)}, ${posterStake})`}</span>
                                </div>}
                                {replyToMessage && <div className={`flex max-w-full items-center gap-1.5 rounded-2xl border border-line px-3 py-1.5 text-[13px] text-ink-muted ${fadedClassName}`}>
                                    {!awaitingReplyToMessage && <ObjectUrlImageComponent className="size-4 flex-none rounded-full bg-surface object-cover" file={replyToMessagePosterPic} />}
                                    {awaitingReplyToMessage ?
                                        <p className="min-w-0 truncate">Reply to message loading...</p>
                                        :
                                        <p className="min-w-0 truncate">{getTextWithDisplayTags(getMessageLines(replyToMessage.message).messageLines[0], postersRef.current)}</p>
                                    }
                                </div>}
                                <p className={`max-w-full rounded-3xl px-4 py-2.5 text-[15px]/5 [word-break:break-word] empty:hidden ${isOwnMessage ? 'rounded-br-md bg-bubble-own text-btn-ink' : 'rounded-bl-md bg-bubble text-ink'} ${fadedClassName}`}><TaggedTextComponent lines={messageLines} /></p>
                                {messageMedia && (hasRetryableMediaError(message) ? <div className={`flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 ${isOwnMessage ? 'flex-row-reverse' : ''}`}>
                                    {messageMedia}
                                    <MediaRetryButtonComponent onRetry={() => retryMessageMediaHandler(message.messageId)} />
                                </div> : messageMedia)}
                                {pendingMessage?.failure ? <PendingNoteComponent pending={pendingMessage} onEdit={() => editPendingMessageHandler(pendingMessage.id)} className="px-1" /> : <div inert={!!pendingMessage} className={`flex items-center gap-1 text-[13px] text-ink-muted ${isOwnMessage ? 'flex-row-reverse' : ''}`}>
                                    {pendingMessage ? <PendingStatusComponent pending={pendingMessage} /> : <a className="whitespace-nowrap hover:underline" href={`https://scan.idena.io/transaction/${message.txHash}`} target="_blank" rel="noopener noreferrer" title={`${displayDate}, ${displayTime}`}>{getDisplayTimeAgo(message.timestamp)}</a>}
                                    {isParticipant && <button type="button" aria-label="Reply" title="Reply" className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-full hover:bg-comment/20 hover:text-comment ${pendingMessage ? 'opacity-40' : ''}`} onClick={() => setDiscussReplyToPostIdHandler(conversationKey, message.messageId)}>
                                        <ReplyIcon className="size-4" />
                                    </button>}
                                    {kind === 'public' && moderationConfig && !isOwnMessage && sessionVerified && getAddressBan(postersAddress)?.source !== 'contract' && <button type="button" className="cursor-pointer px-1 hover:text-ink hover:underline" onClick={(e) => handleOpenModerationSheet(e, { kind: 'reportPost', hash: message.txHash, author: message.sender, message: true })}>Report</button>}
                                    {kind === 'public' && moderationConfig && moderatorRole && <button type="button" className="cursor-pointer px-1 hover:text-ink hover:underline" onClick={(e) => handleOpenModerationSheet(e, { kind: 'hide', hash: message.txHash, author: message.sender, message: true })}>Hide</button>}
                                    <div className={`flex items-center ${replyLikes.length ? 'text-like' : ''} ${pendingMessage ? 'opacity-40' : pendingLikes.length ? 'opacity-50' : ''}`}>
                                        {isParticipant && !preV7.isId(message.messageId) && <button type="button" aria-label={likeLabel} title={likeLabel} className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full hover:bg-like/20 hover:text-like" onClick={() => localSubmitLikeHandler(conversationKey, participantsExcludingSelf, message.messageId)}>
                                            <HeartIcon className="size-4" />
                                        </button>}
                                        {!!replyLikes.length && <button type="button" className="cursor-pointer pr-1 hover:underline" onClick={(e) => handleOpenLikesModal(e, replyLikes)}>{replyLikes.length}</button>}
                                    </div>
                                </div>}
                            </div>
                        </li>
                    );
                })}
            </ul>
            {/* Only those it names can write in a conversation: anyone else reads a public one. */}
            {(isParticipant || !sessionVerified) && <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                {isPublicRequest && <p className="text-[13px] text-ink-muted">You're named in this public conversation. Anyone can read it, and what you send here.</p>}
                {discussReplyToPost && <div className="flex items-center gap-2 text-[13px] text-ink-muted">
                    <p className="min-w-0 flex-1 truncate">Replying to {getDisplayAddressShort(discussReplyToPost!.sender, postersRef.current[discussReplyToPost!.sender])}: {getTextWithDisplayTags(getMessageLines(discussReplyToPost!.message).messageLines[0], postersRef.current)}</p>
                    <button type="button" aria-label="Cancel reply" title="Cancel reply" className="inline-flex size-6 flex-none cursor-pointer items-center justify-center rounded-full hover:bg-ink/10" onClick={() => setDiscussReplyToPostIdHandler(conversationKey)}>
                        <CloseIcon className="size-3.5" />
                    </button>
                </div>}
                {!sessionVerified ? <LoginPromptComponent action="reply" className="py-0" /> : <>
                    <TagTextareaComponent
                        id={`message-input-${conversationKey}`}
                        rows={2}
                        className="field-sizing-content max-h-[312px] min-h-[44px] w-full resize-none rounded-2xl bg-field px-4 py-2.5 text-[15px]/5 outline-none scrollbar-thin placeholder:text-ink-muted focus:ring-1 focus:ring-accent"
                        placeholder={kind === 'public' ? 'Send a public message' : 'Start a new message'}
                        disabled={inputPostDisabled || submitting || messagingDisabled}
                    />
                    {postMediaAttachment && <div className="relative w-fit max-w-full">
                        <MediaComponent className="max-h-80 max-w-full sm:max-w-74 size-auto rounded-2xl border border-line" file={postMediaAttachment.file} />
                        {getMediaKind(postMediaAttachment.file.type) !== 'audio' && <button type="button" aria-label="Remove media" title="Remove media" className="absolute top-1 left-1 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/75 text-white backdrop-blur-sm hover:bg-black/60" onClick={(e) => removeMediaHandler(e, conversationKey)}>
                            <CloseIcon className="size-[18px]" />
                        </button>}
                    </div>}
                    <ComposerToolbarComponent
                        compact
                        attachmentCount={postMediaAttachment ? 1 : 0}
                        maxAttachments={1}
                        onAddImage={(e) => handleOpenAddMediaModal(e, conversationKey, 'message')}
                        onRemoveImage={(e) => removeMediaHandler(e, conversationKey)}
                        submitText={storingFiles?.attachmentId === `message-${conversationKey}` ? getStoringText(storingFiles) : submittingMessage === conversationKey ? '...' : 'Send'}
                        onSubmit={() => localSubmitMessageHandler(conversationKey, participantsExcludingSelf, discussReplyToPostId)}
                        submitDisabled={inputPostDisabled || submitting || messagingDisabled}
                    />
                </>}
            </div>}
        </div>}
    </>;
}

export default ConversationComponent;

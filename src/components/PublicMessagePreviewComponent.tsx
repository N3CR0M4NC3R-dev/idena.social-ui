import { Link } from 'react-router';
import type { PublicMessagePreview } from '../logic/postDisplay';
import { getDisplayTimeAgo } from '../logic/utils';
import AddressLinkComponent from './AddressLinkComponent';

// A public message on the Moderation page: its sender, its age and a link to its conversation, or to the explorer when
// this browser hasn't read it. Its text isn't shown, as the conversation doesn't show it while it's hidden.
function PublicMessagePreviewComponent({ message }: { message: PublicMessagePreview }) {
    return (
        <p className="text-[13px] text-ink-muted">
            {'Public message by '}
            <AddressLinkComponent address={message.sender} className="font-normal text-ink-muted" />
            {message.timestamp ? ` · ${getDisplayTimeAgo(message.timestamp)} · ` : ' · '}
            {message.conversationKey
                ? <Link to={`/conversation/${message.conversationKey}`} className="text-link hover:underline">View the conversation</Link>
                : <a className="text-link hover:underline" href={`https://scan.idena.io/transaction/${message.hash}`} target="_blank" rel="noopener noreferrer">View on explorer</a>}
        </p>
    );
}

export default PublicMessagePreviewComponent;

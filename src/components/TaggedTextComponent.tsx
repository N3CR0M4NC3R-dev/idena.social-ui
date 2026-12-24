import { Fragment, useEffect } from 'react';
import { Link } from 'react-router';
import { useAppContext } from '../AppContext';
import { findTags, splitTags } from '../logic/userTags';
import { getDisplayTag } from '../logic/utils';

// The lines of a post's or message's text (getMessageLines), with the accounts it tags as links to their profiles.
function TaggedTextComponent({ lines }: { lines: string[] }) {
    const { postersRef, requestPoster } = useAppContext();

    // The first accounts only (MAX_TAGS): a text can hold thousands. The others show their address.
    const tags = findTags(lines.join('\n')).join();

    useEffect(() => {
        if (tags) tags.split(',').forEach(requestPoster);
        // Once per text: accounts whose lookup fails are tried again by the scanner (retryPosters).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tags]);

    return lines.map((line, i) => <Fragment key={i}>
        {splitTags(line).map(({ text, address }, j) => address
            ? <Link key={j} to={`/profile/${address}`} title={address} className="text-link hover:underline">{getDisplayTag(address, postersRef.current[address])}</Link>
            : text)}
        {i < lines.length - 1 && <br />}
    </Fragment>);
}

export default TaggedTextComponent;

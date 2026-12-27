import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { useAppContext } from '../AppContext';
import { findNamesWithRpc } from '../logic/asyncUtils';
import { isAddressBanned } from '../logic/moderation';
import { findAddresses, getTagBeingTyped, getTagToDelete, isAddressBeingTyped } from '../logic/userTags';
import { getDisplayAddress, getDisplayAddressShort, getProfileName, getProfilePic } from '../logic/utils';
import ObjectUrlImageComponent from './ObjectUrlImageComponent';

const MAX_SUGGESTIONS = 6;
const TYPING_PAUSE_MS = 200;

type TagTextareaComponentProps = Omit<ComponentProps<'textarea'>, 'ref' | 'onInput' | 'onSelect' | 'onKeyDown'>;

// name: when a name is being typed, and written. For an address being typed, the address is.
type Suggestion = { address: string, name?: string };
type Suggestions = { start: number, query: string, accounts: Suggestion[] };

// A composer's text box. While an "@" and the start of a name are typed, it suggests the idena-profile names that start
// so, and for an address the ones the app has loaded, or the address itself once it's whole, which shows that it's valid.
// The arrow keys choose one, Enter, Tab or a click writes it, and Escape closes the list. Backspace right after a tag
// deletes all of it. App reads and clears the box by its id, so its text isn't kept here.
function TagTextareaComponent(props: TagTextareaComponentProps) {
    const { postersRef, postersAddress, rpcClientRef, requestPoster, unsentTextsRef } = useAppContext();

    const listId = useId();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    // The lookup of what's being typed: another one, or none, once that has changed.
    const lookupRef = useRef<{ key: string, timer?: ReturnType<typeof setTimeout> }>(undefined);
    const pickedNamesRef = useRef(new Set<string>());
    const [suggestions, setSuggestions] = useState<Suggestions>();
    const [chosen, setChosen] = useState(0);

    const close = () => {
        clearTimeout(lookupRef.current?.timer);
        lookupRef.current = undefined;
        setSuggestions(undefined);
    };

    useEffect(() => () => clearTimeout(lookupRef.current?.timer), []);

    // A post or message that wasn't sent while this box wasn't on the page gives its text back.
    useEffect(() => {
        const textarea = textareaRef.current!;
        const unsentText = unsentTextsRef.current[textarea.id];

        if (!unsentText || textarea.value) return;

        textarea.value = unsentText;
        delete unsentTextsRef.current[textarea.id];
    }, [props.id, unsentTextsRef]);

    // After each key, click or change of the text.
    const updateSuggestions = () => {
        const { value, selectionStart, selectionEnd } = textareaRef.current!;
        const typed = selectionStart === selectionEnd ? getTagBeingTyped(value, selectionStart) : undefined;

        if (!typed) {
            if (lookupRef.current) close();
            return;
        }

        const { start, query } = typed;
        const key = `${start}:${query}`;
        if (lookupRef.current?.key === key) return;

        clearTimeout(lookupRef.current?.timer);
        const lookup: typeof lookupRef.current = { key };
        lookupRef.current = lookup;
        setChosen(0);

        const ownAddress = postersAddress.toLowerCase();

        if (isAddressBeingTyped(query)) {
            const known = Object.keys(postersRef.current).filter((address) => address !== ownAddress && !isAddressBanned(address));
            const accounts = findAddresses(query, known, MAX_SUGGESTIONS).map((address) => ({ address }));
            // A whole address: its name and picture show once they're in.
            if (accounts[0]?.address === query) requestPoster(query);
            setSuggestions({ start, query, accounts });
            return;
        }

        lookup.timer = setTimeout(async () => {
            if (!rpcClientRef.current) return;

            // One more, as your own is left out.
            const found = await findNamesWithRpc(rpcClientRef.current, query, MAX_SUGGESTIONS + 1);
            if (lookupRef.current !== lookup) return;

            const accounts = found.filter(({ address }) => address !== ownAddress && !isAddressBanned(address)).slice(0, MAX_SUGGESTIONS);
            setSuggestions({ start, query, accounts });
            setChosen(0);
        }, TYPING_PAUSE_MS);

        // Those shown stay until the new ones are in, if they still fit.
        setSuggestions((shown) => shown?.start === start
            ? { start, query, accounts: shown.accounts.filter(({ name }) => name?.startsWith(query)) }
            : undefined);
    };

    const write = ({ address, name }: Suggestion) => {
        const textarea = textareaRef.current!;
        const { start, query } = suggestions!;
        const end = start + 1 + query.length;
        const spaceFollows = textarea.value[end] === ' ';

        if (name) pickedNamesRef.current.add(name);
        textarea.setRangeText(`@${name ?? address} `, start, end + (spaceFollows ? 1 : 0), 'end');
        close();
    };

    const accounts = suggestions?.accounts ?? [];
    const isOpen = accounts.length > 0;

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;

        if (e.key === 'Backspace') {
            const { value, selectionStart, selectionEnd } = e.currentTarget;
            const start = selectionStart === selectionEnd ? getTagToDelete(value, selectionStart, pickedNamesRef.current) : undefined;
            // The browser then deletes the selection, so that undo brings the tag back.
            if (start !== undefined) e.currentTarget.setSelectionRange(start, selectionEnd);
            return;
        }

        if (!isOpen) return;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setChosen((chosen + (e.key === 'ArrowDown' ? 1 : accounts.length - 1)) % accounts.length);
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            write(accounts[chosen]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            const key = lookupRef.current?.key;
            close();
            // It stays closed until something else is typed.
            if (key) lookupRef.current = { key };
        }
    };

    return (<>
        <textarea
            {...props}
            ref={textareaRef}
            aria-autocomplete="list"
            aria-controls={isOpen ? listId : undefined}
            aria-activedescendant={isOpen ? `${listId}-${chosen}` : undefined}
            onInput={updateSuggestions}
            onSelect={updateSuggestions}
            onKeyDown={handleKeyDown}
            onBlur={(e) => {
                close();
                props.onBlur?.(e);
            }}
        />
        {/* In the page's flow rather than over it: the comments box cuts off what goes past its edges. */}
        {isOpen && <ul id={listId} role="listbox" aria-label="Accounts" className="my-1 w-full max-w-80 overflow-hidden rounded-xl border border-line bg-canvas py-1" onMouseDown={(e) => e.preventDefault()}>
            {accounts.map((account, index) => {
                const { address } = account;
                const poster = postersRef.current[address];
                const name = account.name ?? getProfileName(poster);

                return <li
                    key={account.name ?? address}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === chosen}
                    title={address}
                    className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[14px]/5 ${index === chosen ? 'bg-ink/10' : ''}`}
                    onMouseMove={() => setChosen(index)}
                    onClick={(e) => {
                        e.stopPropagation();
                        write(account);
                    }}
                >
                    <ObjectUrlImageComponent className="size-6 flex-none rounded-full bg-surface object-cover" file={getProfilePic(poster)} />
                    <span className="min-w-0 truncate font-bold text-ink">{name ?? getDisplayAddress(address)}</span>
                    {name && <span className="ml-auto flex-none text-[13px] text-ink-muted">{getDisplayAddressShort(address)}</span>}
                </li>;
            })}
        </ul>}
    </>);
}

export default TagTextareaComponent;

import { Link } from 'react-router';
import type { Poster } from '../logic/asyncUtils';
import type { LoginMethod } from '../logic/session';
import { getDisplayAddress, getProfilePic } from '../logic/utils';
import ObjectUrlImageComponent from './ObjectUrlImageComponent';
import { LogOutIcon } from './icons';

type AccountComponentProps = {
    address: string,
    poster?: Poster,
    loginMethod: LoginMethod,
    onLogout: () => void,
    // 'card' on the login and settings pages, 'sidebar' at the foot of the sidebar menu.
    variant: 'card' | 'sidebar',
};

// Who you're logged in as, and how, with a way to log out.
function AccountComponent({ address, poster, loginMethod, onLogout, variant }: AccountComponentProps) {

    const name = getDisplayAddress(address, poster);
    const how = loginMethod === 'key' ? 'Logged in with your private key' : loginMethod === 'address' ? 'Logged in with your address' : 'Logged in with your node';
    const picture = poster && getProfilePic(poster);
    const profilePath = `/profile/${address.toLowerCase()}`;

    if (variant === 'sidebar') {
        return (
            <div className="flex flex-col items-center gap-1 py-3 xl:flex-row xl:gap-2 xl:px-3">
                <Link to={profilePath} title={name} className="flex min-w-0 items-center gap-3 xl:flex-1">
                    <ObjectUrlImageComponent className="size-10 flex-none rounded-full bg-surface object-cover" file={picture} />
                    <span className="hidden min-w-0 xl:block">
                        <span className="block truncate text-[15px]/5 font-bold">{name}</span>
                        <span className="block truncate text-[13px]/4 text-ink-muted">{how}</span>
                    </span>
                </Link>
                <button type="button" aria-label="Log out" title="Log out" className="flex size-9 flex-none cursor-pointer items-center justify-center rounded-full hover:bg-ink/10" onClick={onLogout}>
                    <LogOutIcon className="size-5" />
                </button>
            </div>
        );
    }

    return (
        <div className="flex items-center gap-3">
            <Link to={profilePath} className="flex min-w-0 flex-1 items-center gap-3">
                <ObjectUrlImageComponent className="size-10 flex-none rounded-full bg-surface object-cover" file={picture} />
                <span className="min-w-0">
                    <span className="block truncate text-[15px]/5 font-bold">{name}</span>
                    <span className="block truncate text-[13px]/4 text-ink-muted">{how}</span>
                </span>
            </Link>
            <button type="button" className="btn-outline h-9 flex-none px-4 text-[15px]" onClick={onLogout}>Log out</button>
        </div>
    );
}

export default AccountComponent;

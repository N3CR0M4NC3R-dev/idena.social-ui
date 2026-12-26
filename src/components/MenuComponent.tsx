import { Link, useLocation } from "react-router";
import { ActivityIcon, BellIcon, HomeIcon, LogInIcon, MessagesIcon, ProfileIcon, SettingsIcon, ShieldIcon, TopicsIcon } from './icons';

type MenuComponentProps = {
    loggedIn: boolean,
    postersAddress: string,
    postersName?: string,
    unreadNotifications: number,
    unreadMessages: number,
    showModeration: boolean,
    newReportGroups: number,
    variant: 'sidebar' | 'bottom',
};

function MenuComponent(props: MenuComponentProps) {

    const {
        loggedIn,
        postersAddress,
        postersName,
        unreadNotifications,
        unreadMessages,
        showModeration,
        newReportGroups,
        variant,
    } = props;

    const { pathname } = useLocation();

    const profilePath = `/profile/${postersAddress.toLowerCase()}`;
    // A profile's link can have its name in place of the address.
    const [ , section, shownProfile ] = pathname.toLowerCase().split('/');
    const isOwnProfile = section === 'profile' && !!shownProfile && [postersAddress.toLowerCase(), postersName].includes(shownProfile);

    const menuItems = !loggedIn ? [
        { to: '/', label: 'Home', Icon: HomeIcon, active: pathname === '/' },
        { to: '/activity', label: 'Activity', Icon: ActivityIcon, active: pathname === '/activity' },
        { to: '/topics', label: 'Topics', Icon: TopicsIcon, active: pathname === '/topics' || pathname.startsWith('/topics/') },
        { to: '/settings', label: 'Settings', Icon: SettingsIcon, active: pathname === '/settings' },
        { to: '/login', label: 'Log in', Icon: LogInIcon, active: pathname === '/login' },
    ] : [
        { to: '/', label: 'Home', Icon: HomeIcon, active: pathname === '/' },
        { to: '/activity', label: 'Activity', Icon: ActivityIcon, active: pathname === '/activity' },
        { to: '/topics', label: 'Topics', Icon: TopicsIcon, active: pathname === '/topics' || pathname.startsWith('/topics/') },
        { to: profilePath, label: 'Profile', Icon: ProfileIcon, active: isOwnProfile },
        { to: '/messages', label: 'Messages', Icon: MessagesIcon, active: pathname === '/messages' || pathname.startsWith('/conversation/'), badgeCount: unreadMessages },
        { to: '/notifications', label: 'Notifications', Icon: BellIcon, active: pathname === '/notifications', badgeCount: unreadNotifications },
        ...(showModeration ? [{ to: '/moderation', label: 'Moderation', Icon: ShieldIcon, active: pathname === '/moderation' || pathname.startsWith('/moderation/'), badgeCount: newReportGroups }] : []),
        { to: '/settings', label: 'Settings', Icon: SettingsIcon, active: pathname === '/settings' },
    ];

    const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
    };

    const getAriaLabel = (label: string, badgeCount: number) => badgeCount >= 1 ? `${label} (${badgeCount} unread)` : label;

    const renderBadge = (badgeCount: number) => badgeCount >= 1 && (
        <span aria-hidden="true" className="absolute -top-1.5 left-3.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-canvas bg-btn-hover px-1 text-[11px]/none font-bold text-btn-ink">
            <span className="[text-box:trim-both_cap_alphabetic]">{badgeCount > 99 ? '99+' : badgeCount}</span>
        </span>
    );

    if (variant === 'bottom') {
        return (
            <nav className="flex h-[53px]" aria-label="Primary">
                {menuItems.map(({ to, label, Icon, active, badgeCount = 0 }) => to === '/login' && !active ? (
                    // The only item with words, so that it stands out from the icons. On the login page it's an icon too: a button
                    // there would pass for the form's own.
                    <Link key={label} to={to} onClick={scrollToTop} className="group flex flex-none items-center px-3">
                        <span className="btn-primary h-9 px-4 text-[15px] group-active:bg-btn-hover">{label}</span>
                    </Link>
                ) : (
                    <Link key={label} to={to} aria-label={getAriaLabel(label, badgeCount)} title={label} aria-current={active ? 'page' : undefined} onClick={scrollToTop} className="flex flex-1 items-center justify-center active:bg-ink/10">
                        <span className="relative">
                            <Icon className="size-[26px]" filled={active} />
                            {renderBadge(badgeCount)}
                        </span>
                    </Link>
                ))}
            </nav>
        );
    }

    return (
        <nav className="-mx-2 flex flex-col xl:-mx-3" aria-label="Primary">
            {menuItems.map(({ to, label, Icon, active, badgeCount = 0 }) => (
                <Link key={label} to={to} aria-label={getAriaLabel(label, badgeCount)} title={label} aria-current={active ? 'page' : undefined} onClick={scrollToTop} className="flex justify-center px-2 py-1 hover:bg-ink/10 short:py-0 xl:justify-start xl:px-3">
                    <span className="inline-flex items-center gap-5 p-3 short:p-2">
                        <span className="relative flex-none">
                            <Icon className="size-[26px]" filled={active} />
                            {renderBadge(badgeCount)}
                        </span>
                        <span className={`hidden pr-4 text-xl/6 xl:inline ${active ? 'font-bold' : ''}`}>{label}</span>
                    </span>
                </Link>
            ))}
        </nav>
    );
}

export default MenuComponent;

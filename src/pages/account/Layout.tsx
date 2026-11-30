import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ArrowLeft, BadgeCheck, ChevronsLeft, LayoutDashboard, LogOut, Mail, Menu, Radio, Settings, X, type LucideIcon } from 'lucide-react';
import { FlagBar, Spinner } from '../../components/ui';
import { useConfig } from '../../lib/content';
import { useMember, type MemberUser } from '../../lib/member/session';
import { rowState, tierOf, TIER_NAMES } from '../../lib/plans';
import { sx } from '../../lib/sx';
import { AccountDataContext, useMembershipQuery, useProfileQuery } from './data';
import { initialOf, useMemberClient } from './ui';

/** The site's own page behaviour: top of the page and focus on <main> after each move, #anchors scroll into view. */
function usePageMoves() {
  const { pathname, search, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0 });
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname, hash]);
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    return () => clearTimeout(t);
  }, [hash, pathname, search]);
}

function Brand({ compact = false }: Readonly<{ compact?: boolean }>) {
  const { cfg } = useConfig();
  return (
    <Link to="/" aria-label={`${cfg.brand.siteName} — back to the site`} style={sx('display:flex;align-items:center;gap:12px;color:#0B1F5C;min-width:0')}>
      <span aria-hidden="true" style={sx("width:40px;height:40px;border-radius:999px;background:#00209F;color:#FFFFFF;display:grid;place-items:center;font-family:'Oswald',sans-serif;font-weight:700;font-size:16px;box-shadow:inset 0 -12px 0 #D21034;flex-shrink:0")}>JR</span>
      {!compact && (
        <span className="acct-label" style={sx("font-family:'Oswald',sans-serif;font-weight:700;font-size:20px;letter-spacing:0.02em;text-transform:uppercase;white-space:nowrap")}>
          <span style={{ color: '#D21034' }}>James</span> <span style={{ color: '#00209F' }}>Reports</span>
        </span>
      )}
    </Link>
  );
}

/**
 * Sign-in, sign-up and password pages: the brand and a way back to the
 * site, without the site's header, newsletter, guest section and footer.
 */
export function AuthLayout() {
  usePageMoves();
  return (
    <div style={sx('min-height:100vh;background:#F7F8FC;display:flex;flex-direction:column')}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <FlagBar h={3} />
      <header className="wrap" style={sx('width:100%;max-width:1120px;margin:0 auto;padding:18px 32px;display:flex;justify-content:space-between;align-items:center;gap:16px')}>
        <Brand />
        <Link to="/" className="h-red-text" style={sx('display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:600;color:#4A5578;white-space:nowrap')}>
          <ArrowLeft aria-hidden="true" size={16} /> Back to the site
        </Link>
      </header>
      <main id="main" tabIndex={-1} style={sx('flex:1;outline:none')}>
        <Outlet />
      </main>
    </div>
  );
}

/**
 * The signed-in account: a dashboard with a sidebar instead of the site's
 * header and footer. Visitors who aren't signed in only see the page itself,
 * which sends them to sign in.
 */
export function AccountLayout() {
  usePageMoves();
  const member = useMember();
  if (member.status !== 'signed_in') {
    return (
      <main id="main" tabIndex={-1} style={sx('min-height:100vh;background:#F7F8FC;outline:none')}>
        <Outlet />
      </main>
    );
  }
  // A different person signing in starts from fresh data.
  return <SignedInFrame key={member.user.id} user={member.user} />;
}

const MENU_KEY = 'jr-account-menu';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(MENU_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

const NAV: Array<{ to: string; label: string; Icon: LucideIcon; end: boolean }> = [
  { to: '/account', label: 'Overview', Icon: LayoutDashboard, end: true },
  { to: '/account/membership', label: 'Membership', Icon: BadgeCheck, end: true },
  { to: '/account/live', label: 'Live sessions', Icon: Radio, end: true },
  { to: '/account/briefings', label: 'Briefings', Icon: Mail, end: false },
  { to: '/account/profile', label: 'Profile & settings', Icon: Settings, end: true },
];

function SignedInFrame({ user }: Readonly<{ user: MemberUser }>) {
  const client = useMemberClient();
  const profile = useProfileQuery(client);
  const membership = useMembershipQuery(client);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawer, setDrawer] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  const rows = membership.status === 'ready' ? membership.rows : [];
  const tier = tierOf(rows);
  const name = profile.status === 'ready' ? profile.profile.display_name || user.displayName : user.displayName;
  // Plans waiting for a payment, shown as a count on Membership.
  const waiting = rows.filter((r) => r.kind !== 'donation' && (rowState(r) === 'pending' || rowState(r) === 'renewal_due')).length;
  const planLine = membership.status === 'ready' ? (tier === 0 ? 'Free account' : `${TIER_NAMES[tier]} member`) : 'Your account';

  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setDrawer(false);
      menuRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(MENU_KEY, c ? 'open' : 'collapsed');
      } catch {
        /* private mode: the choice lasts for this visit */
      }
      return !c;
    });
  };

  const signOut = async () => {
    if (!client || client === 'error') return;
    setLeaving(true);
    await client.auth.signOut({ scope: 'local' });
    navigate('/', { replace: true });
  };

  return (
    <AccountDataContext.Provider value={{ profile, membership }}>
      <div className="acct" data-collapsed={collapsed}>
        <a href="#main" className="skip-link">
          Skip to content
        </a>

        <div className="acct-bar">
          <Brand compact />
          <span style={sx('flex:1;font-weight:600;font-size:15px;color:#0B1F5C')}>Your account</span>
          <button ref={menuRef} type="button" className="acct-icon-btn" aria-label="Open the account menu" aria-expanded={drawer} aria-controls="account-menu" onClick={() => setDrawer(true)}>
            <Menu aria-hidden="true" size={20} />
          </button>
        </div>

        <aside id="account-menu" className="acct-side" data-open={drawer} aria-label="Your account">
          <FlagBar h={3} />
          <div style={sx('display:flex;flex-direction:column;flex:1;min-height:0;padding:16px 12px 0;gap:6px')}>
            <div style={sx('display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 4px 14px')}>
              <Brand compact={collapsed} />
              <button ref={closeRef} type="button" className="acct-icon-btn acct-drawer-only" aria-label="Close the account menu" onClick={() => setDrawer(false)}>
                <X aria-hidden="true" size={20} />
              </button>
            </div>

            <Link to="/account/profile" className="acct-who" title={collapsed ? `${name || user.email} · ${planLine}` : undefined}>
              <span aria-hidden="true" className="acct-avatar">
                {initialOf(name, user.email)}
              </span>
              <span className="acct-label" style={sx('display:flex;flex-direction:column;min-width:0;line-height:1.3')}>
                <span style={sx('font-size:14px;font-weight:600;color:#0B1F5C;white-space:nowrap;overflow:hidden;text-overflow:ellipsis')}>{name || user.email}</span>
                <span style={sx('font-size:12px;color:#4A5578')}>{planLine}</span>
              </span>
            </Link>

            <nav aria-label="Account" style={sx('display:flex;flex-direction:column;gap:2px;margin-top:10px')}>
              {NAV.map(({ to, label, Icon, end }) => {
                const count = to === '/account/membership' ? waiting : 0;
                return (
                  <NavLink key={to} to={to} end={end} className="acct-item" aria-label={count ? `${label} (${count} waiting for payment)` : label} title={collapsed ? label : undefined}>
                    <Icon aria-hidden="true" size={18} />
                    <span className="acct-label">{label}</span>
                    {count > 0 && (
                      <span aria-hidden="true" className="acct-badge">
                        {count}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>

            <div style={sx('margin-top:auto;border-top:1px solid #E4E8F2;padding:12px 0;display:flex;flex-direction:column;gap:2px')}>
              <Link to="/" className="acct-item" aria-label="Back to the site" title={collapsed ? 'Back to the site' : undefined}>
                <ArrowLeft aria-hidden="true" size={18} />
                <span className="acct-label">Back to the site</span>
              </Link>
              <button type="button" className="acct-item" onClick={() => void signOut()} disabled={leaving || !client || client === 'error'} aria-label="Sign out" title={collapsed ? 'Sign out' : undefined}>
                {leaving ? <Spinner /> : <LogOut aria-hidden="true" size={18} />}
                <span className="acct-label">Sign out</span>
              </button>
            </div>
          </div>
          <button type="button" className="acct-collapse" onClick={toggleCollapsed} aria-expanded={!collapsed} aria-controls="account-menu" aria-label={collapsed ? 'Show the menu labels' : 'Hide the menu labels'}>
            <ChevronsLeft aria-hidden="true" size={18} style={{ transform: collapsed ? 'rotate(180deg)' : undefined, transition: 'transform 200ms ease-out' }} />
            <span className="acct-label">Hide</span>
          </button>
        </aside>
        {drawer && <div className="acct-scrim" aria-hidden="true" onClick={() => setDrawer(false)} />}

        <main id="main" tabIndex={-1} className="acct-main">
          <Outlet />
        </main>
      </div>
    </AccountDataContext.Provider>
  );
}

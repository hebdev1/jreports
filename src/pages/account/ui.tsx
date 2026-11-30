import { useContext, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { EYEBROW, Spinner } from '../../components/ui';
import { loadMemberClient, useMember, useMemberSettled, type MemberUser } from '../../lib/member/session';
import type { MemberClient } from '../../lib/member/client';
import { sx } from '../../lib/sx';
import { AccountDataContext } from './data';

/** Account pages are personal: keep them out of search results. */
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

/** The auth client, once loaded (null while loading, 'error' if it can't load). */
export function useMemberClient(): MemberClient | null | 'error' {
  const [client, setClient] = useState<MemberClient | null | 'error'>(null);
  useEffect(() => {
    let alive = true;
    loadMemberClient().then(
      (c) => alive && setClient(c),
      () => alive && setClient('error'),
    );
    return () => {
      alive = false;
    };
  }, []);
  return client;
}

export const BTN_PRIMARY = 'display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#D21034;color:#FFFFFF;border:0;border-radius:999px;padding:14px 24px;font-size:15px;font-weight:600;cursor:pointer';
export const BTN_SECONDARY = 'display:inline-flex;align-items:center;justify-content:center;gap:8px;background:transparent;color:#0B1F5C;border:1px solid #0B1F5C;border-radius:999px;padding:13px 22px;font-size:15px;font-weight:600;cursor:pointer';
export const BTN_QUIET = 'background:none;border:0;padding:0;color:#0B1F5C;font-size:14px;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer';

export function Button({ busy, variant = 'primary', children, style, ...rest }: Readonly<ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'primary' | 'secondary' | 'danger' }>) {
  const base = variant === 'primary' ? BTN_PRIMARY : variant === 'danger' ? BTN_PRIMARY + ';background:#8A0B24' : BTN_SECONDARY;
  return (
    <button {...rest} disabled={rest.disabled || busy} className={variant === 'secondary' ? 'press h-invert' : 'press h-red'} style={{ ...sx(base), opacity: rest.disabled || busy ? 0.7 : 1, ...style }}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

/** Narrow centred card for sign-in, sign-up and password pages. */
export function AuthCard({ eyebrow, title, intro, children, footer }: Readonly<{ eyebrow: string; title: string; intro?: ReactNode; children: ReactNode; footer?: ReactNode }>) {
  return (
    <section className="wrap" style={sx('max-width:1320px;margin:0 auto;padding:64px 32px 96px;display:grid;place-items:center')}>
      <div className="card-pad" style={sx('width:100%;max-width:480px;background:#FFFFFF;border-radius:20px;box-shadow:0 8px 24px rgba(0,0,0,0.11);padding:40px;display:flex;flex-direction:column;gap:22px')}>
        <div style={sx('display:flex;flex-direction:column;gap:10px')}>
          <span style={sx(EYEBROW + ';color:#D21034')}>{eyebrow}</span>
          <h1 style={sx("margin:0;font-family:'Playfair Display',serif;font-size:34px;font-weight:700;letter-spacing:-0.02em;line-height:1.1;color:#0B1F5C")}>{title}</h1>
          {intro && <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578')}>{intro}</p>}
        </div>
        {children}
      </div>
      {footer && <div style={sx('margin-top:22px;font-size:14px;color:#4A5578;text-align:center')}>{footer}</div>}
    </section>
  );
}

/** Success / information box (errors use FormAlert). */
export function Notice({ tone = 'info', children }: Readonly<{ tone?: 'info' | 'success' | 'warning'; children: ReactNode }>) {
  const look = { info: 'background:#EEF1F8;border:1px solid #CDD4E6;color:#0B1F5C', success: 'background:#E8F5EE;border:1px solid #B9DFC8;color:#0E4D2C', warning: 'background:#FFF4E5;border:1px solid #F3D9B1;color:#5A3A00' }[tone];
  return (
    <div role="status" style={sx(look + ';border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.55')}>
      {children}
    </div>
  );
}

/** Sends visitors who aren't signed in to the sign-in page, then back here. */
export function RequireMember({ children }: Readonly<{ children: (user: MemberUser) => ReactNode }>) {
  const member = useMember();
  const settled = useMemberSettled();
  const { pathname, search } = useLocation();
  if (member.status === 'signed_in') return <>{children(member.user)}</>;
  if (!settled) {
    return (
      <div className="wrap" role="status" style={sx('max-width:1120px;margin:0 auto;padding:96px 32px;display:flex;gap:10px;align-items:center;color:#4A5578;font-size:15px')}>
        <Spinner /> Loading your account…
      </div>
    );
  }
  return <Navigate to={`/account/sign-in?next=${encodeURIComponent(pathname + search)}`} replace />;
}

export function initialOf(name: string, email: string): string {
  return (name || email).trim().charAt(0).toUpperCase() || '?';
}

/**
 * Page frame for the signed-in account pages: the title, a line under it,
 * and the member's initial linking to their settings. The sidebar around it
 * comes from the account layout.
 */
export function AccountShell({ title, intro, children }: Readonly<{ title: string; intro?: ReactNode; children: ReactNode }>) {
  const member = useMember();
  const shared = useContext(AccountDataContext);
  const saved = shared?.profile.status === 'ready' ? shared.profile.profile.display_name : '';
  const initial = member.status === 'signed_in' ? initialOf(saved || member.user.displayName, member.user.email) : null;
  return (
    <div className="acct-page">
      <div style={sx('display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:28px')}>
        <div style={sx('display:flex;flex-direction:column;gap:6px;min-width:0')}>
          <h1 style={sx("margin:0;font-family:'Playfair Display',serif;font-size:clamp(28px,3vw,36px);font-weight:700;letter-spacing:-0.02em;line-height:1.1;color:#0B1F5C")}>{title}</h1>
          {intro && <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578;max-width:640px')}>{intro}</p>}
        </div>
        {initial && (
          <Link to="/account/profile" className="acct-avatar acct-head-avatar" aria-label="Profile & settings" title="Profile & settings">
            {initial}
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

/** White section card inside the account pages. */
export function Panel({ title, description, children, id }: Readonly<{ title: string; description?: ReactNode; children: ReactNode; id?: string }>) {
  return (
    <section aria-labelledby={id} className="card-pad" style={sx('background:#FFFFFF;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,0.07);padding:28px;display:flex;flex-direction:column;gap:18px')}>
      <div style={sx('display:flex;flex-direction:column;gap:6px')}>
        <h2 id={id} style={sx("margin:0;font-family:'Playfair Display',serif;font-size:24px;font-weight:700;color:#0B1F5C")}>
          {title}
        </h2>
        {description && <p style={sx('margin:0;font-size:14px;line-height:1.6;color:#4A5578')}>{description}</p>}
      </div>
      {children}
    </section>
  );
}

export function TextLink({ to, children }: Readonly<{ to: string; children: ReactNode }>) {
  return (
    <Link to={to} style={sx('color:#0B1F5C;font-weight:600;text-decoration:underline;text-underline-offset:3px')}>
      {children}
    </Link>
  );
}

export function ClientUnavailable() {
  return <Notice tone="warning">Accounts aren’t available right now. Please try again later.</Notice>;
}

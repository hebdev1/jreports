import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { EYEBROW, LoadError, Skeleton } from '../../components/ui';
import { useConfig } from '../../lib/content';
import type { MemberClient } from '../../lib/member/client';
import { safeNext, useMember, type MemberUser } from '../../lib/member/session';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { AccountShell, ClientUnavailable, Notice, Panel, RequireMember, TextLink, useMemberClient, useNoIndex } from './ui';

export interface MemberProfile {
  member_no: string;
  display_name: string;
  credit_name: string;
  show_in_credits: boolean;
  created_at: string;
}

/** The signed-in member's profile (created on the spot if it was missing). */
export function useMemberProfile(client: MemberClient | null | 'error') {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; profile: MemberProfile }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    setState({ status: 'loading' });
    client
      .rpc('member_profile')
      .then(({ data, error }) => {
        if (!alive) return;
        const row = Array.isArray(data) ? (data[0] as MemberProfile | undefined) : undefined;
        setState(error || !row ? { status: 'error' } : { status: 'ready', profile: row });
      });
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1), set: (profile: MemberProfile) => setState({ status: 'ready', profile }) };
}

export default function Overview() {
  useTitle('Your account');
  useNoIndex();
  const [params] = useSearchParams();
  const member = useMember();
  // A confirmation link can carry where the person was heading; go there once signed in.
  const next = safeNext(params.get('next'), '');
  if (next && next !== '/account' && member.status === 'signed_in') return <Navigate to={next} replace />;
  return <RequireMember>{(user) => <OverviewBody user={user} welcome={params.get('welcome') === '1'} passwordChanged={params.get('password') === 'changed'} />}</RequireMember>;
}

function OverviewBody({ user, welcome, passwordChanged }: Readonly<{ user: MemberUser; welcome: boolean; passwordChanged: boolean }>) {
  const client = useMemberClient();
  const profile = useMemberProfile(client);
  const { cfg } = useConfig();
  const name = profile.status === 'ready' ? profile.profile.display_name || user.displayName : user.displayName;

  return (
    <AccountShell title={name ? `Welcome, ${name.split(' ')[0]}` : 'Your account'}>
      <div style={sx('display:flex;flex-direction:column;gap:20px')}>
        {welcome && <Notice tone="success">Your email is confirmed and your account is ready.</Notice>}
        {passwordChanged && <Notice tone="success">Your new password is saved. Any other devices were signed out.</Notice>}
        {client === 'error' && <ClientUnavailable />}
        <div style={sx('display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:20px;align-items:start')}>
          <MemberCard name={name} memberNo={profile.status === 'ready' ? profile.profile.member_no : null} plan="Free" />
          <Panel title="Your plan" id="plan-title" description="You have a free account.">
            {cfg.membership.enabled ? (
              <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578')}>
                Become a Supporter to read and watch without sponsor messages, or join the VIP Club for early access, live sessions with James and exclusive content.{' '}
                <TextLink to="/vip">Compare plans</TextLink>
              </p>
            ) : (
              <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578')}>Paid plans will appear here when they open.</p>
            )}
          </Panel>
        </div>
        {profile.status === 'error' && <LoadError message="We couldn’t load your profile." onRetry={profile.retry} />}
        {profile.status === 'loading' && client !== 'error' && <Skeleton count={1} css="height:24px;width:240px" />}
        <Panel title="Profile & settings" id="settings-title" description={`Signed in as ${user.email}.`}>
          <div style={sx('display:flex;gap:12px;flex-wrap:wrap')}>
            <Link to="/account/profile" className="press h-invert" style={sx('border:1px solid #0B1F5C;color:#0B1F5C;border-radius:999px;padding:12px 20px;font-size:14px;font-weight:600')}>
              Name, email and password
            </Link>
            <Link to="/account/profile#briefing" className="press h-invert" style={sx('border:1px solid #0B1F5C;color:#0B1F5C;border-radius:999px;padding:12px 20px;font-size:14px;font-weight:600')}>
              Briefing preferences
            </Link>
          </div>
        </Panel>
      </div>
    </AccountShell>
  );
}

/** The membership card, as on the VIP Club page. */
export function MemberCard({ name, memberNo, plan }: Readonly<{ name: string; memberNo: string | null; plan: 'Free' | 'Supporter' | 'VIP' }>) {
  return (
    <div
      role="img"
      aria-label={`${plan} member card for ${name || 'you'}${memberNo ? `, number ${memberNo}` : ''}`}
      className="on-dark"
      style={{ ...sx('position:relative;width:100%;max-width:420px;aspect-ratio:1.586;border-radius:16px;box-shadow:0 8px 24px rgba(0,0,0,0.25);overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;padding:22px 24px;color:#FFFFFF'), background: plan === 'Free' ? '#0B1F5C' : '#00209F' }}
    >
      {plan !== 'Free' && <div style={sx('position:absolute;left:0;right:0;bottom:0;height:42%;background:#D21034')} />}
      <div style={sx('position:relative;display:flex;justify-content:space-between;align-items:flex-start')}>
        <span style={sx("font-family:'Oswald',sans-serif;font-weight:700;font-size:20px;letter-spacing:0.04em;line-height:1")}>
          JAMES
          <br />
          REPORTS
        </span>
        <span style={sx("font-family:'Oswald',sans-serif;font-weight:700;font-size:13px;letter-spacing:0.12em;border:1px solid rgba(255,255,255,0.6);border-radius:4px;padding:3px 7px;text-transform:uppercase")}>{plan}</span>
      </div>
      <div style={sx('position:relative;display:flex;justify-content:space-between;align-items:flex-end;gap:10px')}>
        <span style={sx('display:flex;flex-direction:column;gap:3px;min-width:0')}>
          <span style={sx(EYEBROW + ';font-size:10px;opacity:0.85')}>Member</span>
          <span style={sx('font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis')}>{name || 'James Reports member'}</span>
        </span>
        <span style={sx("font-family:'Oswald',sans-serif;font-size:14px;letter-spacing:0.08em;font-variant-numeric:tabular-nums")}>{memberNo ?? '—'}</span>
      </div>
    </div>
  );
}

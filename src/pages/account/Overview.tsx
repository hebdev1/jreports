import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { BadgeCheck, IdCard, Mail, PlayCircle, Radio, Receipt, Settings, type LucideIcon } from 'lucide-react';
import { EYEBROW, LoadError, Skeleton } from '../../components/ui';
import { useConfig } from '../../lib/content';
import { safeNext, useMember, type MemberUser } from '../../lib/member/session';
import type { MemberClient } from '../../lib/member/client';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { dayOf, money } from '../../lib/format';
import { PLANS, rowState, tierOf, TIER_NAMES, type Tier } from '../../lib/plans';
import { useMemberProfile, useMembership } from './data';
import { isOver } from './Live';
import { AccountShell, ClientUnavailable, Notice, RequireMember, TextLink, useMemberClient, useNoIndex } from './ui';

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

interface Highlights {
  nextEvent: { title: string; starts_at: string } | null;
  briefings: number;
  latestBriefing: { id: string; title: string } | null;
}

/** The next live session and the briefings this member's plan opens (the database only returns what the plan includes). */
function useHighlights(client: MemberClient | null | 'error') {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | ({ status: 'ready' } & Highlights)>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    void Promise.all([
      client.from('member_events').select('title, starts_at, ends_at').eq('status', 'published').order('starts_at', { ascending: true }),
      client.from('briefings').select('id, title', { count: 'exact' }).eq('status', 'published').order('published_at', { ascending: false }).limit(1),
    ]).then(([ev, br]) => {
      if (!alive) return;
      if (ev.error || br.error) return setState({ status: 'error' });
      const events = (ev.data ?? []) as Array<{ title: string; starts_at: string; ends_at: string | null }>;
      const latest = (br.data ?? [])[0] as { id: string; title: string } | undefined;
      setState({ status: 'ready', nextEvent: events.find((e) => !isOver(e)) ?? null, briefings: br.count ?? (latest ? 1 : 0), latestBriefing: latest ?? null });
    });
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

function OverviewBody({ user, welcome, passwordChanged }: Readonly<{ user: MemberUser; welcome: boolean; passwordChanged: boolean }>) {
  const client = useMemberClient();
  const profile = useMemberProfile(client);
  const membership = useMembership(client);
  const highlights = useHighlights(client);
  const name = profile.status === 'ready' ? profile.profile.display_name || user.displayName : user.displayName;
  const rows = membership.status === 'ready' ? membership.rows : [];
  const tier = tierOf(rows);
  const plan = TIER_NAMES[tier];
  // The plan that gives the current level, for its end date.
  const current = rows.filter((r) => r.kind === (tier === 2 ? 'vip' : 'supporter') && (rowState(r) === 'active' || rowState(r) === 'ending'))[0];
  const attention = rows.some((r) => r.kind !== 'donation' && (rowState(r) === 'pending' || rowState(r) === 'renewal_due'));
  const payments = membership.status === 'ready' ? membership.payments.slice(0, 5) : [];

  return (
    <AccountShell title={name ? `Welcome, ${name.split(' ')[0]}` : 'Your account'} intro="Your plan, live sessions and briefings in one place.">
      <div style={sx('display:flex;flex-direction:column;gap:24px')}>
        {welcome && <Notice tone="success">Your email is confirmed and your account is ready.</Notice>}
        {passwordChanged && <Notice tone="success">Your new password is saved. Any other devices were signed out.</Notice>}
        {client === 'error' && <ClientUnavailable />}
        {attention && (
          <Notice tone="warning">
            A payment is waiting. <TextLink to="/account/membership">See how to pay</TextLink>
          </Notice>
        )}
        {membership.status === 'error' && <LoadError message="We couldn’t load your plan." onRetry={membership.reload} />}

        <div className="acct-stats">
          <PlanStat loading={membership.status === 'loading'} plan={plan} tier={tier} paidThrough={current?.paid_through ?? null} ending={current ? rowState(current) === 'ending' : false} />
          <StatCard
            Icon={IdCard}
            label="Member number"
            value={profile.status === 'ready' ? profile.profile.member_no : profile.status === 'error' ? '—' : null}
            sub={profile.status === 'ready' ? `Member since ${new Date(profile.profile.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}` : profile.status === 'error' ? 'Couldn’t load your profile.' : ''}
          />
          <EventStat highlights={highlights} tier={tier} tierKnown={membership.status === 'ready'} />
          <BriefingStat highlights={highlights} tier={tier} tierKnown={membership.status === 'ready'} />
        </div>
        {highlights.status === 'error' && <LoadError message="We couldn’t load your live sessions and briefings." onRetry={highlights.retry} />}

        <div className="acct-grid">
          <section aria-labelledby="payments-title" className="acct-panel">
            <div style={sx('display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px')}>
              <h2 id="payments-title" style={sx("margin:0;font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#0B1F5C")}>
                Recent payments
              </h2>
              <Link to="/account/membership" className="h-red-text" style={sx('font-size:14px;font-weight:600;color:#00209F')}>
                View all
              </Link>
            </div>
            {membership.status === 'loading' && client !== 'error' && <Skeleton count={3} css="height:52px" />}
            {membership.status === 'ready' && payments.length === 0 && (
              <p style={sx('margin:0;font-size:14px;line-height:1.6;color:#4A5578')}>No payments yet. Payments for a plan or a gift appear here once they’re recorded.</p>
            )}
            {payments.length > 0 && (
              <ul style={sx('list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px')}>
                {payments.map((p, i) => (
                  <li key={`${p.pledge_id}-${i}`} style={sx('display:flex;align-items:center;gap:14px;padding:10px 0;border-top:1px solid #EEF1F8')}>
                    <span aria-hidden="true" style={sx('width:36px;height:36px;border-radius:10px;background:#E8F5EE;color:#0E4D2C;display:grid;place-items:center;flex-shrink:0')}>
                      <Receipt size={17} />
                    </span>
                    <span style={sx('flex:1;min-width:0;display:flex;flex-direction:column;gap:2px')}>
                      <span style={sx('font-size:14px;font-weight:600;color:#0B1F5C')}>
                        {p.kind === 'donation' ? 'Gift' : PLANS[p.kind].name} · {money(p.amount_cents)}
                      </span>
                      <span style={sx('font-size:12px;color:#4A5578;white-space:nowrap;overflow:hidden;text-overflow:ellipsis')}>
                        {p.reference}
                        {p.period_end !== p.period_start ? ` · covers ${dayOf(p.period_start)} – ${dayOf(p.period_end)}` : ''}
                      </span>
                    </span>
                    <span style={sx('font-size:12px;color:#6B6B6B;white-space:nowrap')}>{dayOf(p.paid_on)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div style={sx('display:flex;flex-direction:column;gap:20px')}>
            <MemberCard name={name} memberNo={profile.status === 'ready' ? profile.profile.member_no : null} plan={plan} />
            <section aria-labelledby="shortcuts-title" className="acct-panel">
              <h2 id="shortcuts-title" style={sx("margin:0 0 8px;font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#0B1F5C")}>
                Shortcuts
              </h2>
              <Shortcut to="/account/profile" Icon={Settings}>
                Name, email and password
              </Shortcut>
              <Shortcut to="/account/profile#briefing" Icon={Mail}>
                Briefing preferences
              </Shortcut>
              <Shortcut to="/episodes" Icon={PlayCircle}>
                Watch the latest episodes
              </Shortcut>
            </section>
          </div>
        </div>
      </div>
    </AccountShell>
  );
}

/** One figure on the dashboard; the whole card opens its page when it has one. */
function StatCard({ Icon, label, value, sub, to, tint = '#EEF1F8', color = '#00209F' }: Readonly<{ Icon: LucideIcon; label: string; value: string | null; sub: ReactNode; to?: string; tint?: string; color?: string }>) {
  const body = (
    <>
      <span aria-hidden="true" style={{ ...sx('width:40px;height:40px;border-radius:10px;display:grid;place-items:center;margin-bottom:14px'), background: tint, color }}>
        <Icon size={19} />
      </span>
      <span style={sx(EYEBROW + ';color:#4A5578;display:block;margin-bottom:6px')}>{label}</span>
      {value === null ? <Skeleton count={1} css="height:28px;width:60%" /> : <span style={sx("display:block;font-family:'Oswald',sans-serif;font-size:26px;font-weight:700;letter-spacing:0.02em;color:#0B1F5C;line-height:1.15")}>{value}</span>}
      <span style={sx('display:block;margin-top:6px;font-size:13px;line-height:1.5;color:#4A5578;min-height:1.5em')}>{sub}</span>
    </>
  );
  return to ? (
    <Link to={to} className="acct-panel acct-card" style={{ color: 'inherit', display: 'block' }}>
      {body}
    </Link>
  ) : (
    <div className="acct-panel">{body}</div>
  );
}

function PlanStat({ loading, plan, tier, paidThrough, ending }: Readonly<{ loading: boolean; plan: string; tier: Tier; paidThrough: string | null; ending: boolean }>) {
  const { cfg } = useConfig();
  let sub: string;
  if (tier === 0) sub = cfg.membership.enabled ? 'A free account. See the plans.' : 'A free account. Paid plans open soon.';
  else if (paidThrough) sub = `${ending ? 'Cancelled, active' : 'Paid'} through ${dayOf(paidThrough)}`;
  else sub = 'Active';
  return <StatCard Icon={BadgeCheck} label="Your plan" value={loading ? null : plan} sub={loading ? '' : sub} to="/account/membership" tint="#FDE8EC" color="#D21034" />;
}

type HighlightsState = ReturnType<typeof useHighlights>;

function EventStat({ highlights, tier, tierKnown }: Readonly<{ highlights: HighlightsState; tier: Tier; tierKnown: boolean }>) {
  if (highlights.status !== 'ready' || !tierKnown) return <StatCard Icon={Radio} label="Next live session" value={highlights.status === 'error' ? '—' : null} sub="" to="/account/live" />;
  const next = highlights.nextEvent;
  if (next) {
    const start = new Date(next.starts_at);
    return (
      <StatCard
        Icon={Radio}
        label="Next live session"
        value={start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        sub={`${next.title} · ${start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}
        to="/account/live"
      />
    );
  }
  return <StatCard Icon={Radio} label="Next live session" value={tier === 0 ? 'Members' : 'None yet'} sub={tier === 0 ? 'Live sessions come with a paid plan.' : 'The next one appears here when it’s scheduled.'} to="/account/live" />;
}

function BriefingStat({ highlights, tier, tierKnown }: Readonly<{ highlights: HighlightsState; tier: Tier; tierKnown: boolean }>) {
  if (highlights.status !== 'ready' || !tierKnown) return <StatCard Icon={Mail} label="Briefings" value={highlights.status === 'error' ? '—' : null} sub="" to="/account/briefings" />;
  if (highlights.briefings > 0) {
    return (
      <StatCard
        Icon={Mail}
        label="Briefings"
        value={`${highlights.briefings} ${highlights.briefings === 1 ? 'letter' : 'letters'}`}
        sub={highlights.latestBriefing ? `Latest: ${highlights.latestBriefing.title}` : ''}
        to={highlights.latestBriefing ? `/account/briefings/${highlights.latestBriefing.id}` : '/account/briefings'}
      />
    );
  }
  return <StatCard Icon={Mail} label="Briefings" value={tier < 2 ? 'VIP' : 'None yet'} sub={tier < 2 ? 'Letters from James for VIP members.' : 'The first briefing is on its way.'} to="/account/briefings" />;
}

function Shortcut({ to, Icon, children }: Readonly<{ to: string; Icon: LucideIcon; children: ReactNode }>) {
  return (
    <Link to={to} className="acct-item" style={{ padding: '0 10px' }}>
      <Icon aria-hidden="true" size={18} />
      <span>{children}</span>
    </Link>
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

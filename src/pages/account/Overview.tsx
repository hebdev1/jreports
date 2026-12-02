import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { EYEBROW, LoadError, Skeleton } from '../../components/ui';
import { useConfig } from '../../lib/content';
import { safeNext, useMember, type MemberUser } from '../../lib/member/session';
import type { MemberClient } from '../../lib/member/client';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { dayOf, money } from '../../lib/format';
import { PLANS, rowState, tierOf, TIER_NAMES, type MembershipRow, type Tier } from '../../lib/plans';
import { useMemberProfile, useMembership } from './data';
import { eventWhen, isOver } from './Live';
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

interface NextEvent {
  title: string;
  starts_at: string;
  ends_at: string | null;
}

interface Highlights {
  nextEvent: NextEvent | null;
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
      const events = (ev.data ?? []) as NextEvent[];
      const latest = (br.data ?? [])[0] as { id: string; title: string } | undefined;
      setState({ status: 'ready', nextEvent: events.find((e) => !isOver(e)) ?? null, briefings: br.count ?? (latest ? 1 : 0), latestBriefing: latest ?? null });
    });
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

const H2 = "margin:0;font-family:'Playfair Display',serif;font-size:1.375rem;font-weight:700;color:#0B1F5C";

function OverviewBody({ user, welcome, passwordChanged }: Readonly<{ user: MemberUser; welcome: boolean; passwordChanged: boolean }>) {
  const client = useMemberClient();
  const profile = useMemberProfile(client);
  const membership = useMembership(client);
  const highlights = useHighlights(client);
  const name = profile.status === 'ready' ? profile.profile.display_name || user.displayName : user.displayName;
  const rows = membership.status === 'ready' ? membership.rows : [];
  const tier = tierOf(rows);
  // The plan that gives the current level, for its price and end date.
  const current = rows.find((r) => r.kind === (tier === 2 ? 'vip' : 'supporter') && (rowState(r) === 'active' || rowState(r) === 'ending'));
  const attention = rows.some((r) => r.kind !== 'donation' && (rowState(r) === 'pending' || rowState(r) === 'renewal_due'));
  const payments = membership.status === 'ready' ? membership.payments.slice(0, 5) : [];

  return (
    <AccountShell title={name ? `Welcome, ${name.split(' ')[0]}` : 'Your account'}>
      <div style={sx('display:flex;flex-direction:column;gap:24px')}>
        {welcome && <Notice tone="success">Your email is confirmed and your account is ready.</Notice>}
        {passwordChanged && <Notice tone="success">Your new password is saved. Any other devices were signed out.</Notice>}
        {client === 'error' && <ClientUnavailable />}
        {attention && (
          <Notice tone="warning">
            A payment is waiting. <TextLink to="/account/membership">See how to pay</TextLink>
          </Notice>
        )}

        <section aria-labelledby="membership-title" className="acct-panel acct-summary">
          <MemberCard name={name} memberNo={profile.status === 'ready' ? profile.profile.member_no : null} plan={TIER_NAMES[tier]} />
          <div style={sx('display:flex;flex-direction:column;gap:18px;min-width:0')}>
            <h2 id="membership-title" style={sx(H2)}>
              Your membership
            </h2>
            {membership.status === 'error' ? (
              <LoadError message="We couldn’t load your plan." onRetry={membership.reload} />
            ) : membership.status === 'loading' || profile.status === 'loading' ? (
              <Skeleton count={3} css="height:22px" />
            ) : (
              <MembershipFacts tier={tier} current={current} memberNo={profile.status === 'ready' ? profile.profile.member_no : null} since={profile.status === 'ready' ? profile.profile.created_at : null} />
            )}
            <div>
              <Link to="/account/membership" className="press h-invert" style={sx('display:inline-flex;border:1px solid #0B1F5C;color:#0B1F5C;border-radius:999px;padding:11px 20px;font-size:14px;font-weight:600')}>
                {tier === 0 ? 'See the plans' : 'Manage your membership'}
              </Link>
            </div>
          </div>
        </section>

        <section aria-labelledby="coming-title" className="acct-panel">
          <h2 id="coming-title" style={sx(H2 + ';margin-bottom:6px')}>
            Coming up
          </h2>
          {highlights.status === 'error' ? (
            <LoadError message="We couldn’t load your live sessions and briefings." onRetry={highlights.retry} />
          ) : highlights.status === 'loading' || membership.status === 'loading' ? (
            <Skeleton count={2} css="height:48px;margin-top:10px" />
          ) : (
            <dl style={sx('margin:0')}>
              <Row term="Live session" to="/account/live" linkLabel="Live sessions">
                {highlights.nextEvent ? (
                  <>
                    <b style={{ color: '#0B1F5C' }}>{highlights.nextEvent.title}</b>
                    <br />
                    {eventWhen(highlights.nextEvent)}
                  </>
                ) : tier === 0 ? (
                  'Premieres and the monthly Q&A with James come with a paid plan.'
                ) : (
                  'Nothing scheduled yet. New sessions appear here first.'
                )}
              </Row>
              <Row term="Briefing" to={highlights.latestBriefing ? `/account/briefings/${highlights.latestBriefing.id}` : '/account/briefings'} linkLabel={highlights.latestBriefing ? 'Read it' : 'Briefings'}>
                {highlights.latestBriefing ? (
                  <>
                    <b style={{ color: '#0B1F5C' }}>{highlights.latestBriefing.title}</b>
                    <br />
                    {highlights.briefings === 1 ? 'The first letter from James.' : `The latest of ${highlights.briefings} letters from James.`}
                  </>
                ) : tier < 2 ? (
                  'James’s letters to members come with the VIP plan.'
                ) : (
                  'The first briefing is on its way.'
                )}
              </Row>
            </dl>
          )}
        </section>

        <section aria-labelledby="payments-title" className="acct-panel">
          <div style={sx('display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:6px')}>
            <h2 id="payments-title" style={sx(H2)}>
              Recent payments
            </h2>
            {payments.length > 0 && <TextLink to="/account/membership">All payments</TextLink>}
          </div>
          {membership.status === 'loading' && client !== 'error' && <Skeleton count={2} css="height:44px;margin-top:10px" />}
          {membership.status === 'ready' && payments.length === 0 && (
            <p style={sx('margin:8px 0 0;font-size:14px;line-height:1.6;color:#4A5578')}>No payments yet. When the team records a payment for your plan or a gift, it appears here.</p>
          )}
          {payments.length > 0 && (
            <ul style={sx('list-style:none;margin:0;padding:0')}>
              {payments.map((p, i) => (
                <li key={`${p.pledge_id}-${i}`} className="acct-ledger">
                  <span style={sx('color:#4A5578;font-variant-numeric:tabular-nums')}>{dayOf(p.paid_on)}</span>
                  <span style={sx('min-width:0')}>
                    <span style={sx('display:block;font-weight:600;color:#0B1F5C')}>{p.kind === 'donation' ? 'Gift' : PLANS[p.kind].name}</span>
                    <span style={sx('display:block;font-size:13px;color:#4A5578')}>
                      {p.reference}
                      {p.period_end !== p.period_start ? `, ${dayOf(p.period_start)} – ${dayOf(p.period_end)}` : ''}
                    </span>
                  </span>
                  <span style={sx('font-weight:600;color:#0B1F5C;font-variant-numeric:tabular-nums;text-align:right')}>{money(p.amount_cents)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AccountShell>
  );
}

function MembershipFacts({ tier, current, memberNo, since }: Readonly<{ tier: Tier; current: MembershipRow | undefined; memberNo: string | null; since: string | null }>) {
  const { cfg } = useConfig();
  let plan: ReactNode;
  if (tier === 0) plan = <>Free account. {cfg.membership.enabled ? 'Supporter and VIP plans add more.' : 'Paid plans open soon.'}</>;
  else if (current?.paid_through) {
    plan = (
      <>
        {TIER_NAMES[tier]}, {money(current.total_cents)} a month. {rowState(current) === 'ending' ? 'Cancelled, active' : 'Paid'} through {dayOf(current.paid_through)}.
      </>
    );
  } else plan = <>{TIER_NAMES[tier]}.</>;
  return (
    <dl className="acct-facts">
      <dt>Plan</dt>
      <dd>{plan}</dd>
      <dt>Member number</dt>
      <dd style={{ fontVariantNumeric: 'tabular-nums' }}>{memberNo ?? '—'}</dd>
      {since && (
        <>
          <dt>Member since</dt>
          <dd>{new Date(since).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</dd>
        </>
      )}
    </dl>
  );
}

/** One line of "Coming up": what it is, where it stands, and the page that has the rest. */
function Row({ term, to, linkLabel, children }: Readonly<{ term: string; to: string; linkLabel: string; children: ReactNode }>) {
  return (
    <div className="acct-row">
      <dt>{term}</dt>
      <dd>{children}</dd>
      <dd className="acct-row-link">
        <TextLink to={to}>{linkLabel}</TextLink>
      </dd>
    </div>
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
        <span style={sx("font-family:'Oswald',sans-serif;font-size:14px;letter-spacing:0.08em;font-variant-numeric:tabular-nums;white-space:nowrap;flex-shrink:0")}>{memberNo ?? '—'}</span>
      </div>
    </div>
  );
}

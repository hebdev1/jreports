import { useCallback, useEffect, useState } from 'react';
import { EYEBROW, FormAlert, LoadError, Skeleton } from '../../components/ui';
import type { MemberClient } from '../../lib/member/client';
import { tierOf } from '../../lib/plans';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { useMembership } from './data';
import { AccountShell, Button, ClientUnavailable, Notice, RequireMember, TextLink, useMemberClient, useNoIndex } from './ui';

export interface MemberEvent {
  id: string;
  kind: 'premiere' | 'qa' | 'event';
  title: string;
  description: string;
  starts_at: string;
  ends_at: string | null;
  location: string;
  join_url: string;
  rsvp: boolean;
  min_tier: 1 | 2;
}

const KIND_LABEL: Record<MemberEvent['kind'], string> = { premiere: 'Premiere', qa: 'Live Q&A', event: 'Event' };
// A session stays "on now" for three hours when it has no end time.
const LIVE_WINDOW_MS = 3 * 60 * 60 * 1000;

export function eventWhen(e: Pick<MemberEvent, 'starts_at' | 'ends_at'>): string {
  const start = new Date(e.starts_at);
  const day = start.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const time = start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `${day} · ${time}`;
}

export function isOver(e: Pick<MemberEvent, 'starts_at' | 'ends_at'>, now = Date.now()): boolean {
  const end = e.ends_at ? new Date(e.ends_at).getTime() : new Date(e.starts_at).getTime() + LIVE_WINDOW_MS;
  return end < now;
}

export default function Live() {
  useTitle('Live sessions');
  useNoIndex();
  return <RequireMember>{() => <LiveBody />}</RequireMember>;
}

function useEvents(client: MemberClient | null | 'error') {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; events: MemberEvent[]; replied: Set<string> }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    void Promise.all([
      client.from('member_events').select('id, kind, title, description, starts_at, ends_at, location, join_url, rsvp, min_tier').eq('status', 'published').order('starts_at', { ascending: true }),
      client.from('member_event_rsvps').select('event_id'),
    ]).then(([ev, rs]) => {
      if (!alive) return;
      if (ev.error || rs.error) return setState({ status: 'error' });
      setState({ status: 'ready', events: (ev.data ?? []) as MemberEvent[], replied: new Set((rs.data ?? []).map((r: { event_id: string }) => r.event_id)) });
    });
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}

function LiveBody() {
  const client = useMemberClient();
  const membership = useMembership(client);
  const events = useEvents(client);
  const tier = membership.status === 'ready' ? tierOf(membership.rows) : 0;
  const ready = client && client !== 'error' ? client : null;
  const list = events.status === 'ready' ? events.events : [];
  const upcoming = list.filter((e) => !isOver(e));
  const past = list.filter((e) => isOver(e)).reverse().slice(0, 6);

  return (
    <AccountShell title="Live sessions" intro="Premieres, the monthly live Q&A with James and events for members. Join links appear here before each session.">
      <div style={sx('display:flex;flex-direction:column;gap:20px;max-width:860px')}>
        {client === 'error' && <ClientUnavailable />}
        {events.status === 'error' && <LoadError message="We couldn’t load the sessions." onRetry={events.reload} />}
        {(events.status === 'loading' || membership.status === 'loading') && client !== 'error' && <Skeleton count={2} css="height:120px" />}
        {events.status === 'ready' && membership.status !== 'loading' && (
          <>
            {tier === 0 && (
              <Notice>
                Live sessions are a VIP Club benefit (some events are open to Supporters too). <TextLink to="/account/membership?plan=vip">See the plans</TextLink>
              </Notice>
            )}
            {tier === 1 && <Notice>As a Supporter you see the events open to Supporters. VIP members also get the premieres and the monthly Q&amp;A.</Notice>}
            {upcoming.length === 0 && tier > 0 && <p style={sx('margin:0;font-size:15px;color:#4A5578')}>No upcoming sessions yet. New ones appear here as soon as they’re scheduled.</p>}
            {upcoming.map((e) => (
              <EventCard key={e.id} event={e} client={ready!} replied={events.replied.has(e.id)} onChange={events.reload} />
            ))}
            {past.length > 0 && (
              <section aria-labelledby="past-title" style={sx('margin-top:8px')}>
                <h2 id="past-title" style={sx(EYEBROW + ';color:#6B6B6B;margin:0 0 10px')}>
                  Past sessions
                </h2>
                <ul style={sx('list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:14px;color:#4A5578')}>
                  {past.map((e) => (
                    <li key={e.id}>
                      {KIND_LABEL[e.kind]}: <b style={{ color: '#0B1F5C' }}>{e.title}</b> · {eventWhen(e)}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </AccountShell>
  );
}

function EventCard({ event, client, replied, onChange }: Readonly<{ event: MemberEvent; client: MemberClient; replied: boolean; onChange: () => void }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = new Date(event.starts_at).getTime() - Date.now() < 15 * 60 * 1000;
  const started = Date.now() >= new Date(event.starts_at).getTime();

  const toggle = async () => {
    setBusy(true);
    setError(null);
    const user = (await client.auth.getUser()).data.user;
    const res = replied ? await client.from('member_event_rsvps').delete().eq('event_id', event.id) : await client.from('member_event_rsvps').insert({ event_id: event.id, user_id: user?.id });
    setBusy(false);
    if (res.error) return setError('We couldn’t save your reply. Please try again.');
    onChange();
  };

  return (
    <section aria-labelledby={`ev-${event.id}`} className="card-pad" style={sx('background:#FFFFFF;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,0.07);padding:26px;display:flex;flex-direction:column;gap:12px;border-left:4px solid #D21034')}>
      <div style={sx('display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline')}>
        <span style={sx(EYEBROW + ';color:#D21034')}>
          {KIND_LABEL[event.kind]}
          {event.min_tier === 1 ? ' · Supporters & VIP' : ' · VIP'}
        </span>
        <span style={sx('font-size:14px;font-weight:600;color:#0B1F5C')}>{eventWhen(event)}</span>
      </div>
      <h2 id={`ev-${event.id}`} style={sx("margin:0;font-family:'Playfair Display',serif;font-size:24px;font-weight:700;color:#0B1F5C")}>
        {event.title}
      </h2>
      {event.description && <p style={sx('margin:0;font-size:15px;line-height:1.6;color:#4A5578;white-space:pre-line')}>{event.description}</p>}
      {event.location && <p style={sx('margin:0;font-size:14px;color:#4A5578')}>Where: {event.location}</p>}
      <div style={sx('display:flex;gap:12px;flex-wrap:wrap;align-items:center')}>
        {event.join_url ? (
          <a href={event.join_url} target="_blank" rel="noopener noreferrer" className="press h-red" style={{ ...sx('border-radius:999px;padding:13px 22px;font-size:15px;font-weight:600;color:#FFFFFF'), background: live ? '#D21034' : '#0B1F5C' }}>
            {started ? 'Join now' : live ? 'Join (opens soon)' : 'Join link'}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          !event.rsvp && <span style={sx('font-size:14px;color:#6B6B6B')}>The join link will appear here before the session.</span>
        )}
        {event.rsvp && !started && (
          <Button type="button" variant={replied ? 'secondary' : 'primary'} busy={busy} onClick={() => void toggle()} aria-pressed={replied}>
            {replied ? 'You’re on the list · Withdraw' : 'I’d like to attend'}
          </Button>
        )}
      </div>
      {event.rsvp && replied && <p style={sx('margin:0;font-size:13px;color:#0E4D2C')}>James’s team will send you the invitation details.</p>}
      <FormAlert message={error} />
    </section>
  );
}

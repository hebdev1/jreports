import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RichText } from '../../components/RichText';
import { EYEBROW, LoadError, Skeleton } from '../../components/ui';
import { dayOf } from '../../lib/format';
import type { MemberClient } from '../../lib/member/client';
import { tierOf } from '../../lib/plans';
import { isRichDoc, type RichDoc } from '../../lib/richtext';
import { sx } from '../../lib/sx';
import { useTitle } from '../../lib/useTitle';
import { useMembership } from './data';
import { AccountShell, ClientUnavailable, Notice, RequireMember, TextLink, useMemberClient, useNoIndex } from './ui';

interface Briefing {
  id: string;
  title: string;
  summary: string;
  language: string;
  published_at: string | null;
  body?: unknown;
}

function useBriefings(client: MemberClient | null | 'error', id?: string) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; items: Briefing[] }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    let q = client.from('briefings').select(id ? 'id, title, summary, language, published_at, body' : 'id, title, summary, language, published_at').eq('status', 'published').order('published_at', { ascending: false });
    if (id) q = q.eq('id', id);
    void q.limit(100).then(({ data, error }) => {
      if (!alive) return;
      setState(error ? { status: 'error' } : { status: 'ready', items: (data ?? []) as unknown as Briefing[] });
    });
    return () => {
      alive = false;
    };
  }, [client, id, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export default function Briefings() {
  useTitle('The VIP briefing');
  useNoIndex();
  return <RequireMember>{() => <BriefingsBody />}</RequireMember>;
}

function BriefingsBody() {
  const client = useMemberClient();
  const membership = useMembership(client);
  const list = useBriefings(client);
  const tier = membership.status === 'ready' ? tierOf(membership.rows) : 0;
  return (
    <AccountShell title="The VIP briefing" intro="Letters from James for members: what’s behind the stories and what comes next.">
      <div style={sx('display:flex;flex-direction:column;gap:16px;max-width:760px')}>
        {client === 'error' && <ClientUnavailable />}
        {list.status === 'error' && <LoadError message="We couldn’t load the briefings." onRetry={list.retry} />}
        {list.status === 'loading' && client !== 'error' && <Skeleton count={3} css="height:90px" />}
        {list.status === 'ready' && membership.status !== 'loading' && (
          <>
            {tier < 2 && list.items.length === 0 && (
              <Notice>
                The briefing is a VIP Club benefit. <TextLink to="/account/membership?plan=vip">See the plans</TextLink>
              </Notice>
            )}
            {tier === 2 && list.items.length === 0 && <p style={sx('margin:0;font-size:15px;color:#4A5578')}>The first briefing is on its way.</p>}
            <ul style={sx('list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:14px')}>
              {list.items.map((b) => (
                <li key={b.id}>
                  <Link to={`/account/briefings/${b.id}`} className="h-lift" style={sx('display:flex;flex-direction:column;gap:8px;background:#FFFFFF;border-radius:14px;box-shadow:0 2px 12px rgba(0,0,0,0.07);padding:22px 24px;color:#0B1F5C')}>
                    <span style={sx(EYEBROW + ';color:#6B6B6B')}>
                      {b.published_at ? dayOf(b.published_at) : ''} · {b.language}
                    </span>
                    <span style={sx("font-family:'Playfair Display',serif;font-size:22px;font-weight:700")}>{b.title}</span>
                    {b.summary && <span style={sx('font-size:15px;line-height:1.55;color:#4A5578')}>{b.summary}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </AccountShell>
  );
}

export function BriefingPage() {
  useNoIndex();
  const { id = '' } = useParams();
  return <RequireMember>{() => <BriefingBody id={id} />}</RequireMember>;
}

function BriefingBody({ id }: Readonly<{ id: string }>) {
  const client = useMemberClient();
  const one = useBriefings(client, id);
  const b = one.status === 'ready' ? one.items[0] : undefined;
  useTitle(b ? b.title : 'The VIP briefing');
  return (
    <AccountShell title={b?.title ?? 'The VIP briefing'} intro={b?.published_at ? `${dayOf(b.published_at)} · ${b.language}` : undefined}>
      <div style={sx('max-width:760px;display:flex;flex-direction:column;gap:18px')}>
        {client === 'error' && <ClientUnavailable />}
        {one.status === 'loading' && client !== 'error' && <Skeleton count={6} css="height:22px" />}
        {one.status === 'error' && <LoadError message="We couldn’t load this briefing." onRetry={one.retry} />}
        {one.status === 'ready' && !b && <Notice>This briefing isn’t available with your plan, or it no longer exists.</Notice>}
        {b && (isRichDoc(b.body) ? <RichText doc={b.body as RichDoc} /> : <p style={sx('margin:0;font-size:16px;color:#4A5578')}>{b.summary}</p>)}
        <TextLink to="/account/briefings">← All briefings</TextLink>
      </div>
    </AccountShell>
  );
}

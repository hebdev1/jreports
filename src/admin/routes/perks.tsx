import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, Loader2, Mail, Plus, Save, Search, Trash2, Users } from 'lucide-react';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState, ErrorState, Forbidden, LoadingBlock, Page, PageHeader, Panel, StatusBadge, useConfirm, usePageTitle, useUnsavedGuard } from '@/admin/components/common';
import { Button } from '@/admin/components/ui/button';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/admin/components/ui/select';
import { Switch } from '@/admin/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/admin/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/admin/components/ui/tabs';
import { Textarea } from '@/admin/components/ui/textarea';
import { useAuth } from '@/admin/lib/auth';
import { must, toAdminError } from '@/admin/lib/errors';
import { formatDateTime, timeAgo } from '@/admin/lib/format';
import { pgrstLike } from '@/admin/lib/data';
import { sb } from '@/admin/lib/supabase';
import { isRichDoc, type RichDoc } from '@/lib/richtext';

const RichTextEditor = lazy(() => import('@/admin/components/rich-text-editor').then((m) => ({ default: m.RichTextEditor })));

const PLAN_OPTIONS = [
  { value: '2', label: 'VIP members' },
  { value: '1', label: 'Supporters and VIP members' },
];

/** <input type="datetime-local"> value in the browser's time zone, and back. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v: string): string | null => (v ? new Date(v).toISOString() : null);

function Field({ id, label, children, hint }: Readonly<{ id: string; label: string; children: React.ReactNode; hint?: string }>) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

const LIST_PAGE = 25;

/** Search, a tab and the page, kept in the address bar so a list survives a reload or a back. */
function useListState(defaultTab: string) {
  const [params, setParams] = useSearchParams();
  const set = (key: string, value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        if (key !== 'page') p.delete('page');
        return p;
      },
      { replace: true },
    );
  return { q: params.get('q') ?? '', tab: params.get('tab') ?? defaultTab, page: Math.max(1, Number(params.get('page')) || 1), set };
}

function ListToolbar({ tabs, tab, onTab, q, onSearch, placeholder }: Readonly<{ tabs: Array<{ value: string; label: string }>; tab: string; onTab: (v: string) => void; q: string; onSearch: (v: string) => void; placeholder: string }>) {
  const [text, setText] = useState(q);
  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <Tabs value={tab} onValueChange={onTab}>
        <TabsList aria-label="Show">
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <form
        role="search"
        className="relative sm:w-72"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(text.trim());
        }}
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label={placeholder} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== q && onSearch(text.trim())} className="pl-8" />
      </form>
    </div>
  );
}

function ListPager({ page, total, onPage }: Readonly<{ page: number; total: number; onPage: (p: number) => void }>) {
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE));
  if (total <= LIST_PAGE) return <p className="mt-3 text-[12px] text-muted-foreground tabular-nums">{total === 1 ? '1 item' : `${total} items`}</p>;
  return (
    <div className="mt-3 flex items-center justify-between gap-3 text-[12px] text-muted-foreground">
      <span className="tabular-nums">
        {(page - 1) * LIST_PAGE + 1}–{Math.min(page * LIST_PAGE, total)} of {total}
      </span>
      <span className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </span>
    </div>
  );
}

// ============================================================ live sessions

export interface AdminEvent {
  id: string;
  kind: 'premiere' | 'qa' | 'event';
  title: string;
  description: string;
  starts_at: string;
  ends_at: string | null;
  location: string;
  join_url: string;
  rsvp: boolean;
  /** How many members can ask to attend; null = no limit. */
  capacity: number | null;
  min_tier: 1 | 2;
  status: 'draft' | 'published';
  updated_at: string;
}

const KIND_LABEL: Record<AdminEvent['kind'], string> = { premiere: 'Premiere', qa: 'Live Q&A', event: 'Event' };

const UNPUBLISH_TEXT = {
  event: 'Members no longer see it or its join link in their account. It stays here as a draft.',
  briefing: 'Members can no longer read it in their account. It stays here as a draft.',
} as const;

export function EventsPage() {
  usePageTitle('Live sessions');
  const { can } = useAuth();
  const navigate = useNavigate();
  const list = useListState('upcoming');
  const events = useQuery({
    queryKey: ['member-events', list.tab, list.q, list.page],
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const now = new Date().toISOString();
      let query = sb.from('member_events').select('*', { count: 'exact' });
      if (list.tab === 'upcoming') query = query.gte('starts_at', now).order('starts_at', { ascending: true });
      else if (list.tab === 'past') query = query.lt('starts_at', now).order('starts_at', { ascending: false });
      else if (list.tab === 'draft') query = query.eq('status', 'draft').order('starts_at', { ascending: false });
      else query = query.order('starts_at', { ascending: false });
      if (list.q) query = query.ilike('title', pgrstLike(list.q));
      const res = await query.range((list.page - 1) * LIST_PAGE, list.page * LIST_PAGE - 1);
      return { rows: must(res) as AdminEvent[], total: res.count ?? 0 };
    },
  });
  if (!can('view')) return <Forbidden permission="view" />;
  const rows = events.data?.rows ?? [];
  const filtered = list.tab !== 'all' || list.q !== '';
  return (
    <Page width="wide">
      <PageHeader
        title="Live sessions"
        description="Premieres, the monthly live Q&A and events for members. Members see a session, and its join link, in their account only when their plan includes it."
        actions={
          can('edit_content') && (
            <Button asChild>
              <Link to="/admin/live/new">
                <Plus aria-hidden="true" /> New session
              </Link>
            </Button>
          )
        }
      />
      <ListToolbar
        tabs={[
          { value: 'upcoming', label: 'Upcoming' },
          { value: 'past', label: 'Past' },
          { value: 'draft', label: 'Drafts' },
          { value: 'all', label: 'All' },
        ]}
        tab={list.tab}
        onTab={(v) => list.set('tab', v === 'upcoming' ? null : v)}
        q={list.q}
        onSearch={(v) => list.set('q', v || null)}
        placeholder="Search sessions"
      />
      {events.isError ? (
        <ErrorState error={events.error} onRetry={() => void events.refetch()} />
      ) : events.isPending ? (
        <LoadingBlock rows={5} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState icon={CalendarClock} title={list.q ? 'No sessions match' : list.tab === 'upcoming' ? 'Nothing coming up' : 'Nothing here'} description={list.q ? 'Try another word, or look in All.' : list.tab === 'upcoming' ? 'Schedule the next premiere or Q&A: members see it in their account under Live.' : 'Sessions appear here once they match this tab.'} />
        ) : (
          <EmptyState icon={CalendarClock} title="No sessions yet" description="Schedule the next premiere or Q&A: members see it in their account under Live." />
        )
      ) : (
        <>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[40%]">Session</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="hidden md:table-cell">For</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id} className="cursor-pointer" onClick={() => navigate(`/admin/live/${e.id}`)}>
                  <TableCell className="max-w-0">
                    <Link to={`/admin/live/${e.id}`} className="flex min-w-0 flex-col" onClick={(ev) => ev.stopPropagation()}>
                      <span className="truncate font-medium">{e.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {KIND_LABEL[e.kind]}
                        {e.rsvp ? ' · takes replies' : ''}
                        {!e.join_url && e.kind !== 'event' ? ' · no join link yet' : ''}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[13px]">{formatDateTime(e.starts_at)}</TableCell>
                  <TableCell className="hidden text-[13px] text-muted-foreground md:table-cell">{e.min_tier === 1 ? 'Supporters & VIP' : 'VIP'}</TableCell>
                  <TableCell>
                    <StatusBadge status={e.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <ListPager page={list.page} total={events.data?.total ?? 0} onPage={(p) => list.set('page', p > 1 ? String(p) : null)} />
        </>
      )}
    </Page>
  );
}

const emptyEvent = (): Omit<AdminEvent, 'id' | 'updated_at'> => ({ kind: 'premiere', title: '', description: '', starts_at: '', ends_at: null, location: '', join_url: '', rsvp: false, capacity: null, min_tier: 2, status: 'draft' });

export function EventPage() {
  const { id = 'new' } = useParams();
  const isNew = id === 'new';
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const existing = useQuery({
    queryKey: ['member-event', id],
    enabled: !isNew,
    queryFn: async () => must(await sb.from('member_events').select('*').eq('id', id).maybeSingle()) as AdminEvent | null,
  });
  const rsvps = useQuery({
    queryKey: ['member-event-rsvps', id],
    enabled: !isNew && Boolean(existing.data?.rsvp),
    queryFn: async () => must(await sb.rpc('admin_event_rsvps', { p_event: id })) as Array<{ user_id: string; display_name: string; email: string; member_no: string; replied_at: string }>,
  });
  const [form, setForm] = useState(emptyEvent);
  const [loadedFor, setLoadedFor] = useState<string | null>(isNew ? 'new' : null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  useUnsavedGuard(dirty);
  usePageTitle(isNew ? 'New session' : (existing.data?.title ?? 'Session'), true);

  const e = existing.data;
  if (e && loadedFor !== `${e.id}:${e.updated_at}`) {
    setLoadedFor(`${e.id}:${e.updated_at}`);
    setForm({ kind: e.kind, title: e.title, description: e.description, starts_at: e.starts_at, ends_at: e.ends_at, location: e.location, join_url: e.join_url, rsvp: e.rsvp, capacity: e.capacity ?? null, min_tier: e.min_tier, status: e.status });
    setDirty(false);
  }

  if (!can('view')) return <Forbidden permission="view" />;
  if (!isNew && existing.isPending) return <Page width="narrow"><LoadingBlock rows={6} /></Page>;
  if (!isNew && existing.isError) return <Page width="narrow"><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></Page>;
  if (!isNew && !e) return <Page width="narrow"><EmptyState icon={CalendarClock} title="This session doesn’t exist" action={<Button asChild variant="outline"><Link to="/admin/live">Back to Live sessions</Link></Button>} /></Page>;

  const editable = can('edit_content') && (form.status === 'draft' || can('publish'));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };

  const save = async (ev?: FormEvent, status = form.status) => {
    ev?.preventDefault();
    if (!form.title.trim()) return toast.error('Give the session a title.');
    if (!form.starts_at) return toast.error('Choose when it starts.');
    if (form.ends_at && new Date(form.ends_at) <= new Date(form.starts_at)) return toast.error('It must end after it starts.');
    if (form.join_url && !/^https:\/\/\S+$/.test(form.join_url.trim())) return toast.error('Use an https:// join link.');
    setBusy(true);
    try {
      const row = { ...form, title: form.title.trim(), description: form.description.trim(), location: form.location.trim(), join_url: form.join_url.trim(), capacity: form.rsvp ? form.capacity : null, status };
      if (isNew) {
        const created = must(await sb.from('member_events').insert(row).select('id').single()) as { id: string };
        setDirty(false);
        await qc.invalidateQueries({ queryKey: ['member-events'] });
        toast.success(status === 'published' ? 'Session published: members can see it now.' : 'Draft saved.');
        navigate(`/admin/live/${created.id}`, { replace: true });
      } else {
        const res = must(await sb.from('member_events').update(row).eq('id', id).eq('updated_at', e!.updated_at).select('id'));
        if (!res?.length) throw toAdminError({ message: 'conflict' });
        setDirty(false);
        await Promise.all([qc.invalidateQueries({ queryKey: ['member-events'] }), qc.invalidateQueries({ queryKey: ['member-event', id] })]);
        toast.success(status === 'published' ? 'Saved. Members see the change now.' : 'Saved.');
      }
    } catch (err) {
      const x = toAdminError(err);
      toast.error(x.message);
      if (x.kind === 'conflict') void existing.refetch();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({ title: `Delete “${form.title}”?`, description: 'Members no longer see it, and its replies are deleted too.', confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    try {
      must(await sb.from('member_events').delete().eq('id', id).select('id'));
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['member-events'] });
      toast.success('Session deleted.');
      navigate('/admin/live', { replace: true });
    } catch (err) {
      toast.error(toAdminError(err).message);
    }
  };

  return (
    <Page width="narrow">
      <Link to="/admin/live" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Live sessions
      </Link>
      <PageHeader title={isNew ? 'New session' : form.title || 'Session'} meta={!isNew && <StatusBadge status={form.status} />} />
      <form onSubmit={(ev) => void save(ev)} className="grid gap-6">
        <fieldset disabled={!editable || busy} className="grid gap-5 rounded-xl border bg-card p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ev-kind" label="Kind">
              <Select value={form.kind} onValueChange={(v) => set('kind', v as AdminEvent['kind'])}>
                <SelectTrigger id="ev-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="premiere">Premiere</SelectItem>
                  <SelectItem value="qa">Live Q&amp;A</SelectItem>
                  <SelectItem value="event">Event (gala, taping…)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id="ev-plan" label="For">
              <Select value={String(form.min_tier)} onValueChange={(v) => set('min_tier', Number(v) as 1 | 2)}>
                <SelectTrigger id="ev-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAN_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field id="ev-title" label="Title">
            <Input id="ev-title" value={form.title} maxLength={160} onChange={(ev) => set('title', ev.target.value)} required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ev-start" label="Starts" hint="In your time zone. Members see it in theirs.">
              <Input id="ev-start" type="datetime-local" value={toLocalInput(form.starts_at || null)} onChange={(ev) => set('starts_at', fromLocalInput(ev.target.value) ?? '')} required />
            </Field>
            <Field id="ev-end" label="Ends (optional)">
              <Input id="ev-end" type="datetime-local" value={toLocalInput(form.ends_at)} onChange={(ev) => set('ends_at', fromLocalInput(ev.target.value))} />
            </Field>
          </div>
          <Field id="ev-desc" label="Description">
            <Textarea id="ev-desc" rows={4} maxLength={2000} value={form.description} onChange={(ev) => set('description', ev.target.value)} />
          </Field>
          <Field id="ev-url" label="Join link" hint="Zoom, YouTube members-only stream, Google Meet… Only members whose plan includes this session ever receive it.">
            <Input id="ev-url" value={form.join_url} placeholder="https://…" onChange={(ev) => set('join_url', ev.target.value)} />
          </Field>
          <Field id="ev-where" label="Location (in-person events)">
            <Input id="ev-where" value={form.location} maxLength={200} onChange={(ev) => set('location', ev.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div>
              <Label htmlFor="ev-rsvp">Members can ask to attend</Label>
              <p className="text-[12px] text-muted-foreground">For events with limited places: members tap “I’d like to attend” and you see the list below.</p>
            </div>
            <Switch id="ev-rsvp" checked={form.rsvp} onCheckedChange={(v) => set('rsvp', v)} />
          </div>
          {form.rsvp && (
            <Field id="ev-capacity" label="Places" hint="Replies stop once this many members have asked to attend. Leave empty for no limit.">
              <Input
                id="ev-capacity"
                type="number"
                inputMode="numeric"
                min={1}
                max={100000}
                className="sm:w-40"
                value={form.capacity ?? ''}
                onChange={(ev) => {
                  const n = ev.target.value === '' ? null : Math.max(1, Math.min(100000, Math.floor(Number(ev.target.value))));
                  set('capacity', Number.isFinite(n as number) || n === null ? n : null);
                }}
              />
            </Field>
          )}
        </fieldset>
        {can('edit_content') && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant={form.status === 'published' ? 'default' : 'outline'} disabled={busy || !editable}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />} {form.status === 'published' ? 'Save' : 'Save draft'}
            </Button>
            {can('publish') && form.status === 'draft' && (
              <Button type="button" disabled={busy} onClick={() => void save(undefined, 'published')}>
                Publish to members
              </Button>
            )}
            {can('publish') && form.status === 'published' && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void confirm({ title: `Unpublish “${form.title}”?`, description: UNPUBLISH_TEXT.event, confirmLabel: 'Unpublish' }).then((ok) => {
                    if (ok) void save(undefined, 'draft');
                  })
                }
              >
                Unpublish
              </Button>
            )}
            {!isNew && can('delete') && (
              <Button type="button" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => void remove()}>
                <Trash2 aria-hidden="true" /> Delete
              </Button>
            )}
          </div>
        )}
        {!can('publish') && <p className="text-[12px] text-muted-foreground">Editors save drafts; an admin publishes them to members.</p>}
      </form>
      {!isNew && form.rsvp && (
        <Panel className="mt-6" title={`Replies${rsvps.data ? ` (${rsvps.data.length}${form.capacity ? ` of ${form.capacity}` : ''})` : ''}`} description={form.capacity && rsvps.data && rsvps.data.length >= form.capacity ? 'Full: members can no longer ask to attend.' : 'Members who asked to attend.'}>
          {rsvps.isPending ? (
            <LoadingBlock rows={2} />
          ) : rsvps.isError ? (
            <ErrorState error={rsvps.error} onRetry={() => void rsvps.refetch()} compact />
          ) : (rsvps.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No replies yet.</p>
          ) : (
            <>
              <ul className="grid gap-2 text-[13px]">
                {rsvps.data!.map((r) => (
                  <li key={r.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                    <Link to={`/admin/members/${r.user_id}`} className="font-medium underline-offset-4 hover:underline">
                      {r.display_name || r.email} <span className="font-normal text-muted-foreground">{r.member_no}</span>
                    </Link>
                    <span className="flex items-center gap-2 text-muted-foreground">
                      {timeAgo(r.replied_at)}
                      {can('edit_content') && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${r.display_name || r.email}'s reply`}
                          className="text-muted-foreground hover:text-destructive"
                          onClick={async () => {
                            const ok = await confirm({ title: `Remove ${r.display_name || r.email}?`, description: 'Their reply is deleted and the place frees up. Tell them yourself: the site doesn’t send a message.', confirmLabel: 'Remove', destructive: true });
                            if (!ok) return;
                            try {
                              must(await sb.from('member_event_rsvps').delete().eq('event_id', id).eq('user_id', r.user_id).select('event_id'));
                              await rsvps.refetch();
                              toast.success('Reply removed.');
                            } catch (err) {
                              toast.error(toAdminError(err).message);
                            }
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <Button variant="outline" size="sm" className="mt-3" asChild>
                <a href={`mailto:?bcc=${encodeURIComponent(rsvps.data!.map((r) => r.email).join(','))}&subject=${encodeURIComponent(form.title)}`}>
                  <Mail aria-hidden="true" /> Email everyone (Bcc)
                </a>
              </Button>
            </>
          )}
        </Panel>
      )}
    </Page>
  );
}

// ================================================================ briefings

interface AdminBriefing {
  id: string;
  title: string;
  summary: string;
  body: unknown;
  language: 'English' | 'Français' | 'Kreyòl' | 'Español';
  min_tier: 1 | 2;
  status: 'draft' | 'published';
  published_at: string | null;
  updated_at: string;
}

export function BriefingsAdminPage() {
  usePageTitle('Briefings');
  const { can } = useAuth();
  const navigate = useNavigate();
  const state = useListState('all');
  const list = useQuery({
    queryKey: ['briefings', state.tab, state.q, state.page],
    placeholderData: (prev) => prev,
    queryFn: async () => {
      let query = sb.from('briefings').select('id, title, language, min_tier, status, published_at, updated_at', { count: 'exact' }).order('updated_at', { ascending: false });
      if (state.tab === 'published' || state.tab === 'draft') query = query.eq('status', state.tab);
      if (state.q) query = query.ilike('title', pgrstLike(state.q));
      const res = await query.range((state.page - 1) * LIST_PAGE, state.page * LIST_PAGE - 1);
      return { rows: must(res) as AdminBriefing[], total: res.count ?? 0 };
    },
  });
  if (!can('view')) return <Forbidden permission="view" />;
  const rows = list.data?.rows ?? [];
  const filtered = state.tab !== 'all' || state.q !== '';
  return (
    <Page width="wide">
      <PageHeader
        title="Briefings"
        description="The VIP briefing: letters from James that members read in their account. (Emailing them comes later, once email delivery is set up.)"
        actions={
          can('edit_content') && (
            <Button asChild>
              <Link to="/admin/briefings/new">
                <Plus aria-hidden="true" /> New briefing
              </Link>
            </Button>
          )
        }
      />
      <ListToolbar
        tabs={[
          { value: 'all', label: 'All' },
          { value: 'published', label: 'Published' },
          { value: 'draft', label: 'Drafts' },
        ]}
        tab={state.tab}
        onTab={(v) => state.set('tab', v === 'all' ? null : v)}
        q={state.q}
        onSearch={(v) => state.set('q', v || null)}
        placeholder="Search briefings"
      />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <LoadingBlock rows={5} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState icon={Users} title={state.q ? 'No briefings match' : 'Nothing here'} description={state.q ? 'Try another word, or look in All.' : 'Briefings appear here once they match this tab.'} />
        ) : (
          <EmptyState icon={Users} title="No briefings yet" description="Write the first letter: VIP members read it in their account under Briefings." />
        )
      ) : (
        <>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[50%]">Briefing</TableHead>
                <TableHead>Language</TableHead>
                <TableHead className="hidden md:table-cell">Published</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id} className="cursor-pointer" onClick={() => navigate(`/admin/briefings/${b.id}`)}>
                  <TableCell className="font-medium">
                    <Link to={`/admin/briefings/${b.id}`} onClick={(ev) => ev.stopPropagation()}>
                      {b.title}
                    </Link>
                  </TableCell>
                  <TableCell className="text-[13px]">{b.language}</TableCell>
                  <TableCell className="hidden text-[13px] text-muted-foreground md:table-cell">{b.published_at ? formatDateTime(b.published_at) : '—'}</TableCell>
                  <TableCell>
                    <StatusBadge status={b.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <ListPager page={state.page} total={list.data?.total ?? 0} onPage={(p) => state.set('page', p > 1 ? String(p) : null)} />
        </>
      )}
    </Page>
  );
}

const emptyBriefing = (): Omit<AdminBriefing, 'id' | 'updated_at' | 'published_at'> => ({ title: '', summary: '', body: null, language: 'English', min_tier: 2, status: 'draft' });

export function BriefingAdminPage() {
  const { id = 'new' } = useParams();
  const isNew = id === 'new';
  const { can } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const existing = useQuery({
    queryKey: ['briefing', id],
    enabled: !isNew,
    queryFn: async () => must(await sb.from('briefings').select('*').eq('id', id).maybeSingle()) as AdminBriefing | null,
  });
  const [form, setForm] = useState(emptyBriefing);
  const [loadedFor, setLoadedFor] = useState<string | null>(isNew ? 'new' : null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  useUnsavedGuard(dirty);
  usePageTitle(isNew ? 'New briefing' : (existing.data?.title ?? 'Briefing'), true);

  const b = existing.data;
  if (b && loadedFor !== `${b.id}:${b.updated_at}`) {
    setLoadedFor(`${b.id}:${b.updated_at}`);
    setForm({ title: b.title, summary: b.summary, body: b.body, language: b.language, min_tier: b.min_tier, status: b.status });
    setDirty(false);
  }

  if (!can('view')) return <Forbidden permission="view" />;
  if (!isNew && existing.isPending) return <Page width="narrow"><LoadingBlock rows={8} /></Page>;
  if (!isNew && existing.isError) return <Page width="narrow"><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></Page>;
  if (!isNew && !b) return <Page width="narrow"><EmptyState icon={Users} title="This briefing doesn’t exist" action={<Button asChild variant="outline"><Link to="/admin/briefings">Back to Briefings</Link></Button>} /></Page>;

  const editable = can('edit_content') && (form.status === 'draft' || can('publish'));
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };

  const save = async (ev?: FormEvent, status = form.status) => {
    ev?.preventDefault();
    if (!form.title.trim()) return toast.error('Give the briefing a title.');
    // A published letter has no separate draft: saving changes what members read at once, so ask first.
    if (!isNew && b?.status === 'published' && status === 'published') {
      const ok = await confirm({ title: 'Change the published letter?', description: 'Members who open it see the new version right away. To work on it quietly, unpublish it first and publish again when it’s ready.', confirmLabel: 'Save changes' });
      if (!ok) return;
    }
    if (form.body !== null && !isRichDoc(form.body)) return toast.error('The letter couldn’t be read. Reload and try again.');
    setBusy(true);
    try {
      const row = { title: form.title.trim(), summary: form.summary.trim(), body: form.body, language: form.language, min_tier: form.min_tier, status };
      if (isNew) {
        const created = must(await sb.from('briefings').insert(row).select('id').single()) as { id: string };
        setDirty(false);
        await qc.invalidateQueries({ queryKey: ['briefings'] });
        toast.success(status === 'published' ? 'Published: members can read it now.' : 'Draft saved.');
        navigate(`/admin/briefings/${created.id}`, { replace: true });
      } else {
        const res = must(await sb.from('briefings').update(row).eq('id', id).eq('updated_at', b!.updated_at).select('id'));
        if (!res?.length) throw toAdminError({ message: 'conflict' });
        setDirty(false);
        await Promise.all([qc.invalidateQueries({ queryKey: ['briefings'] }), qc.invalidateQueries({ queryKey: ['briefing', id] })]);
        toast.success('Saved.');
      }
    } catch (err) {
      const x = toAdminError(err);
      toast.error(x.message);
      if (x.kind === 'conflict') void existing.refetch();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({ title: `Delete “${form.title}”?`, description: 'Members can no longer read it. This can’t be undone.', confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    try {
      must(await sb.from('briefings').delete().eq('id', id).select('id'));
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ['briefings'] });
      toast.success('Briefing deleted.');
      navigate('/admin/briefings', { replace: true });
    } catch (err) {
      toast.error(toAdminError(err).message);
    }
  };

  return (
    <Page width="narrow">
      <Link to="/admin/briefings" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Briefings
      </Link>
      <PageHeader title={isNew ? 'New briefing' : form.title || 'Briefing'} meta={!isNew && <StatusBadge status={form.status} />} />
      <form onSubmit={(ev) => void save(ev)} className="grid gap-6">
        <fieldset disabled={!editable || busy} className="grid gap-5 rounded-xl border bg-card p-5">
          <Field id="br-title" label="Title">
            <Input id="br-title" value={form.title} maxLength={200} onChange={(ev) => set('title', ev.target.value)} required />
          </Field>
          <Field id="br-summary" label="Summary" hint="One or two sentences shown in the list.">
            <Textarea id="br-summary" rows={2} maxLength={400} value={form.summary} onChange={(ev) => set('summary', ev.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="br-lang" label="Language">
              <Select value={form.language} onValueChange={(v) => set('language', v as AdminBriefing['language'])}>
                <SelectTrigger id="br-lang">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(['English', 'Français', 'Kreyòl', 'Español'] as const).map((l) => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="br-plan" label="For">
              <Select value={String(form.min_tier)} onValueChange={(v) => set('min_tier', Number(v) as 1 | 2)}>
                <SelectTrigger id="br-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAN_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Letter</span>
            <Suspense fallback={<div role="status" aria-label="Loading the editor" className="h-[440px] animate-pulse rounded-lg border bg-muted" />}>
              <RichTextEditor label="Letter text" value={(isRichDoc(form.body) ? form.body : null) as RichDoc | null} onChange={(v) => set('body', v)} disabled={!editable || busy} />
            </Suspense>
          </div>
        </fieldset>
        {can('edit_content') && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant={form.status === 'published' ? 'default' : 'outline'} disabled={busy || !editable}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />} {form.status === 'published' ? 'Save' : 'Save draft'}
            </Button>
            {can('publish') && form.status === 'draft' && (
              <Button type="button" disabled={busy} onClick={() => void save(undefined, 'published')}>
                Publish to members
              </Button>
            )}
            {can('publish') && form.status === 'published' && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void confirm({ title: `Unpublish “${form.title}”?`, description: UNPUBLISH_TEXT.briefing, confirmLabel: 'Unpublish' }).then((ok) => {
                    if (ok) void save(undefined, 'draft');
                  })
                }
              >
                Unpublish
              </Button>
            )}
            {!isNew && can('delete') && (
              <Button type="button" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => void remove()}>
                <Trash2 aria-hidden="true" /> Delete
              </Button>
            )}
          </div>
        )}
        {!can('publish') && <p className="text-[12px] text-muted-foreground">Editors save drafts; an admin publishes them to members.</p>}
        {can('publish') && form.status === 'published' && <p className="text-[12px] text-muted-foreground">This letter is published: saving changes it for members right away. The editor shows it the way members read it.</p>}
      </form>
    </Page>
  );
}

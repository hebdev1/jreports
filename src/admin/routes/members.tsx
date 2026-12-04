import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Download, Loader2, Plus, Search, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { EmptyState, ErrorState, Forbidden, LoadingBlock, Page, PageHeader, Panel, StatusBadge, usePageTitle } from '@/admin/components/common';
import { Badge } from '@/admin/components/ui/badge';
import { Button } from '@/admin/components/ui/button';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import { Switch } from '@/admin/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/admin/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/admin/components/ui/tabs';
import { useAuth } from '@/admin/lib/auth';
import { downloadCsv, toCsv } from '@/admin/lib/data';
import { must, toAdminError } from '@/admin/lib/errors';
import { formatDate, formatDateTime, formatMoney, timeAgo } from '@/admin/lib/format';
import { sb } from '@/admin/lib/supabase';
import { cn } from '@/admin/lib/utils';
import { pledgePath, pledgeState, planName, type PledgeRowKind } from './supporters';

interface MemberRow {
  user_id: string;
  member_no: string;
  display_name: string;
  email: string;
  email_confirmed: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  tier: 0 | 1 | 2;
  paid_through: string | null;
  on_team: boolean;
  total: number;
}

interface MemberDetail {
  user_id: string;
  member_no: string;
  display_name: string;
  credit_name: string;
  show_in_credits: boolean;
  /** Set by the team: never shown in the public credits. */
  credits_blocked?: boolean;
  email: string;
  email_confirmed: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  team_role: string | null;
  pledges: Array<{ id: string; reference: string; kind: PledgeRowKind; frequency: 'monthly' | 'once'; total_cents: number; method: string; status: 'pending_payment' | 'paid' | 'cancelled'; source: string; created_at: string; paid_through: string | null }>;
}

const PAGE_SIZE = 25;
export const TIER_LABELS = ['Free', 'Supporter', 'VIP'] as const;

function TierBadge({ tier }: Readonly<{ tier: number }>) {
  return (
    <Badge variant="outline" className={cn('rounded-full px-2 py-0 text-[11px] font-semibold', tier === 2 ? 'border-transparent bg-primary text-primary-foreground' : tier === 1 ? 'border-transparent bg-info-soft text-info' : 'text-muted-foreground')}>
      {TIER_LABELS[tier] ?? 'Free'}
    </Badge>
  );
}

export function MembersPage() {
  usePageTitle('Members');
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const planParam = params.get('plan');
  // null = every plan; 0 Free, 1 Supporter, 2 VIP (the plan given by paid time left).
  const tier = planParam === 'free' ? 0 : planParam === 'supporter' ? 1 : planParam === 'vip' ? 2 : null;
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') === search) return;
      const next = new URLSearchParams(params);
      if (search) next.set('q', search);
      else next.delete('q');
      next.delete('page');
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(t);
    // Only the typed text should trigger this.
  }, [search]);

  const list = useQuery({
    queryKey: ['members', q, page, tier],
    queryFn: async () => must(await sb.rpc('admin_member_list', { p_search: q, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE, ...(tier === null ? {} : { p_tier: tier }) })) as MemberRow[],
    placeholderData: (prev) => prev,
    enabled: can('view'),
  });

  if (!can('view')) return <Forbidden permission="view" />;

  const rows = list.data ?? [];
  const count = rows[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  // Every member matching the search, 200 at a time (the most the list function returns per call).
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all: MemberRow[] = [];
      for (let offset = 0; ; offset += 200) {
        const chunk = must(await sb.rpc('admin_member_list', { p_search: q, p_limit: 200, p_offset: offset, ...(tier === null ? {} : { p_tier: tier }) })) as MemberRow[];
        all.push(...chunk);
        if (chunk.length < 200 || all.length >= (chunk[0]?.total ?? 0)) break;
      }
      const rows = all.map((m) => ({ ...m, plan: TIER_LABELS[m.tier] ?? 'Free', email_confirmed: m.email_confirmed ? 'Yes' : 'No', on_team: m.on_team ? 'Yes' : 'No' }));
      downloadCsv(
        `members-${new Date().toISOString().slice(0, 10)}.csv`,
        toCsv(rows, [
          { key: 'member_no', label: 'Member number' },
          { key: 'display_name', label: 'Name' },
          { key: 'email', label: 'Email' },
          { key: 'email_confirmed', label: 'Email confirmed' },
          { key: 'plan', label: 'Plan' },
          { key: 'paid_through', label: 'Paid through' },
          { key: 'created_at', label: 'Joined' },
          { key: 'last_sign_in_at', label: 'Last sign-in' },
          { key: 'on_team', label: 'Team' },
        ]),
      );
      toast.success(`Exported ${rows.length} member${rows.length === 1 ? '' : 's'}`);
    } catch (err) {
      toast.error(toAdminError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const setPage = (n: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(n));
    setParams(next, { replace: true });
  };

  return (
    <Page width="wide">
      <PageHeader
        title="Members"
        description="Accounts created on the website. A plan (Supporter or VIP) comes from a membership with paid time left; record payments in Memberships."
        actions={
          <>
          {can('export') && (
            <Button variant="outline" onClick={() => void exportCsv()} disabled={exporting || count === 0}>
              {exporting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />} Export CSV
            </Button>
          )}
          <Button
            variant="outline"
            onClick={async () => {
              const { data, error } = await sb.rpc('vip_credits');
              if (error) return toast.error('The credits list couldn’t be loaded.');
              const names = ((data ?? []) as Array<{ name: string }>).map((r) => r.name);
              if (names.length === 0) return toast.info('No VIP member has chosen to be in the credits yet.');
              await navigator.clipboard.writeText(names.join('\n')).then(
                () => toast.success(`${names.length} name${names.length === 1 ? '' : 's'} copied for the episode credits.`),
                () => toast.error('Couldn’t copy.'),
              );
            }}
          >
            <Copy aria-hidden="true" /> Copy VIP credits
          </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={planParam ?? 'all'}
          onValueChange={(v) => {
            const next = new URLSearchParams(params);
            if (v === 'all') next.delete('plan');
            else next.set('plan', v);
            next.delete('page');
            setParams(next, { replace: true });
          }}
        >
          <TabsList aria-label="Plan">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="vip">VIP</TabsTrigger>
            <TabsTrigger value="supporter">Supporter</TabsTrigger>
            <TabsTrigger value="free">Free</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or member number" aria-label="Search members" className="pl-8" />
        </div>
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <LoadingBlock rows={6} />
      ) : rows.length === 0 ? (
        <EmptyState icon={UserRound} title={q || tier !== null ? 'Nothing matches' : 'No member accounts yet'} description={q || tier !== null ? 'Try another search or plan.' : 'Accounts appear here once people sign up on the website.'} />
      ) : (
        <div className={cn('overflow-hidden rounded-xl border bg-card', list.isFetching && 'opacity-70')}>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[38%]">Member</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="hidden md:table-cell">Paid through</TableHead>
                <TableHead className="hidden sm:table-cell">Joined</TableHead>
                <TableHead className="hidden lg:table-cell">Last sign-in</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.user_id} className="cursor-pointer" onClick={() => navigate(`/admin/members/${m.user_id}`)}>
                  <TableCell className="max-w-0">
                    <Link to={`/admin/members/${m.user_id}`} className="flex min-w-0 flex-col focus-visible:outline-none" onClick={(e) => e.stopPropagation()}>
                      <span className="truncate font-medium">
                        {m.display_name || m.email}
                        {m.on_team && <span className="ml-2 text-[11px] font-normal text-muted-foreground">Team</span>}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {m.member_no}
                        {m.display_name ? ` · ${m.email}` : ''}
                        {!m.email_confirmed && ' · email not confirmed'}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <TierBadge tier={m.tier} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{formatDate(m.paid_through)}</TableCell>
                  <TableCell className="hidden text-[13px] text-muted-foreground sm:table-cell" title={formatDateTime(m.created_at)}>
                    {timeAgo(m.created_at)}
                  </TableCell>
                  <TableCell className="hidden text-[13px] text-muted-foreground lg:table-cell">{m.last_sign_in_at ? timeAgo(m.last_sign_in_at) : 'Never'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-[13px] text-muted-foreground">
            <span aria-live="polite">{`Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, count)} of ${count}`}</span>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="px-2 tabular-nums">
                {page} / {pages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

export function MemberPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const detail = useQuery({
    queryKey: ['member', id],
    queryFn: async () => must(await sb.rpc('admin_member_detail', { p_user: id })) as MemberDetail | null,
    enabled: can('view'),
  });
  const m = detail.data ?? null;
  usePageTitle(m ? m.display_name || m.email : 'Member', true);

  if (!can('view')) return <Forbidden permission="view" />;
  if (detail.isPending) return <Page width="wide"><LoadingBlock rows={6} /></Page>;
  if (detail.isError) return <Page width="wide"><ErrorState error={detail.error} onRetry={() => void detail.refetch()} /></Page>;
  if (!m) {
    return (
      <Page width="narrow">
        <EmptyState icon={UserRound} title="This account doesn’t exist" description="It may have been deleted by its owner." action={<Button asChild variant="outline"><Link to="/admin/members">Back to Members</Link></Button>} />
      </Page>
    );
  }

  const now = Date.now();
  const active = m.pledges.filter((p) => p.kind !== 'donation' && (p.status === 'paid' || p.status === 'cancelled') && p.paid_through && new Date(p.paid_through).getTime() > now);
  const tier = active.some((p) => p.kind === 'vip') ? 2 : active.length ? 1 : 0;
  const facts: Array<[string, React.ReactNode]> = [
    ['Member number', <span key="no" className="font-mono">{m.member_no}</span>],
    ['Email', <a key="e" href={`mailto:${m.email}`} className="break-all underline underline-offset-4">{m.email}</a>],
    ['Email confirmed', m.email_confirmed ? 'Yes' : 'Not yet'],
    ['Joined', formatDateTime(m.created_at)],
    ['Last sign-in', m.last_sign_in_at ? formatDateTime(m.last_sign_in_at) : 'Never'],
    ...(m.team_role ? ([['Team role', m.team_role]] as Array<[string, React.ReactNode]>) : []),
  ];

  return (
    <Page width="wide">
      <Link to="/admin/members" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Members
      </Link>
      <PageHeader title={m.display_name || m.email} description="Member account" meta={<TierBadge tier={tier} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Panel
          title="Memberships and gifts"
          description="Open one to record payments or change its status."
          actions={
            can('manage_pledges') && (
              <Button variant="outline" size="sm" asChild>
                <Link to={`/admin/memberships?new=1&user=${encodeURIComponent(m.user_id)}`}>
                  <Plus aria-hidden="true" /> Record a membership
                </Link>
              </Button>
            )
          }
        >
          {m.pledges.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet. A free account.</p>
          ) : (
            <ul className="grid gap-2 text-[13px]">
              {m.pledges.map((p) => (
                <li key={p.id}>
                  <Link to={pledgePath(p)} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 hover:border-ring/50">
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {planName(p.kind)}
                        {p.kind === 'donation' && p.frequency === 'monthly' ? ' · monthly' : ''}
                      </span>
                      <span className="text-muted-foreground">
                        <span className="font-mono">{p.reference}</span> · {formatMoney(p.total_cents)}
                        {p.frequency === 'monthly' ? ' / month' : ''}
                        {p.paid_through && p.frequency === 'monthly' ? ` · paid through ${formatDate(p.paid_through)}` : ''}
                        {p.source === 'stripe' ? ' · Stripe' : ''}
                      </span>
                    </span>
                    <StatusBadge status={pledgeState(p, now)} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Account">
          <dl className="grid gap-x-4 gap-y-2.5 text-[13px] sm:grid-cols-[130px_1fr] lg:grid-cols-1">
            {facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-[12px] text-muted-foreground">Members change their own name, email and password from their account page. Deleting an account is theirs to do.</p>
        </Panel>
      </div>
      <div className="mt-6 max-w-2xl">
        <CreditsPanel member={m} vip={tier === 2} />
      </div>
    </Page>
  );
}

/**
 * The name VIP members show in the public credits on episode pages. The member
 * chooses it; the team can correct it or hide it (a hidden name stays hidden
 * even if the member turns "thank me" back on).
 */
function CreditsPanel({ member, vip }: Readonly<{ member: MemberDetail; vip: boolean }>) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState(member.credit_name);
  const [blocked, setBlocked] = useState(Boolean(member.credits_blocked));
  const [busy, setBusy] = useState(false);
  const editable = can('edit_content');
  const shown = member.show_in_credits && !blocked && vip ? name.trim() || member.display_name : '';
  const dirty = name !== member.credit_name || blocked !== Boolean(member.credits_blocked);

  const save = async () => {
    setBusy(true);
    try {
      must(await sb.rpc('admin_set_member_credit', { p_user: member.user_id, p_credit_name: name.trim(), p_blocked: blocked }));
      await Promise.all([qc.invalidateQueries({ queryKey: ['member', member.user_id] })]);
      toast.success(blocked ? 'Hidden from the VIP credits.' : 'Credits name saved.');
    } catch (err) {
      toast.error(toAdminError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Name in the VIP credits" description="Active VIP members who choose it are thanked by name on every episode page.">
      <dl className="mb-4 grid gap-x-4 gap-y-2 text-[13px] sm:grid-cols-[160px_1fr]">
        <dt className="text-muted-foreground">Member’s choice</dt>
        <dd>{member.show_in_credits ? 'Thank me by name' : 'Don’t show my name'}</dd>
        <dt className="text-muted-foreground">Shown on the site as</dt>
        <dd>{shown ? <strong>{shown}</strong> : <span className="text-muted-foreground">{!vip ? 'Nothing: only active VIP members are listed' : blocked ? 'Nothing: hidden by the team' : 'Nothing'}</span>}</dd>
      </dl>
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="credit-name">Name for the credits</Label>
          <Input id="credit-name" value={name} maxLength={80} disabled={!editable || busy} placeholder={member.display_name || 'Their account name is used when empty'} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <div>
            <Label htmlFor="credit-blocked">Hide from the credits</Label>
            <p className="text-[12px] text-muted-foreground">For a name that shouldn’t appear publicly. The member’s own setting doesn’t override it.</p>
          </div>
          <Switch id="credit-blocked" checked={blocked} disabled={!editable || busy} onCheckedChange={setBlocked} />
        </div>
        {editable && (
          <Button className="justify-self-start" disabled={!dirty || busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />} Save
          </Button>
        )}
      </div>
    </Panel>
  );
}

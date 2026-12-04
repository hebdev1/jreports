import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, Copy, Crown, Download, HandHeart, Loader2, Mail, Pencil, Plus, RotateCcw, Search, Trash2, UserRound, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState, ErrorState, Forbidden, LoadingBlock, Page, PageHeader, Panel, StatusBadge, STATUS_LABELS, useConfirm, usePageTitle, useUnsavedGuard } from '@/admin/components/common';
import { Button } from '@/admin/components/ui/button';
import { Input } from '@/admin/components/ui/input';
import { Label } from '@/admin/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/admin/components/ui/select';
import { Skeleton } from '@/admin/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/admin/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/admin/components/ui/tabs';
import { Textarea } from '@/admin/components/ui/textarea';
import { useAuth } from '@/admin/lib/auth';
import { downloadCsv, pgrstExact, pgrstLike, toCsv, useList } from '@/admin/lib/data';
import { AdminError, must, toAdminError } from '@/admin/lib/errors';
import { formatDate, formatDateTime, formatMoney, timeAgo } from '@/admin/lib/format';
import { sb } from '@/admin/lib/supabase';
import { cn } from '@/admin/lib/utils';
import { RANGES, rangeBounds, type RangeKey } from './overview';
import { EditPledgeDialog, NewPledgeDialog, pledgeFormError } from './pledge-forms';

/** The two Supporters pages: memberships (Supporter + VIP plans) and donations. */
export type PledgeKind = 'membership' | 'donation';
export type PledgeRowKind = 'supporter' | 'vip' | 'donation';

export interface Pledge {
  id: string;
  reference: string;
  kind: PledgeRowKind;
  frequency: 'monthly' | 'once';
  amount_cents: number;
  cover_fees: boolean;
  total_cents: number;
  method: string;
  tier: string | null;
  full_name: string;
  email: string;
  status: 'pending_payment' | 'paid' | 'cancelled';
  notes: string;
  created_at: string;
  updated_at: string | null;
  paid_at: string | null;
  user_id: string | null;
  source: 'manual' | 'stripe';
  paid_through: string | null;
  cancel_requested_at: string | null;
}

export interface PledgeSummary {
  period: { pledges: number; pledged_cents: number; paid: number; paid_cents: number };
  status: { pending_payment: number; paid: number; cancelled: number };
  pending_cents: number;
  renewal_due: number;
  monthly_active: { count: number; people: number; cents: number };
  one_time_paid: { count: number; cents: number };
  by_method: Record<string, number>;
  by_tier: Record<string, number>;
}

interface Payment {
  id: string;
  amount_cents: number;
  period_start: string;
  period_end: string;
  source: 'manual' | 'stripe';
  method: string;
  note: string;
  created_at: string;
  voided_at: string | null;
  void_reason: string;
}

const STATUSES = ['pending_payment', 'paid', 'cancelled'] as const;
const METHODS = ['Card', 'PayPal', 'Apple Pay', 'Google Pay', 'Cash App', 'Zelle'];
const PAGE_SIZE = 25;
const PLAN_KINDS = ['supporter', 'vip'] as const;

const KINDS: Record<PledgeKind, { title: string; singular: string; path: string; icon: LucideIcon; description: string }> = {
  membership: {
    title: 'Memberships',
    singular: 'Membership',
    path: '/admin/memberships',
    icon: Crown,
    description: 'Supporter ($5 a month) and VIP Club ($45.99 a month) plans. Record each payment when it arrives: every payment adds one month of access, shown as “Paid through”. Card payments through Stripe are recorded automatically.',
  },
  donation: {
    title: 'Donations',
    singular: 'Donation',
    path: '/admin/donations',
    icon: HandHeart,
    description: 'Gifts from the Support page, one-time or monthly. Record a payment once the money has arrived.',
  },
};

export const pageKindOf = (k: PledgeRowKind): PledgeKind => (k === 'donation' ? 'donation' : 'membership');
export const pledgePath = (p: Pick<Pledge, 'id' | 'kind'>) => `${KINDS[pageKindOf(p.kind)].path}/${p.id}`;
export const planName = (k: PledgeRowKind) => (k === 'vip' ? 'VIP Club' : k === 'supporter' ? 'Supporter' : 'Donation');
export const pledgeAmount = (p: Pick<Pledge, 'total_cents' | 'frequency'>) => `${formatMoney(p.total_cents)}${p.frequency === 'monthly' ? ' / month' : ''}`;
export const supporterName = (p: Pick<Pledge, 'full_name' | 'email'>) => p.full_name.trim() || p.email;

/**
 * What a monthly pledge means today: awaiting its first payment, active,
 * due for renewal (paid time has run out), cancelled but still active until
 * the end of the paid time, or over.
 */
export function pledgeState(p: Pick<Pledge, 'status' | 'frequency' | 'paid_through'>, now = Date.now()): string {
  if (p.frequency !== 'monthly' || p.status === 'pending_payment') return p.status;
  const live = p.paid_through !== null && new Date(p.paid_through).getTime() > now;
  if (p.status === 'paid') return live ? 'active' : 'renewal_due';
  return live ? 'ending' : 'cancelled';
}

/** A ready-to-edit email to the supporter; it opens in the team member's own mail app. */
export function followUpMail(p: Pledge, now = Date.now()): string {
  const first = p.full_name.trim().split(/\s+/)[0] || 'there';
  const plan = p.kind === 'vip' ? 'James Reports VIP Club membership' : p.kind === 'supporter' ? 'James Reports Supporter membership' : null;
  const subject = plan ? `Your ${plan} (${p.reference})` : `Thank you for your gift to James Reports (${p.reference})`;
  const what = plan ? `joining as a James Reports ${planName(p.kind)} member (${pledgeAmount(p)})` : `your ${p.frequency === 'monthly' ? 'monthly ' : ''}gift of ${pledgeAmount(p)}`;
  const state = pledgeState(p, now);
  const body = [
    `Hi ${first},`,
    '',
    `Thank you for ${what}. Your reference is ${p.reference}.`,
    p.status === 'pending_payment' ? `You chose to pay by ${p.method}. Here is how to complete your payment:\n\n[payment details]` : '',
    state === 'renewal_due' ? `Your membership was paid through ${formatDate(p.paid_through)}. To keep it going, here is how to pay for the next month (${pledgeAmount(p)}) by ${p.method}:\n\n[payment details]` : '',
    '',
    'James Reports',
  ]
    .filter((l, i, all) => !(l === '' && all[i - 1] === ''))
    .join('\n');
  return `mailto:${p.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function usePledgeSummary(kind: PledgeKind, from: Date, to: Date) {
  return useQuery({
    queryKey: ['pledge-summary', kind, from.toISOString(), to.toISOString()],
    queryFn: async () => must(await sb.rpc('admin_pledge_summary', { p_kind: kind, p_from: from.toISOString(), p_to: to.toISOString() })) as PledgeSummary,
  });
}

function Stat({ label, value, note, loading, tone }: Readonly<{ label: string; value: string; note?: ReactNode; loading: boolean; tone?: 'warning' | 'success' }>) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-[0_1px_2px_rgba(11,31,92,0.04)]">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-20" />
      ) : (
        <p className={cn('mt-2 font-display text-[28px] leading-none tracking-tight tabular-nums', tone === 'warning' && 'text-warning', tone === 'success' && 'text-success')}>{value}</p>
      )}
      {note && !loading && <p className="mt-1.5 text-[12px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function Bars({ title, data, labels, empty }: Readonly<{ title: string; data: Record<string, number> | undefined; labels?: Record<string, string>; empty: string }>) {
  const entries = Object.entries(data ?? {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return (
    <Panel title={title}>
      {!data ? (
        <LoadingBlock rows={3} />
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="grid gap-2.5">
          {entries.map(([k, n]) => (
            <li key={k} className="grid grid-cols-[110px_1fr_auto] items-center gap-3 text-[13px]">
              <span className="truncate">{labels?.[k] ?? k}</span>
              <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(n / max) * 100}%` }} />
              </span>
              <span className="tabular-nums text-muted-foreground">{n}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ================================================================== list

export function SupportersPage({ kind }: Readonly<{ kind: PledgeKind }>) {
  const meta = KINDS[kind];
  usePageTitle(meta.title);
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [exporting, setExporting] = useState(false);
  const range = (RANGES.some((r) => r.key === params.get('range')) ? params.get('range') : '30d') as RangeKey;
  const { from, to } = useMemo(() => rangeBounds(range), [range]);
  const rangeLabel = range === 'all' ? 'all time' : `the last ${RANGES.find((r) => r.key === range)!.label}`;
  const status = params.get('status') ?? 'all';
  const frequency = params.get('frequency') ?? 'all';
  const method = params.get('method') ?? 'all';
  const plan = params.get('plan') ?? 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const summary = usePledgeSummary(kind, from, to);
  const s = summary.data;
  const memberships = kind === 'membership';

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v && v !== 'all') next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const t = setTimeout(() => (params.get('q') ?? '') !== search && setParam('q', search || null), 300);
    return () => clearTimeout(t);
    // Only the typed text should trigger this.
  }, [search]);

  const kindFilter: string | readonly string[] = memberships ? (plan === 'supporter' || plan === 'vip' ? plan : PLAN_KINDS) : 'donation';
  const filters = { kind: kindFilter, status: status === 'all' ? undefined : status, frequency: !memberships && frequency !== 'all' ? frequency : undefined, method: method === 'all' ? undefined : method };
  const rows = useList<Pledge>({
    table: 'support_pledges',
    select: '*',
    page,
    pageSize: PAGE_SIZE,
    search: params.get('q') ?? '',
    searchColumns: ['email', 'full_name', 'reference'],
    filters,
    sort: { column: 'created_at', ascending: false },
  });

  if (!can('view')) return <Forbidden permission="view" />;

  const exportCsv = async () => {
    setExporting(true);
    try {
      let q = sb.from('support_pledges').select('*').order('created_at', { ascending: false }).limit(5000);
      for (const [k, v] of Object.entries(filters)) {
        if (typeof v === 'string' && v) q = q.eq(k, v);
        else if (Array.isArray(v)) q = q.in(k, v as string[]);
      }
      const term = params.get('q')?.trim();
      if (term) q = q.or(['email', 'full_name', 'reference'].map((c) => `${c}.ilike.${pgrstLike(term)}`).join(','));
      const data = must(await q) as Pledge[];
      downloadCsv(
        `${memberships ? 'memberships' : 'donations'}-${new Date().toISOString().slice(0, 10)}.csv`,
        toCsv(
          data.map((p) => ({ ...p, plan: planName(p.kind), amount: (p.amount_cents / 100).toFixed(2), total: (p.total_cents / 100).toFixed(2) })),
          [
            { key: 'reference', label: 'Reference' }, { key: 'plan', label: 'Plan' }, { key: 'created_at', label: 'Received' }, { key: 'status', label: 'Status' }, { key: 'paid_at', label: 'First payment' },
            { key: 'paid_through', label: 'Paid through' }, { key: 'full_name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'frequency', label: 'Frequency' },
            { key: 'amount', label: 'Amount (USD)' }, { key: 'cover_fees', label: 'Covers fees' }, { key: 'total', label: 'Total (USD)' }, { key: 'method', label: 'Method' },
            { key: 'source', label: 'Source' }, { key: 'notes', label: 'Notes' },
          ],
        ),
      );
      toast.success(`Exported ${data.length} row${data.length === 1 ? '' : 's'}`);
    } catch (err) {
      toast.error(toAdminError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const data = rows.data?.rows ?? [];
  const count = rows.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const filtered = Boolean(params.get('q')) || status !== 'all' || frequency !== 'all' || method !== 'all' || plan !== 'all';

  return (
    <Page width="wide">
      <PageHeader
        title={meta.title}
        description={meta.description}
        actions={
          <>
            <Tabs value={range} onValueChange={(v) => setParam('range', v === '30d' ? null : v)}>
              <TabsList aria-label="Date range">
                {RANGES.map((r) => (
                  <TabsTrigger key={r.key} value={r.key} className="px-2.5 text-[12px]">
                    {r.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {can('export') && (
              <Button variant="outline" onClick={() => void exportCsv()} disabled={exporting || count === 0}>
                {exporting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />} Export CSV
              </Button>
            )}
            {can('manage_pledges') && (
              <Button onClick={() => setParam('new', '1')}>
                <Plus aria-hidden="true" /> {kind === 'donation' ? 'New donation' : 'New membership'}
              </Button>
            )}
          </>
        }
      />
      {can('manage_pledges') && (
        <NewPledgeDialog
          type={kind}
          open={params.get('new') === '1'}
          userId={params.get('user')}
          onOpenChange={(o) => {
            if (o) return;
            const next = new URLSearchParams(params);
            next.delete('new');
            next.delete('user');
            setParams(next, { replace: true });
          }}
        />
      )}

      {summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : memberships ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Active members" value={String(s?.monthly_active.people ?? 0)} note={s ? `${formatMoney(s.monthly_active.cents)} a month while they renew` : undefined} loading={!s} tone="success" />
          <Stat label="Awaiting first payment" value={String(s?.status.pending_payment ?? 0)} note={s ? `${formatMoney(s.pending_cents)} a month if all pay` : undefined} loading={!s} tone={s?.status.pending_payment ? 'warning' : undefined} />
          <Stat label="Renewal due" value={String(s?.renewal_due ?? 0)} note="paid time has run out" loading={!s} tone={s?.renewal_due ? 'warning' : undefined} />
          <Stat label="New sign-ups" value={String(s?.period.pledges ?? 0)} note={`in ${rangeLabel}`} loading={!s} />
          <Stat label="Payments recorded" value={String(s?.period.paid ?? 0)} note={s ? `${formatMoney(s.period.paid_cents)} in ${rangeLabel}` : undefined} loading={!s} />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Received" value={formatMoney(s?.period.paid_cents ?? 0)} note={s ? `${s.period.paid} payment${s.period.paid === 1 ? '' : 's'} in ${rangeLabel}` : undefined} loading={!s} tone="success" />
          <Stat label="Pledged" value={formatMoney(s?.period.pledged_cents ?? 0)} note={s ? `${s.period.pledges} pledge${s.period.pledges === 1 ? '' : 's'} in ${rangeLabel}` : undefined} loading={!s} />
          <Stat label="Awaiting payment" value={formatMoney(s?.pending_cents ?? 0)} note={s ? `${s.status.pending_payment} pledge${s.status.pending_payment === 1 ? '' : 's'}` : undefined} loading={!s} tone={s?.status.pending_payment ? 'warning' : undefined} />
          <Stat label="Monthly donors" value={String(s?.monthly_active.people ?? 0)} note={s ? `${formatMoney(s.monthly_active.cents)} a month` : undefined} loading={!s} />
          <Stat label="One-time gifts paid" value={String(s?.one_time_paid.count ?? 0)} note={s ? `${formatMoney(s.one_time_paid.cents)} all time` : undefined} loading={!s} />
        </div>
      )}
      <p className="mt-2 text-[12px] text-muted-foreground">Figures count the payments the team has recorded{memberships ? ' and card payments made through Stripe' : ''}. Nothing is estimated.</p>

      <div className={cn('mt-6 grid gap-6', memberships && 'lg:grid-cols-2')}>
        <Bars title="Preferred payment methods" data={s?.by_method} empty="No pledges yet." />
        {memberships && <Bars title="Plans" data={s?.by_tier} empty="No memberships yet." />}
      </div>

      <div className="mb-4 mt-8 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={status} onValueChange={(v) => setParam('status', v)}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="all">All</TabsTrigger>
            {STATUSES.map((st) => (
              <TabsTrigger key={st} value={st}>
                {STATUS_LABELS[st]}
                {s && st !== 'cancelled' ? <span className="ml-1 tabular-nums text-muted-foreground">{s.status[st]}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-2">
          {memberships ? (
            <Select value={plan} onValueChange={(v) => setParam('plan', v)}>
              <SelectTrigger className="w-[140px]" aria-label="Plan">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any plan</SelectItem>
                <SelectItem value="supporter">Supporter</SelectItem>
                <SelectItem value="vip">VIP Club</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Select value={frequency} onValueChange={(v) => setParam('frequency', v)}>
              <SelectTrigger className="w-[140px]" aria-label="Frequency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any frequency</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="once">One time</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Select value={method} onValueChange={(v) => setParam('method', v)}>
            <SelectTrigger className="w-[150px]" aria-label="Payment method">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any method</SelectItem>
              {METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or reference" aria-label={`Search ${meta.title}`} className="pl-8" />
          </div>
        </div>
      </div>

      {rows.isError ? (
        <ErrorState error={rows.error} onRetry={() => void rows.refetch()} />
      ) : rows.isPending ? (
        <LoadingBlock rows={6} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={meta.icon}
          title={filtered ? 'Nothing matches' : memberships ? 'No memberships yet' : 'No donations yet'}
          description={filtered ? 'Try another search or filter.' : `New ${memberships ? 'Supporter and VIP sign-ups' : 'donation pledges'} appear here as soon as they’re sent from the website.`}
        />
      ) : (
        <div className={cn('overflow-hidden rounded-xl border bg-card', rows.isFetching && 'opacity-70')}>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[32%]">{memberships ? 'Member' : 'Donor'}</TableHead>
                <TableHead>{memberships ? 'Plan' : 'Amount'}</TableHead>
                <TableHead className="hidden md:table-cell">{memberships ? 'Paid through' : 'Method'}</TableHead>
                <TableHead className="w-[160px]">Status</TableHead>
                <TableHead className="hidden w-[130px] sm:table-cell">Received</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => navigate(pledgePath(p))}>
                  <TableCell className="max-w-0">
                    <Link to={pledgePath(p)} className="flex min-w-0 flex-col focus-visible:outline-none" onClick={(e) => e.stopPropagation()}>
                      <span className="truncate font-medium">{supporterName(p)}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {p.reference}
                        {p.full_name.trim() ? ` · ${p.email}` : ''}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{memberships ? `${planName(p.kind)} · ${pledgeAmount(p)}` : pledgeAmount(p)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{memberships ? formatDate(p.paid_through) : `${p.method}${p.source === 'stripe' ? ' · Stripe' : ''}`}</TableCell>
                  <TableCell>
                    <StatusBadge status={pledgeState(p)} />
                  </TableCell>
                  <TableCell className="hidden text-[13px] text-muted-foreground sm:table-cell" title={formatDateTime(p.created_at)}>
                    {timeAgo(p.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-[13px] text-muted-foreground">
            <span aria-live="polite">{`Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, count)} of ${count}`}</span>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>
                Previous
              </Button>
              <span className="px-2 tabular-nums">
                {page} / {pages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setParam('page', String(page + 1))}>
                Next
              </Button>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

// ================================================================ detail

interface AuditEntry {
  id: number;
  occurred_at: string;
  actor_email: string | null;
  action: string;
  changes: Record<string, [unknown, unknown]> | null;
}

/** /admin/pledges/:id → the Memberships or Donations page the pledge belongs to (used by audit links). */
export function PledgeRedirect() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['pledge-kind', id], queryFn: async () => must(await sb.from('support_pledges').select('kind').eq('id', id).maybeSingle()) as { kind: PledgeRowKind } | null });
  if (q.isPending) return <LoadingBlock rows={3} className="p-8" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <Navigate to={q.data ? pledgePath({ id, kind: q.data.kind }) : '/admin/donations'} replace />;
}

/** Old /admin/vip links → Memberships. */
export function VipRedirect() {
  const { id } = useParams();
  return <Navigate to={id ? `/admin/memberships/${id}` : '/admin/memberships'} replace />;
}

const PLEDGE_ERRORS: Record<string, string> = {
  stripe_managed: 'This one is paid by card through Stripe. Stripe records its payments; change it in the Stripe dashboard.',
  already_paid: 'A payment is already recorded for this one-time gift.',
  already_voided: 'That payment was already voided.',
};

function pledgeError(err: unknown): AdminError {
  const msg = (err as { message?: string } | null)?.message ?? '';
  if (PLEDGE_ERRORS[msg]) return new AdminError('validation', PLEDGE_ERRORS[msg]);
  if (msg === 'invalid:status') return new AdminError('validation', 'Reopen it first: a cancelled pledge can’t take payments.');
  return toAdminError(err);
}

export function PledgePage({ kind }: Readonly<{ kind: PledgeKind }>) {
  const meta = KINDS[kind];
  const { id = '' } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [notes, setNotes] = useState('');
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();

  const pledge = useQuery({
    queryKey: ['pledge', id],
    queryFn: async () => must(await sb.from('support_pledges').select('*').eq('id', id).maybeSingle()) as Pledge | null,
  });
  const p = pledge.data ?? null;
  usePageTitle(p ? `${p.reference} · ${supporterName(p)}` : meta.singular, true);

  const history = useQuery({
    queryKey: ['pledge-history', p?.email],
    enabled: Boolean(p),
    queryFn: async () =>
      must(await sb.from('support_pledges').select('id, reference, kind, frequency, total_cents, status, created_at').ilike('email', pgrstExact(p!.email)).order('created_at', { ascending: false }).limit(50)) as Array<
        Pick<Pledge, 'id' | 'reference' | 'kind' | 'frequency' | 'total_cents' | 'status' | 'created_at'>
      >,
  });
  const payments = useQuery({
    queryKey: ['pledge-payments', id],
    enabled: Boolean(p),
    queryFn: async () => must(await sb.from('pledge_payments').select('id, amount_cents, period_start, period_end, source, method, note, created_at, voided_at, void_reason').eq('pledge_id', id).order('created_at', { ascending: false })) as Payment[],
  });
  const activity = useQuery({
    queryKey: ['pledge-activity', id],
    enabled: Boolean(p) && can('view_audit'),
    queryFn: async () => must(await sb.from('audit_log').select('id, occurred_at, actor_email, action, changes').eq('entity', 'support_pledges').eq('entity_id', id).order('occurred_at', { ascending: false }).limit(30)) as AuditEntry[],
  });

  const stamp = p ? `${p.id}:${p.updated_at}` : null;
  if (p && loadedFor !== stamp) {
    setLoadedFor(stamp);
    setNotes(p.notes ?? '');
  }
  const notesDirty = p !== null && notes !== (p.notes ?? '');
  useUnsavedGuard(notesDirty);

  if (pledge.isPending) return <Page width="wide"><LoadingBlock rows={8} /></Page>;
  if (pledge.isError) return <Page width="wide"><ErrorState error={pledge.error} onRetry={() => void pledge.refetch()} /></Page>;
  if (!p) {
    return (
      <Page width="narrow">
        <EmptyState icon={meta.icon} title="This pledge doesn’t exist" description="It may have been removed, or the link is wrong." action={<Button asChild variant="outline"><Link to={meta.path}>Back to {meta.title}</Link></Button>} />
      </Page>
    );
  }
  if (pageKindOf(p.kind) !== kind) return <Navigate to={pledgePath(p)} replace />;

  const editable = can('manage_pledges');
  const stripe = p.source === 'stripe';
  const monthly = p.frequency === 'monthly';
  const state = pledgeState(p);
  const first = p.full_name.trim().split(/\s+/)[0] || 'supporter';
  const refresh = () => Promise.all(['pledge', 'pledge-history', 'pledge-payments', 'pledge-activity', 'pledge-summary', 'list', 'dashboard'].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  const run = async (label: string, task: () => PromiseLike<{ error: unknown }>, done: string) => {
    setBusy(label);
    try {
      const { error } = await task();
      if (error) throw error;
      await refresh();
      toast.success(done);
      return true;
    } catch (err) {
      const e = pledgeError(err);
      toast.error(e.kind === 'conflict' ? 'Someone else updated this pledge. The latest version has been loaded.' : e.message);
      if (e.kind === 'conflict') void pledge.refetch();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveNotes = async () => {
    setBusy('notes');
    try {
      let q = sb.from('support_pledges').update({ notes }).eq('id', p.id);
      q = p.updated_at ? q.eq('updated_at', p.updated_at) : q.is('updated_at', null);
      const res = must(await q.select('id'));
      if (!res?.length) throw toAdminError({ message: 'conflict' });
      await refresh();
      toast.success('Notes saved');
    } catch (err) {
      const e = toAdminError(err);
      toast.error(e.kind === 'conflict' ? 'Someone else updated this pledge. The latest version has been loaded.' : e.message);
      if (e.kind === 'conflict') void pledge.refetch();
    } finally {
      setBusy(null);
    }
  };

  const nextEnd = (() => {
    if (!monthly) return null;
    const start = Math.max(Date.now(), p.paid_through ? new Date(p.paid_through).getTime() : 0);
    const d = new Date(start);
    d.setMonth(d.getMonth() + 1);
    return d.toISOString();
  })();

  const recordPayment = async () => {
    const ok = await confirm({
      title: monthly ? `Record a month’s payment for ${p.reference}?` : `Record the payment for ${p.reference}?`,
      description: monthly
        ? `Only once ${pledgeAmount(p)} has actually arrived${p.method ? ` (by ${p.method})` : ''}. ${p.kind === 'donation' ? 'The gift' : 'Access'} is then paid through ${formatDate(nextEnd)}.`
        : `Only once ${pledgeAmount(p)} has actually arrived${p.method ? ` (by ${p.method})` : ''}. It counts in the “received” figures from now on.`,
      confirmLabel: 'Record payment',
    });
    if (ok) await run('pay', () => sb.rpc('admin_record_payment', { p_pledge: p.id, p_expected_updated_at: p.updated_at, p_note: '' }), `Payment recorded for ${p.reference}`);
  };
  const removePledge = async () => {
    const ok = await confirm({
      title: `Delete ${p.reference}?`,
      description: 'For a test or spam pledge that never received a payment. It disappears from the lists and figures; the audit log keeps a record. This can’t be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusy('delete');
    try {
      must(await sb.rpc('admin_delete_pledge', { p_pledge: p.id, p_expected_updated_at: p.updated_at }));
      await Promise.all(['pledge-summary', 'list', 'dashboard'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      toast.success(`${p.reference} deleted`);
      navigate(meta.path, { replace: true });
    } catch (err) {
      toast.error(pledgeFormError(err).message);
      setBusy(null);
    }
  };
  const cancel = async () => {
    const ok = await confirm({
      title: `Cancel ${p.reference}?`,
      description: monthly && p.paid_through && new Date(p.paid_through).getTime() > Date.now()
        ? `No more payments are expected. ${p.kind === 'donation' ? 'The gift' : 'Access'} continues until ${formatDate(p.paid_through)}, the end of what was paid. You can reopen it later.`
        : 'It stops counting as pledged. You can reopen it later.',
      confirmLabel: 'Cancel',
      destructive: true,
    });
    if (ok) await run('cancel', () => sb.rpc('admin_set_pledge_status', { p_pledge: p.id, p_status: 'cancelled', p_expected_updated_at: p.updated_at }), `${p.reference} cancelled`);
  };
  const reopen = async () => {
    const ok = await confirm({ title: `Reopen ${p.reference}?`, description: 'Payments can be recorded again. Its status comes from the payments already recorded.', confirmLabel: 'Reopen' });
    if (ok) await run('reopen', () => sb.rpc('admin_set_pledge_status', { p_pledge: p.id, p_status: 'open', p_expected_updated_at: p.updated_at }), `${p.reference} reopened`);
  };
  const voidPayment = async (paymentId: string) => {
    if (!voidReason.trim()) return toast.error('Say why this payment is voided.');
    const ok = await run('void', () => sb.rpc('admin_void_payment', { p_payment: paymentId, p_reason: voidReason.trim() }), 'Payment voided');
    if (ok) {
      setVoiding(null);
      setVoidReason('');
    }
  };

  const others = (history.data ?? []).filter((h) => h.id !== p.id);
  const validPayments = (payments.data ?? []).filter((x) => !x.voided_at);
  const paidHere = validPayments.reduce((sum, x) => sum + x.amount_cents, 0);

  const facts: Array<[string, ReactNode]> = [
    ['Reference', <span key="r" className="font-mono">{p.reference}</span>],
    [p.kind === 'donation' ? 'Gift' : 'Plan', p.kind === 'donation' ? (monthly ? 'Monthly' : 'One time') : `${planName(p.kind)} · monthly`],
    ['Amount', formatMoney(p.amount_cents)],
    ...(p.kind === 'donation' ? ([['Covers the 3% fee', p.cover_fees ? `Yes (+${formatMoney(p.total_cents - p.amount_cents)})` : 'No']] as Array<[string, ReactNode]>) : []),
    ['Total', <strong key="t">{pledgeAmount(p)}</strong>],
    ['Paid with', stripe ? 'Card, through Stripe' : p.method],
    ...(monthly ? ([['Paid through', p.paid_through ? <strong key="pt">{formatDate(p.paid_through)}</strong> : 'Nothing paid yet']] as Array<[string, ReactNode]>) : []),
    ['Received', formatDateTime(p.created_at)],
    [p.kind === 'donation' ? 'First payment' : 'Member since', p.paid_at ? formatDateTime(p.paid_at) : '—'],
    ...(p.cancel_requested_at ? ([['Cancelled', formatDateTime(p.cancel_requested_at)]] as Array<[string, ReactNode]>) : []),
  ];

  return (
    <Page width="wide">
      <Link to={meta.path} className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> {meta.title}
      </Link>
      <PageHeader
        title={supporterName(p)}
        description={p.kind === 'donation' ? (monthly ? 'Monthly donation' : 'One-time donation') : `${planName(p.kind)} membership`}
        meta={
          <>
            <StatusBadge status={state} />
            <span className="font-mono">{p.reference}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded px-1 hover:text-foreground"
              onClick={() => void navigator.clipboard.writeText(p.reference).then(() => toast.success('Reference copied'), () => toast.error('Couldn’t copy'))}
            >
              <Copy className="size-3.5" aria-hidden="true" /> Copy
            </button>
          </>
        }
        actions={
          <>
            {editable && !stripe && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" /> Edit details
              </Button>
            )}
            <Button variant="outline" asChild>
              <a href={followUpMail(p)}>
                <Mail aria-hidden="true" /> Email {first}
              </a>
            </Button>
          </>
        }
      />
      {editable && !stripe && <EditPledgeDialog pledge={p} hasPayments={(payments.data ?? []).some((x) => !x.voided_at)} open={editing} onOpenChange={setEditing} onSaved={refresh} />}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="grid content-start gap-6">
          <Panel title={p.kind === 'donation' ? 'Pledge' : 'Membership'}>
            <p className="font-display text-[34px] leading-none tracking-tight tabular-nums">{pledgeAmount(p)}</p>
            <dl className="mt-5 grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-[170px_1fr]">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel title="Payments" description={stripe ? 'Recorded automatically from Stripe.' : 'Each payment the team recorded. Voiding one takes back the time it added.'}>
            {payments.isPending ? (
              <LoadingBlock rows={2} />
            ) : payments.isError ? (
              <ErrorState error={payments.error} onRetry={() => void payments.refetch()} compact />
            ) : (payments.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No payment recorded yet.</p>
            ) : (
              <ul className="grid gap-2 text-[13px]">
                {(payments.data ?? []).map((x) => (
                  <li key={x.id} className={cn('rounded-lg border px-3 py-2.5', x.voided_at && 'opacity-60')}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="tabular-nums">
                        <strong className={cn(x.voided_at && 'line-through')}>{formatMoney(x.amount_cents)}</strong>
                        <span className="text-muted-foreground">
                          {' '}
                          · {formatDateTime(x.created_at)}
                          {monthly ? ` · covers ${formatDate(x.period_start)} – ${formatDate(x.period_end)}` : ''}
                          {x.source === 'stripe' ? ' · Stripe' : x.method ? ` · ${x.method}` : ''}
                        </span>
                      </span>
                      {x.voided_at ? (
                        <span className="text-[12px] text-destructive">Voided: {x.void_reason}</span>
                      ) : (
                        editable && !stripe && voiding !== x.id && (
                          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => setVoiding(x.id)}>
                            Void
                          </Button>
                        )
                      )}
                    </div>
                    {x.note && <p className="mt-1 text-muted-foreground">{x.note}</p>}
                    {voiding === x.id && (
                      <div className="mt-3 grid gap-2">
                        <Label htmlFor={`void-${x.id}`}>Why is this payment voided?</Label>
                        <Input id={`void-${x.id}`} value={voidReason} maxLength={300} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. recorded twice, payment bounced" />
                        <div className="flex gap-2">
                          <Button size="sm" variant="destructive" disabled={busy !== null} onClick={() => void voidPayment(x.id)}>
                            {busy === 'void' && <Loader2 className="animate-spin" aria-hidden="true" />} Void payment
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { setVoiding(null); setVoidReason(''); }}>
                            Keep it
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Team notes" description="Payment arrangements, follow-ups, anything the team should know. Only the team sees these.">
            <div className="grid gap-3">
              <Label htmlFor="pledge-notes" className="sr-only">
                Team notes
              </Label>
              <Textarea id="pledge-notes" rows={5} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!editable || busy !== null} />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-muted-foreground">{notes.length}/4000</span>
                {editable && (
                  <Button size="sm" disabled={!notesDirty || busy !== null} onClick={() => void saveNotes()}>
                    {busy === 'notes' && <Loader2 className="animate-spin" aria-hidden="true" />} Save notes
                  </Button>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Activity">
            {!can('view_audit') ? (
              <p className="text-sm text-muted-foreground">Admins and owners can see who changed this pledge and when.</p>
            ) : activity.isPending ? (
              <LoadingBlock rows={2} />
            ) : activity.isError ? (
              <ErrorState error={activity.error} onRetry={() => void activity.refetch()} compact />
            ) : (
              <ol className="space-y-3 text-sm">
                {(activity.data ?? []).map((a) => {
                  const st = a.changes?.status;
                  return (
                    <li key={a.id} className="flex gap-3">
                      <span className="mt-1.5 size-2 shrink-0 rounded-full bg-info" aria-hidden="true" />
                      <span>
                        <span className="font-medium">{a.actor_email ?? 'The member'}</span>{' '}
                        {st ? (
                          <>
                            changed the status from <strong>{STATUS_LABELS[String(st[0])] ?? String(st[0])}</strong> to <strong>{STATUS_LABELS[String(st[1])] ?? String(st[1])}</strong>
                          </>
                        ) : a.changes?.notes ? (
                          'updated the notes'
                        ) : (
                          'updated this pledge'
                        )}
                        <span className="block text-[12px] text-muted-foreground">{formatDateTime(a.occurred_at)}</span>
                      </span>
                    </li>
                  );
                })}
                <li className="flex gap-3">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
                  <span>
                    Sent from the website{p.full_name.trim() ? ` by ${p.full_name.trim()}` : ''}
                    <span className="block text-[12px] text-muted-foreground">{formatDateTime(p.created_at)}</span>
                  </span>
                </li>
              </ol>
            )}
          </Panel>
        </div>

        <div className="grid content-start gap-6">
          <Panel title="Status">
            <div className="grid gap-3">
              <div className="flex items-center justify-between gap-2">
                <StatusBadge status={state} />
                <span className="text-[12px] text-muted-foreground">{p.paid_at ? `First paid ${timeAgo(p.paid_at)}` : `Received ${timeAgo(p.created_at)}`}</span>
              </div>
              {stripe ? (
                <p className="text-[12px] text-muted-foreground">Paid by card through Stripe: payments, renewals and cancellations update here on their own.</p>
              ) : editable ? (
                <div className="grid gap-2">
                  {p.status !== 'cancelled' && (monthly || p.status === 'pending_payment') && (
                    <Button onClick={() => void recordPayment()} disabled={busy !== null}>
                      {busy === 'pay' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />} {monthly ? 'Record a month’s payment' : 'Record payment'}
                    </Button>
                  )}
                  {p.status !== 'cancelled' && (
                    <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => void cancel()} disabled={busy !== null}>
                      {busy === 'cancel' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Ban aria-hidden="true" />} Cancel {p.kind === 'donation' ? 'pledge' : 'membership'}
                    </Button>
                  )}
                  {p.status === 'cancelled' && (
                    <Button variant="outline" onClick={() => void reopen()} disabled={busy !== null}>
                      {busy === 'reopen' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RotateCcw aria-hidden="true" />} Reopen
                    </Button>
                  )}
                  {payments.isSuccess && payments.data.length === 0 && (
                    <Button variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => void removePledge()} disabled={busy !== null}>
                      {busy === 'delete' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />} Delete (test or spam)
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-[12px] text-muted-foreground">Only admins and owners can record payments or change a pledge’s status.</p>
              )}
              {!stripe && state === 'pending_payment' && <p className="text-[12px] text-muted-foreground">Send payment instructions with “Email {first}”, then record the payment when the money arrives.</p>}
              {!stripe && state === 'renewal_due' && <p className="text-[12px] text-muted-foreground">The paid time ran out on {formatDate(p.paid_through)}. Record the next month when it arrives, or cancel.</p>}
            </div>
          </Panel>

          <Panel title="Supporter">
            <dl className="grid gap-2 text-[13px]">
              <dt className="text-muted-foreground">Name</dt>
              <dd>{p.full_name.trim() || '—'}</dd>
              <dt className="mt-1 text-muted-foreground">Email</dt>
              <dd className="break-all">
                <a href={`mailto:${p.email}`} className="underline underline-offset-4">
                  {p.email}
                </a>
              </dd>
              <dt className="mt-1 text-muted-foreground">Account</dt>
              <dd>
                {p.user_id ? (
                  <Link to={`/admin/members/${p.user_id}`} className="inline-flex items-center gap-1 underline underline-offset-4">
                    <UserRound className="size-3.5" aria-hidden="true" /> Open member account
                  </Link>
                ) : (
                  <span className="text-muted-foreground">Not linked to an account</span>
                )}
              </dd>
              <dt className="mt-1 text-muted-foreground">Paid on this {p.kind === 'donation' ? 'pledge' : 'membership'}</dt>
              <dd className="tabular-nums">{payments.isPending ? '…' : formatMoney(paidHere)}</dd>
            </dl>
            <h3 className="mb-2 mt-5 text-[13px] font-semibold">Other pledges from this email</h3>
            {history.isPending ? (
              <LoadingBlock rows={2} />
            ) : others.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">None.</p>
            ) : (
              <ul className="grid gap-2 text-[13px]">
                {others.map((h) => (
                  <li key={h.id}>
                    <Link to={pledgePath(h)} className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 hover:border-ring/50">
                      <span className="min-w-0">
                        <span className="block font-mono text-[12px]">{h.reference}</span>
                        <span className="text-muted-foreground">
                          {h.kind === 'donation' ? '' : `${planName(h.kind)} · `}
                          {pledgeAmount(h)}
                        </span>
                      </span>
                      <StatusBadge status={h.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '@/admin/components/common';
import { useAuth } from '@/admin/lib/auth';
import { can, type Permission, type Role } from '@/admin/lib/permissions';
import { sb } from '@/admin/lib/supabase';
import { flatNav } from '@/admin/nav';
import { followUpMail, PledgePage, pledgeAmount, pledgeState, SupportersPage, VipRedirect, type Pledge, type PledgeSummary } from '@/admin/routes/supporters';

vi.mock('@/admin/lib/auth', () => ({ useAuth: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// A tiny stand-in for the Supabase query builder: every call chains, and
// awaiting it resolves to what the test set for that table.
const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
let tables: Record<string, () => { data: unknown; error: null; count?: number }> = {};
vi.mock('@/admin/lib/supabase', () => {
  const builder = (table: string) => {
    let single = false;
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'ilike', 'or', 'order', 'range', 'limit', 'is', 'in', 'update']) {
      b[m] = (...args: unknown[]) => {
        calls.push({ table, method: m, args });
        return b;
      };
    }
    b.maybeSingle = () => {
      single = true;
      return b;
    };
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
      const r = tables[table]?.() ?? { data: [], error: null, count: 0 };
      const data = single && Array.isArray(r.data) ? (r.data[0] ?? null) : r.data;
      return Promise.resolve({ ...r, data }).then(res, rej);
    };
    return b;
  };
  return { sb: { from: (t: string) => builder(t), rpc: vi.fn() }, supabaseConfigured: true, SUPABASE_URL: 'https://x.supabase.co', AUTH_STORAGE_KEY: 'jr-admin-auth' };
});

const VIP: Pledge = {
  id: 'p1', reference: 'JR-VIP-1001', kind: 'vip', frequency: 'monthly', amount_cents: 4599, cover_fees: false, total_cents: 4599, method: 'Zelle', tier: 'VIP',
  full_name: 'Marie Joseph', email: 'marie@example.com', status: 'pending_payment', notes: '', created_at: '2026-11-04T12:00:00Z', updated_at: null, paid_at: null,
  user_id: 'u1', source: 'manual', paid_through: null, cancel_requested_at: null,
};
const SUMMARY: PledgeSummary = {
  period: { pledges: 3, pledged_cents: 13797, paid: 1, paid_cents: 4599 },
  status: { pending_payment: 2, paid: 1, cancelled: 0 },
  pending_cents: 9198,
  renewal_due: 1,
  monthly_active: { count: 1, people: 1, cents: 4599 },
  one_time_paid: { count: 0, cents: 0 },
  by_method: { Zelle: 2, PayPal: 1 },
  by_tier: { VIP: 2, Supporter: 1 },
};

function asRole(role: Role) {
  vi.mocked(useAuth).mockReturnValue({ status: 'ready', session: null, member: null, error: null, can: (p: Permission) => can(role, p), signOut: vi.fn(), reload: vi.fn() } as never);
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: <ConfirmProvider><RouteOutlet /></ConfirmProvider>,
        children: [
          { path: '/admin/memberships', element: <SupportersPage kind="membership" /> },
          { path: '/admin/memberships/:id', element: <PledgePage kind="membership" /> },
          { path: '/admin/donations/:id', element: <PledgePage kind="donation" /> },
          { path: '/admin/vip', element: <VipRedirect /> },
          { path: '/admin/vip/:id', element: <VipRedirect /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function RouteOutlet() {
  return <Outlet />;
}

beforeEach(() => {
  calls.length = 0;
  tables = {
    support_pledges: () => ({ data: [VIP], error: null, count: 1 }),
    pledge_payments: () => ({ data: [], error: null }),
    audit_log: () => ({ data: [], error: null }),
  };
  vi.mocked(sb.rpc).mockReset().mockImplementation(((fn: string) => Promise.resolve(fn === 'admin_pledge_summary' ? { data: SUMMARY, error: null } : { data: { status: 'paid' }, error: null })) as never);
  asRole('admin');
});

describe('supporter helpers', () => {
  it('formats amounts and prepares a follow-up email', () => {
    expect(pledgeAmount(VIP)).toBe('$45.99 / month');
    expect(pledgeAmount({ total_cents: 2575, frequency: 'once' })).toBe('$25.75');
    const mail = decodeURIComponent(followUpMail(VIP));
    expect(mail).toMatch(/^mailto:marie@example\.com\?subject=Your James Reports VIP Club membership \(JR-VIP-1001\)/);
    expect(mail).toContain('Hi Marie,');
    expect(mail).toContain('You chose to pay by Zelle');
    const later = Date.parse('2027-02-01T00:00:00Z');
    const lapsed = decodeURIComponent(followUpMail({ ...VIP, status: 'paid', paid_through: '2027-01-04T12:00:00Z' }, later));
    expect(lapsed).toContain('Your membership was paid through');
    expect(decodeURIComponent(followUpMail({ ...VIP, status: 'paid', paid_through: '2027-03-04T12:00:00Z' }, later))).not.toContain('payment details');
  });

  it('tells an active membership from one due for renewal or ending', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(pledgeState(VIP, now)).toBe('pending_payment');
    expect(pledgeState({ ...VIP, status: 'paid', paid_through: '2026-12-15T00:00:00Z' }, now)).toBe('active');
    expect(pledgeState({ ...VIP, status: 'paid', paid_through: '2026-11-15T00:00:00Z' }, now)).toBe('renewal_due');
    expect(pledgeState({ ...VIP, status: 'cancelled', paid_through: '2026-12-15T00:00:00Z' }, now)).toBe('ending');
    expect(pledgeState({ ...VIP, status: 'cancelled', paid_through: null }, now)).toBe('cancelled');
  });

  it('shows Members, Memberships and Donations to every team role', () => {
    for (const role of ['viewer', 'editor', 'admin', 'owner'] as const) {
      const titles = flatNav(role).map((n) => n.title);
      expect(titles).toContain('Members');
      expect(titles).toContain('Memberships');
      expect(titles).toContain('Donations');
      expect(titles).not.toContain('VIP Club');
    }
  });
});

describe('Memberships tab', () => {
  it('shows the summary from the database and lists both plans', async () => {
    renderAt('/admin/memberships');
    expect(await screen.findByText('Active members')).toBeInTheDocument();
    expect(sb.rpc).toHaveBeenCalledWith('admin_pledge_summary', expect.objectContaining({ p_kind: 'membership' }));
    expect(await screen.findByText('$91.98 a month if all pay')).toBeInTheDocument();
    expect(screen.getByText('paid time has run out')).toBeInTheDocument();
    const row = await screen.findByRole('link', { name: /Marie Joseph/ });
    expect(row).toHaveAttribute('href', '/admin/memberships/p1');
    expect(calls).toContainEqual({ table: 'support_pledges', method: 'in', args: ['kind', ['supporter', 'vip']] });
  });

  it('sends old VIP Club links to Memberships', async () => {
    const router = renderAt('/admin/vip/p1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/memberships/p1'));
  });
});

describe('pledge detail page', () => {
  it('records a month’s payment through the ledger after confirming', async () => {
    const user = userEvent.setup();
    renderAt('/admin/memberships/p1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Marie Joseph' })).toBeInTheDocument();
    expect(screen.getAllByText('JR-VIP-1001').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /Email Marie/ }).getAttribute('href')).toMatch(/^mailto:marie@example\.com/);
    expect(screen.getByRole('link', { name: /Open member account/ })).toHaveAttribute('href', '/admin/members/u1');
    await user.click(screen.getByRole('button', { name: 'Record a month’s payment' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Only once $45.99 / month has actually arrived (by Zelle). Access is then paid through');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(sb.rpc).toHaveBeenCalledWith('admin_record_payment', { p_pledge: 'p1', p_expected_updated_at: null, p_note: '' }));
    // Status never changes by a direct update any more.
    expect(calls.some((c) => c.method === 'update')).toBe(false);
  });

  it('lists payments and voids one with a reason', async () => {
    tables.support_pledges = () => ({ data: [{ ...VIP, status: 'paid', paid_through: '2099-01-04T12:00:00Z', updated_at: '2026-11-05T00:00:00Z' }], error: null });
    tables.pledge_payments = () => ({
      data: [{ id: 'pay1', amount_cents: 4599, period_start: '2026-11-05T00:00:00Z', period_end: '2026-12-05T00:00:00Z', source: 'manual', method: 'Zelle', note: '', created_at: '2026-11-05T00:00:00Z', voided_at: null, void_reason: '' }],
      error: null,
    });
    const user = userEvent.setup();
    renderAt('/admin/memberships/p1');
    await user.click(await screen.findByRole('button', { name: 'Void' }));
    await user.type(screen.getByLabelText('Why is this payment voided?'), 'Recorded twice');
    await user.click(screen.getByRole('button', { name: 'Void payment' }));
    await waitFor(() => expect(sb.rpc).toHaveBeenCalledWith('admin_void_payment', { p_payment: 'pay1', p_reason: 'Recorded twice' }));
  });

  it('is read-only for viewers', async () => {
    asRole('viewer');
    renderAt('/admin/memberships/p1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Marie Joseph' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record a month’s payment' })).not.toBeInTheDocument();
    expect(screen.getByText('Only admins and owners can record payments or change a pledge’s status.')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeDisabled();
  });

  it('leaves card payments to Stripe', async () => {
    tables.support_pledges = () => ({ data: [{ ...VIP, source: 'stripe', status: 'paid', paid_through: '2099-01-04T12:00:00Z' }], error: null });
    renderAt('/admin/memberships/p1');
    expect(await screen.findByText(/Paid by card through Stripe/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record/ })).not.toBeInTheDocument();
  });

  it('sends a donation opened under the Memberships address to the right tab', async () => {
    tables.support_pledges = () => ({ data: [{ ...VIP, kind: 'donation', reference: 'JR-D-1001', tier: null }], error: null });
    const router = renderAt('/admin/memberships/p1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/donations/p1'));
  });
});

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { MEMBER_AUTH_KEY, getMemberState, memberAccessToken, readMemberSession, resetMemberForTests, safeNext, setMemberSession } from '../lib/member/session';
import { clearResourceCache, useResource } from '../lib/resource';
import { DEFAULT_CONFIG, type SiteConfig } from '../lib/siteConfig';
import { memberFetch } from '../lib/supabase';
import * as checkout from '../lib/checkout';
import { rowState, tierOf, type MembershipRow } from '../lib/plans';
import { routes } from '../router';

const fake = vi.hoisted(() => {
  const auth = {
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    getSession: vi.fn(async () => ({ data: { session: null as unknown } })),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    resend: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    refreshSession: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc: vi.fn(), from: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock('../lib/member/client', () => ({ createMemberClient: () => fake.client }));
vi.mock('../lib/checkout', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/checkout')>()), startCheckout: vi.fn(async () => ({ error: 'not_configured' })), openBillingPortal: vi.fn(async () => ({ error: 'not_configured' })) }));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    fetchTopics: vi.fn(async () => [...(await import('../lib/theme')).LAUNCH_TOPICS]),
    fetchEpisodes: vi.fn(async () => []),
    fetchReports: vi.fn(async () => []),
    fetchArchive: vi.fn(async () => []),
    fetchSponsors: vi.fn(async () => []),
    fetchSiteConfig: vi.fn(),
    submitPledge: vi.fn(async () => 'JR-S-1001'),
    fetchTeasers: vi.fn(async () => []),
    fetchVipCredits: vi.fn(async () => []),
    fetchMemberTier: vi.fn(async () => 0),
  };
});

const NOW_S = () => Math.floor(Date.now() / 1000);

function storeSession(over: { expires_at?: number; access_token?: string } = {}) {
  localStorage.setItem(
    MEMBER_AUTH_KEY,
    JSON.stringify({
      access_token: over.access_token ?? 'member-token',
      refresh_token: 'refresh',
      expires_at: over.expires_at ?? NOW_S() + 3600,
      user: { id: 'user-1', email: 'marie@example.com', email_confirmed_at: '2026-11-30T00:00:00Z', user_metadata: { display_name: 'Marie Joseph' } },
    }),
  );
}

function withConfig(over: Partial<SiteConfig> = {}) {
  vi.mocked(api.fetchSiteConfig).mockResolvedValue({ config: { ...structuredClone(DEFAULT_CONFIG), ...over }, media: {} });
}

/** The page itself (the subscribe dialog and footer forms have their own Email fields). */
const inMain = () => within(screen.getByRole('main'));

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  localStorage.clear();
  clearResourceCache();
  withConfig();
  for (const fn of Object.values(fake.client.auth)) fn.mockClear();
  fake.client.auth.getSession.mockResolvedValue({ data: { session: null } });
  resetMemberForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('member session', () => {
  it('only follows same-site paths after signing in', () => {
    expect(safeNext('/vip')).toBe('/vip');
    expect(safeNext('/episodes/ep-48?x=1')).toBe('/episodes/ep-48?x=1');
    expect(safeNext('//evil.example')).toBe('/account');
    expect(safeNext('/\\evil.example')).toBe('/account');
    expect(safeNext('https://evil.example')).toBe('/account');
    expect(safeNext('/admin')).toBe('/account');
    expect(safeNext('/admin/team')).toBe('/account');
    expect(safeNext(null)).toBe('/account');
  });

  it('reads the stored member session, never the admin one', () => {
    localStorage.setItem('jr-admin-auth', JSON.stringify({ access_token: 'admin', user: { id: 'a' } }));
    expect(readMemberSession()).toBeNull();
    storeSession();
    expect(readMemberSession()).toMatchObject({ token: 'member-token', user: { id: 'user-1', email: 'marie@example.com', displayName: 'Marie Joseph', emailConfirmed: true } });
  });

  it('sends the member token with content requests', async () => {
    storeSession();
    resetMemberForTests();
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await memberFetch('https://x.supabase.co/rest/v1/episodes', { headers: { apikey: 'k' } });
    const headers = new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer member-token');
    expect(headers.get('apikey')).toBe('k');
  });

  it('sends nothing extra for visitors', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await memberFetch('https://x.supabase.co/rest/v1/episodes', { headers: { apikey: 'k' } });
    expect(new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).has('Authorization')).toBe(false);
  });

  it('repeats a refused request anonymously and signs the member out locally', async () => {
    storeSession();
    resetMemberForTests();
    fake.client.auth.getSession.mockResolvedValue({ data: { session: null } });
    fake.client.auth.refreshSession.mockResolvedValue({ data: {}, error: { message: 'Invalid Refresh Token' } });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"code":"PGRST301"}', { status: 401 })).mockResolvedValueOnce(new Response('[]', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await memberFetch('https://x.supabase.co/rest/v1/episodes', { headers: { apikey: 'k' } });
    expect(res.status).toBe(200);
    expect(new Headers((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers).has('Authorization')).toBe(false);
    await waitFor(() => expect(getMemberState().status).toBe('signed_out'));
  });

  it('waits for the auth client to refresh an expired token', async () => {
    storeSession({ expires_at: NOW_S() - 60 });
    resetMemberForTests();
    fake.client.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'fresh', expires_at: NOW_S() + 3600, user: { id: 'user-1', email: 'marie@example.com' } } } });
    expect(await memberAccessToken()).toBe('fresh');
  });

  it('reloads cached content when the signed-in person changes', async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => ++calls);
    function Probe() {
      const r = useResource('probe', fetcher);
      return <span>{r.status === 'ready' ? `value ${r.data}` : 'loading'}</span>;
    }
    render(<Probe />);
    expect(await screen.findByText('value 1')).toBeInTheDocument();
    act(() => setMemberSession({ access_token: 't', expires_at: NOW_S() + 3600, user: { id: 'user-2', email: 'jean@example.com' } }));
    expect(await screen.findByText('value 2')).toBeInTheDocument();
    act(() => setMemberSession(null));
    expect(await screen.findByText('value 3')).toBeInTheDocument();
  });
});

describe('header account entry', () => {
  it('always offers sign-in, even before accounts open', async () => {
    renderAt('/');
    const links = await screen.findAllByRole('link', { name: 'Sign in' });
    expect(links[0]).toHaveAttribute('href', '/account/sign-in');
  });

  it('offers a free account on the sign-in page, even while the plans are closed', async () => {
    resetMemberForTests({ settled: true });
    renderAt('/account/sign-in?next=%2Fvip');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a free account' })).toHaveAttribute('href', '/account/sign-up?next=%2Fvip');
  });

  it('lets anyone open the sign-up form while the plans are closed', async () => {
    resetMemberForTests({ settled: true });
    renderAt('/account/sign-up');
    expect(await screen.findByRole('button', { name: 'Create my free account' })).toBeInTheDocument();
  });

  it('shows the account to a signed-in member even before accounts open', async () => {
    storeSession();
    resetMemberForTests();
    renderAt('/');
    const links = await screen.findAllByRole('link', { name: /your account/i });
    expect(links[0]).toHaveAttribute('href', '/account');
    expect(links[0]).toHaveTextContent('M');
  });
});

describe('account pages', () => {
  it('sends visitors to sign in, keeping where they were going', async () => {
    resetMemberForTests({ settled: true });
    const router = renderAt('/account/profile');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/account/sign-in');
    expect(router.state.location.search).toBe('?next=%2Faccount%2Fprofile');
    // Just the brand and the form: none of the site's header, newsletter or footer.
    expect(screen.getByRole('link', { name: 'Back to the site' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'The James Reports briefing' })).not.toBeInTheDocument();
  });

  it('checks the form, then signs in and returns to the page', async () => {
    resetMemberForTests({ settled: true });
    fake.client.auth.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 } });
    const user = userEvent.setup();
    renderAt('/account/sign-in?next=%2Fvip');
    const submit = await screen.findByRole('button', { name: 'Sign in' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(screen.getByText('Enter your email address.')).toBeInTheDocument();
    expect(fake.client.auth.signInWithPassword).not.toHaveBeenCalled();

    await user.type(inMain().getByLabelText('Email'), 'marie@example.com');
    await user.type(inMain().getByLabelText('Password'), 'wrong-password');
    await user.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is incorrect.');
    expect(fake.client.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'marie@example.com', password: 'wrong-password', options: {} });
  });

  it('creates an account and asks to confirm the email', async () => {
    withConfig({ membership: { enabled: true } });
    resetMemberForTests({ settled: true });
    fake.client.auth.signUp.mockResolvedValueOnce({ data: { session: null, user: { id: 'new' } }, error: null });
    const user = userEvent.setup();
    renderAt('/account/sign-up');
    const submit = await screen.findByRole('button', { name: 'Create my free account' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.type(inMain().getByLabelText('Your name'), 'Jean Baptiste');
    await user.type(inMain().getByLabelText('Email'), 'jean@example.com');
    await user.type(inMain().getByLabelText('Password'), 'short');
    await user.click(submit);
    expect(screen.getByText('Use at least 10 characters.')).toBeInTheDocument();
    await user.clear(inMain().getByLabelText('Password'));
    await user.type(inMain().getByLabelText('Password'), 'a-long-password-1');
    await user.click(submit);
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('jean@example.com')).toBeInTheDocument();
    const call = fake.client.auth.signUp.mock.calls[0] as unknown as [{ email: string; options: { data: unknown; emailRedirectTo: string } }];
    expect(call[0].email).toBe('jean@example.com');
    expect(call[0].options.data).toEqual({ display_name: 'Jean Baptiste' });
    expect(call[0].options.emailRedirectTo).toBe(`${window.location.origin}/account?welcome=1`);
  });

  it('never says whether an account exists when resetting a password', async () => {
    resetMemberForTests({ settled: true });
    fake.client.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error: { message: 'User not found', status: 400 } });
    const user = userEvent.setup();
    renderAt('/account/forgot-password');
    const submit = await screen.findByRole('button', { name: 'Send reset link' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.type(inMain().getByLabelText('Email'), 'nobody@example.com');
    await user.click(submit);
    expect(await screen.findByText(/has an account, a reset link is on its way/)).toHaveTextContent('If nobody@example.com has an account, a reset link is on its way.');
    expect(fake.client.auth.resetPasswordForEmail).toHaveBeenCalledWith('nobody@example.com', { redirectTo: `${window.location.origin}/account/reset-password` });
  });
});

describe('plans', () => {
  const base: MembershipRow = {
    id: 'r1', reference: 'JR-S-1001', kind: 'supporter', frequency: 'monthly', amount_cents: 500, total_cents: 500, method: 'Zelle', status: 'pending_payment',
    source: 'manual', created_at: '2026-11-30T00:00:00Z', paid_at: null, paid_through: null, cancel_at_period_end: false, cancel_requested_at: null,
  };
  const now = Date.parse('2026-12-01T00:00:00Z');

  it('gives the level the database gives', () => {
    expect(tierOf([base], now)).toBe(0);
    expect(tierOf([{ ...base, status: 'paid', paid_through: '2026-12-20T00:00:00Z' }], now)).toBe(1);
    expect(tierOf([{ ...base, status: 'cancelled', paid_through: '2026-12-20T00:00:00Z' }], now)).toBe(1);
    expect(tierOf([{ ...base, status: 'paid', paid_through: '2026-11-20T00:00:00Z' }], now)).toBe(0);
    expect(tierOf([{ ...base, status: 'paid', paid_through: '2026-12-20T00:00:00Z' }, { ...base, kind: 'vip', status: 'paid', paid_through: '2026-12-02T00:00:00Z' }], now)).toBe(2);
    expect(tierOf([{ ...base, kind: 'donation', status: 'paid', paid_through: '2026-12-20T00:00:00Z' }], now)).toBe(0);
  });

  it('describes where a plan stands', () => {
    expect(rowState(base, now)).toBe('pending');
    expect(rowState({ ...base, status: 'paid', paid_through: '2026-12-20T00:00:00Z' }, now)).toBe('active');
    expect(rowState({ ...base, status: 'paid', paid_through: '2026-11-20T00:00:00Z' }, now)).toBe('renewal_due');
    expect(rowState({ ...base, status: 'cancelled', paid_through: '2026-12-20T00:00:00Z' }, now)).toBe('ending');
    expect(rowState({ ...base, status: 'cancelled' }, now)).toBe('ended');
  });
});

describe('membership page', () => {
  function memberRpc(rows: MembershipRow[]) {
    fake.client.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'member_membership') return { data: rows, error: null };
      if (fn === 'member_payments') return { data: [], error: null };
      if (fn === 'member_profile') return { data: [{ member_no: 'JR-M-1003', display_name: 'Marie Joseph', credit_name: '', show_in_credits: false, created_at: '2026-11-30T00:00:00Z' }], error: null };
      return { data: 0, error: null };
    });
  }

  beforeEach(() => {
    storeSession();
    resetMemberForTests({ settled: true });
    fake.client.auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'member-token', expires_at: NOW_S() + 3600, user: { id: 'user-1', email: 'marie@example.com', email_confirmed_at: '2026-11-30T00:00:00Z', user_metadata: { display_name: 'Marie Joseph' } } } },
    });
    vi.mocked(api.submitPledge).mockClear();
  });

  it('shows how to pay a pending plan with the team’s details', async () => {
    withConfig({ membership: { enabled: true }, payments: { cashapp: '', zelle: 'pay@jamesreports.com', paypal: '', note: 'Put your reference in the memo.' } });
    memberRpc([
      { id: 'r1', reference: 'JR-S-1001', kind: 'supporter', frequency: 'monthly', amount_cents: 500, total_cents: 500, method: 'Zelle', status: 'pending_payment', source: 'manual', created_at: '2026-11-30T00:00:00Z', paid_at: null, paid_through: null, cancel_at_period_end: false, cancel_requested_at: null },
    ]);
    renderAt('/account/membership');
    expect(await screen.findByText('Awaiting your first payment')).toBeInTheDocument();
    expect(inMain().getByText(/with Zelle to/).textContent).toBe('Send $5 with Zelle to pay@jamesreports.com, with JR-S-1001 in the memo.');
    expect(inMain().getByText('Put your reference in the memo.')).toBeInTheDocument();
    // The Supporter plan is already requested; VIP can still be chosen.
    expect(inMain().queryByRole('button', { name: 'Choose Supporter' })).not.toBeInTheDocument();
    expect(inMain().getByRole('button', { name: 'Choose VIP' })).toBeInTheDocument();
  });

  it('joins a plan from the account', async () => {
    withConfig({ membership: { enabled: true } });
    memberRpc([]);
    const user = userEvent.setup();
    renderAt('/account/membership');
    await user.click(await screen.findByRole('button', { name: 'Choose Supporter' }));
    await user.click(inMain().getByRole('button', { name: 'Join Supporter' }));
    expect(inMain().getByText('Agree to the monthly payment to continue.')).toBeInTheDocument();
    await user.click(inMain().getByRole('checkbox', { name: /I’ll pay \$5 each month/ }));
    await user.click(inMain().getByRole('button', { name: 'Join Supporter' }));
    await waitFor(() => expect(api.submitPledge).toHaveBeenCalledWith(expect.objectContaining({ kind: 'supporter', frequency: 'monthly', amountCents: 500, method: 'Zelle', agreed: true })));
  });

  it('says plans open soon while accounts are closed', async () => {
    memberRpc([]);
    renderAt('/account/membership');
    expect(await screen.findByText('You have a free account. Paid plans open soon.')).toBeInTheDocument();
    expect(inMain().queryByRole('button', { name: /Choose/ })).not.toBeInTheDocument();
  });

  it('doesn’t tell a member who has a plan that plans open soon', async () => {
    memberRpc([
      { id: 'r1', reference: 'JR-VIP-1001', kind: 'vip', frequency: 'monthly', amount_cents: 4599, total_cents: 4599, method: 'Zelle', status: 'paid', source: 'manual', created_at: '2026-11-30T00:00:00Z', paid_at: '2026-11-30T00:00:00Z', paid_through: '2099-12-30T00:00:00Z', cancel_at_period_end: false, cancel_requested_at: null },
    ]);
    renderAt('/account/membership');
    expect(await screen.findByText('Your plan: VIP.')).toBeInTheDocument();
    expect(inMain().queryByText(/Paid plans open soon/)).not.toBeInTheDocument();
    expect(inMain().queryByText(/You have a free account/)).not.toBeInTheDocument();
  });
});

describe('VIP page', () => {
  it('sends visitors through an account once accounts are open', async () => {
    resetMemberForTests({ settled: true });
    withConfig({ membership: { enabled: true } });
    renderAt('/vip');
    const join = await screen.findByRole('link', { name: 'Create a free account' });
    expect(join).toHaveAttribute('href', `/account/sign-up?next=${encodeURIComponent('/account/membership?plan=vip')}`);
    expect(screen.getByRole('columnheader', { name: 'Supporter' })).toBeInTheDocument();
    expect(screen.queryByText(/audio feed/i)).not.toBeInTheDocument();
  });

  it('keeps the pledge form and hides the Supporter plan while accounts are closed', async () => {
    resetMemberForTests({ settled: true });
    renderAt('/vip');
    expect(await screen.findByRole('form', { name: 'VIP membership request' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Supporter' })).not.toBeInTheDocument();
  });
});

describe('paying for a plan by card', () => {
  beforeEach(() => {
    storeSession();
    resetMemberForTests({ settled: true });
    fake.client.auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'member-token', expires_at: NOW_S() + 3600, user: { id: 'user-1', email: 'marie@example.com', email_confirmed_at: '2026-11-30T00:00:00Z', user_metadata: { display_name: 'Marie Joseph' } } } },
    });
    fake.client.rpc.mockImplementation(async (fn: string) => (fn === 'member_membership' || fn === 'member_payments' ? { data: [], error: null } : fn === 'member_profile' ? { data: [{ member_no: 'JR-M-1003', display_name: 'Marie Joseph', credit_name: '', show_in_credits: false, created_at: '2026-11-30T00:00:00Z' }], error: null } : { data: 0, error: null }));
    withConfig({ membership: { enabled: true } });
    vi.mocked(api.submitPledge).mockClear();
  });

  it('opens Stripe Checkout when card payments are connected', async () => {
    vi.mocked(checkout.startCheckout).mockResolvedValueOnce({ url: 'https://checkout.stripe.com/c/pay/cs_test_vip' });
    const assign = vi.spyOn(checkout.goTo, 'assign').mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderAt('/account/membership');
    await user.click(await screen.findByRole('button', { name: 'Choose VIP' }));
    await user.click(inMain().getByRole('button', { name: 'Card' }));
    await user.click(inMain().getByRole('checkbox', { name: /I’ll pay \$45\.99 each month/ }));
    await user.click(inMain().getByRole('button', { name: 'Join VIP' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_vip'));
    expect(checkout.startCheckout).toHaveBeenCalledWith({ purpose: 'vip' });
    expect(api.submitPledge).not.toHaveBeenCalled();
    assign.mockRestore();
  });

  it('falls back to the team’s card link while Stripe isn’t connected', async () => {
    const user = userEvent.setup();
    renderAt('/account/membership');
    await user.click(await screen.findByRole('button', { name: 'Choose Supporter' }));
    await user.click(inMain().getByRole('button', { name: 'Card' }));
    await user.click(inMain().getByRole('checkbox', { name: /I’ll pay \$5 each month/ }));
    await user.click(inMain().getByRole('button', { name: 'Join Supporter' }));
    await waitFor(() => expect(api.submitPledge).toHaveBeenCalledWith(expect.objectContaining({ kind: 'supporter', method: 'Card' })));
  });
});
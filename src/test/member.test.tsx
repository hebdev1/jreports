import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { MEMBER_AUTH_KEY, getMemberState, memberAccessToken, readMemberSession, resetMemberForTests, safeNext, setMemberSession } from '../lib/member/session';
import { clearResourceCache, useResource } from '../lib/resource';
import { DEFAULT_CONFIG, type SiteConfig } from '../lib/siteConfig';
import { memberFetch } from '../lib/supabase';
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

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    fetchEpisodes: vi.fn(async () => []),
    fetchReports: vi.fn(async () => []),
    fetchArchive: vi.fn(async () => []),
    fetchSponsors: vi.fn(async () => []),
    fetchSiteConfig: vi.fn(),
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
  it('stays hidden until accounts open', async () => {
    renderAt('/');
    expect(await screen.findAllByRole('link', { name: /donate/i })).not.toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('offers sign-in once accounts are open', async () => {
    withConfig({ membership: { enabled: true } });
    renderAt('/');
    const links = await screen.findAllByRole('link', { name: 'Sign in' });
    expect(links[0]).toHaveAttribute('href', '/account/sign-in');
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

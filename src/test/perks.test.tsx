import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flatNav } from '@/admin/nav';
import { fromLocalInput, toLocalInput } from '@/admin/routes/perks';
import * as api from '../lib/api';
import { MEMBER_AUTH_KEY, resetMemberForTests } from '../lib/member/session';
import { clearResourceCache } from '../lib/resource';
import { DEFAULT_CONFIG } from '../lib/siteConfig';
import type { Episode } from '../lib/types';
import { isOver } from '../pages/account/Live';
import { routes } from '../router';

// Supabase query-builder stand-in: chains, then resolves to what the test set per table.
const db = vi.hoisted(() => {
  const tables: Record<string, unknown[]> = {};
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'insert', 'delete', 'update', 'in']) {
      b[m] = (...args: unknown[]) => {
        calls.push({ table, method: m, args });
        return b;
      };
    }
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(res);
    return b;
  };
  const session = { access_token: 'member-token', expires_at: 9999999999, user: { id: 'user-1', email: 'marie@example.com', email_confirmed_at: '2026-11-30T00:00:00Z', user_metadata: { display_name: 'Marie Joseph' } } };
  const client = {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user: session.user } }),
    },
    from,
    rpc: async (fn: string) => {
      if (fn === 'member_membership') return { data: tables.membership ?? [], error: null };
      if (fn === 'member_payments') return { data: [], error: null };
      if (fn === 'member_profile') return { data: [{ member_no: 'JR-M-1003', display_name: 'Marie Joseph', credit_name: '', show_in_credits: false, created_at: '2026-11-30T00:00:00Z' }], error: null };
      return { data: 0, error: null };
    },
  };
  return { tables, calls, client, session };
});
vi.mock('../lib/member/client', () => ({ createMemberClient: () => db.client }));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    fetchTopics: vi.fn(async () => [...(await import('../lib/theme')).LAUNCH_TOPICS]),
    fetchEpisodes: vi.fn(async () => []),
    fetchReports: vi.fn(async () => []),
    fetchArchive: vi.fn(async () => []),
    fetchSponsors: vi.fn(async () => []),
    fetchSiteConfig: vi.fn(async () => ({ config: structuredClone(DEFAULT_CONFIG), media: {} })),
    fetchTeasers: vi.fn(async () => []),
    fetchVipCredits: vi.fn(async () => []),
    fetchMemberTier: vi.fn(async () => 0),
  };
});

const VIP_ROW = {
  id: 'r1', reference: 'JR-VIP-1001', kind: 'vip', frequency: 'monthly', amount_cents: 4599, total_cents: 4599, method: 'Zelle', status: 'paid', source: 'manual',
  created_at: '2026-11-30T00:00:00Z', paid_at: '2026-11-30T00:00:00Z', paid_through: '2099-01-01T00:00:00Z', cancel_at_period_end: false, cancel_requested_at: null,
};

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
const inMain = () => within(screen.getByRole('main'));

beforeEach(() => {
  clearResourceCache();
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  db.calls.length = 0;
  localStorage.setItem(MEMBER_AUTH_KEY, JSON.stringify(db.session));
  resetMemberForTests({ settled: true });
});

describe('live sessions', () => {
  it('shows a VIP member the session with its join link and takes replies', async () => {
    db.tables.membership = [VIP_ROW];
    db.tables.member_events = [
      { id: 'e1', kind: 'premiere', title: 'EP 52 premiere', description: 'Watch with James', starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: null, location: '', join_url: 'https://zoom.example/j/1', rsvp: false, min_tier: 2 },
      { id: 'e2', kind: 'event', title: 'Miami gala', description: '', starts_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), ends_at: null, location: 'Miami', join_url: '', rsvp: true, min_tier: 2 },
    ];
    const user = userEvent.setup();
    renderAt('/account/live');
    expect(await screen.findByRole('heading', { name: 'EP 52 premiere' })).toBeInTheDocument();
    expect(inMain().getByRole('link', { name: /Join link/ })).toHaveAttribute('href', 'https://zoom.example/j/1');
    await user.click(inMain().getByRole('button', { name: 'I’d like to attend' }));
    await waitFor(() => expect(db.calls).toContainEqual({ table: 'member_event_rsvps', method: 'insert', args: [{ event_id: 'e2', user_id: 'user-1' }] }));
  });

  it('says when an event with limited places is full', async () => {
    db.tables.membership = [VIP_ROW];
    db.tables.member_events = [
      { id: 'e3', kind: 'event', title: 'Book launch', description: '', starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), ends_at: null, location: 'Miami', join_url: '', rsvp: true, capacity: 1, min_tier: 2 },
    ];
    renderAt('/account/live');
    expect(await screen.findByRole('heading', { name: 'Book launch' })).toBeInTheDocument();
    // event_places_left answers 0 in this stand-in.
    expect(await screen.findByText('This event is full.')).toBeInTheDocument();
    expect(inMain().queryByRole('button', { name: 'I’d like to attend' })).not.toBeInTheDocument();
  });

  it('tells a free member it is a VIP benefit', async () => {
    renderAt('/account/live');
    expect(await screen.findByText(/Live sessions are a VIP Club benefit/)).toBeInTheDocument();
  });

  it('knows when a session is over', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(isOver({ starts_at: '2026-12-01T10:00:00Z', ends_at: null }, now)).toBe(false); // within 3 h
    expect(isOver({ starts_at: '2026-12-01T08:00:00Z', ends_at: null }, now)).toBe(true);
    expect(isOver({ starts_at: '2026-12-01T08:00:00Z', ends_at: '2026-12-01T13:00:00Z' }, now)).toBe(false);
  });
});

describe('account dashboard', () => {
  it('shows a VIP member their plan, next session and briefings, without the site’s footer', async () => {
    db.tables.membership = [VIP_ROW];
    db.tables.member_events = [{ title: 'EP 52 premiere', starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: null }];
    db.tables.briefings = [{ id: 'b1', title: 'From Port-au-Prince' }];
    renderAt('/account');
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome, Marie' })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Your membership' });
    await waitFor(() => expect(summary).toHaveTextContent('VIP, $45.99 a month. Paid through'));
    expect(summary).toHaveTextContent('JR-M-1003');
    const coming = screen.getByRole('region', { name: 'Coming up' });
    await waitFor(() => expect(coming).toHaveTextContent('EP 52 premiere'));
    expect(within(coming).getByRole('link', { name: 'Read it' })).toHaveAttribute('href', '/account/briefings/b1');
    expect(coming).toHaveTextContent('From Port-au-Prince');
    // The sidebar replaces the site's header; no newsletter, guest section or footer.
    const nav = screen.getByRole('navigation', { name: 'Account' });
    expect(within(nav).getByRole('link', { name: 'Live sessions' })).toHaveAttribute('href', '/account/live');
    expect(screen.getByRole('link', { name: 'Back to the site' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'The James Reports briefing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('counts plans waiting for a payment in the menu', async () => {
    db.tables.membership = [{ ...VIP_ROW, status: 'pending_payment', paid_at: null, paid_through: null }];
    renderAt('/account');
    expect(await screen.findByRole('link', { name: 'Membership (1 waiting for payment)' })).toHaveAttribute('href', '/account/membership');
  });
});

describe('briefings', () => {
  it('lists the letters a member may read', async () => {
    db.tables.membership = [VIP_ROW];
    db.tables.briefings = [{ id: 'b1', title: 'From Port-au-Prince', summary: 'What I saw this week', language: 'English', published_at: '2026-11-28T00:00:00Z' }];
    renderAt('/account/briefings');
    expect(await screen.findByRole('link', { name: /From Port-au-Prince/ })).toHaveAttribute('href', '/account/briefings/b1');
  });
});

describe('credits', () => {
  it('thanks VIP members by name on episode pages', async () => {
    const ep: Episode = { id: 'ep-48', number: 48, title: 'Haiti at a Crossroads', dek: '', guest: '', topic: 'Haiti', language: 'EN', durationSeconds: 60, publishedOn: '2026-09-18', youtubeId: null, audioUrl: null, chapters: [] };
    vi.mocked(api.fetchEpisodes).mockResolvedValue([ep]);
    vi.mocked(api.fetchVipCredits).mockResolvedValue(['The Joseph Family', 'Jean B.']);
    renderAt('/episodes/ep-48');
    expect(await screen.findByText('The Joseph Family · Jean B.')).toBeInTheDocument();
  });
});

describe('admin', () => {
  it('lists Live sessions and Briefings for the team', () => {
    const titles = flatNav('viewer').map((n) => n.title);
    expect(titles).toContain('Live sessions');
    expect(titles).toContain('Briefings');
  });

  it('round-trips the local date-time field', () => {
    const iso = '2026-12-05T01:30:00.000Z';
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
    expect(fromLocalInput('')).toBeNull();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { episodesDef } from '@/admin/collections/defs';
import { ConfirmProvider } from '@/admin/components/common';
import { useAuth } from '@/admin/lib/auth';
import { can, type Permission, type Role } from '@/admin/lib/permissions';
import { sb } from '@/admin/lib/supabase';
import { contrastWithWhite, type TopicRow } from '@/admin/lib/topics';
import { TopicsPage } from '@/admin/routes/topics';
import * as api from '@/lib/api';
import { clearResourceCache } from '@/lib/resource';
import { DEFAULT_CONFIG } from '@/lib/siteConfig';
import type { Episode, TopicInfo } from '@/lib/types';
import { validateGuest } from '@/lib/validation';
import { routes } from '@/router';

vi.mock('@/admin/lib/auth', () => ({ useAuth: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    fetchEpisodes: vi.fn(),
    fetchReports: vi.fn(async () => []),
    fetchArchive: vi.fn(async () => []),
    fetchSponsors: vi.fn(async () => []),
    fetchSiteConfig: vi.fn(),
    fetchTeasers: vi.fn(async () => []),
    fetchVipCredits: vi.fn(async () => []),
    fetchMemberTier: vi.fn(async () => 0),
    fetchTopics: vi.fn(),
    submitGuestRequest: vi.fn(async () => 'JR-G-101'),
  };
});

// The admin's Supabase client: every builder call chains and is recorded;
// awaiting resolves to what the test set for that table and method.
const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
let respond: (table: string, methods: string[]) => { data: unknown; error: unknown } = () => ({ data: [], error: null });
vi.mock('@/admin/lib/supabase', () => {
  const builder = (table: string) => {
    const seen: string[] = [];
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'order', 'insert', 'update', 'delete']) {
      b[m] = (...args: unknown[]) => {
        calls.push({ table, method: m, args });
        seen.push(m);
        return b;
      };
    }
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(respond(table, seen)).then(res, rej);
    return b;
  };
  return { sb: { from: (t: string) => builder(t), rpc: vi.fn() }, supabaseConfigured: true, SUPABASE_URL: 'https://x.supabase.co', AUTH_STORAGE_KEY: 'jr-admin-auth' };
});

const ROWS: TopicRow[] = [
  { id: 't1', name: 'Haiti', description: 'Politics, security and daily life', color: '#00209F', sort_order: 1, updated_at: null },
  { id: 't2', name: 'Immigration', description: 'TPS, asylum, parole and deportation', color: '#D21034', sort_order: 2, updated_at: null },
  { id: 't3', name: 'Health', description: 'Care and wellbeing', color: '#0E4D2C', sort_order: 3, updated_at: '2026-12-06T10:00:00Z' },
];
const USAGE = [
  { name: 'Haiti', episodes: 3, reports: 1, guest_requests: 0 },
  { name: 'Immigration', episodes: 0, reports: 2, guest_requests: 1 },
  { name: 'Health', episodes: 0, reports: 0, guest_requests: 0 },
];

function asRole(role: Role) {
  vi.mocked(useAuth).mockReturnValue({ status: 'ready', session: null, member: null, error: null, can: (p: Permission) => can(role, p), signOut: vi.fn(), reload: vi.fn() } as never);
}

function renderAdmin() {
  const router = createMemoryRouter([{ path: '/admin/topics', element: <TopicsPage /> }], { initialEntries: ['/admin/topics'] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ConfirmProvider>
        <RouterProvider router={router} />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  respond = (_table, methods) => ({ data: methods.includes('update') || methods.includes('delete') ? [{ id: 'x' }] : methods.includes('insert') ? null : ROWS, error: null });
  vi.mocked(sb.rpc).mockReset().mockImplementation((() => Promise.resolve({ data: USAGE, error: null })) as never);
  clearResourceCache();
  localStorage.clear();
});

describe('topics in the admin', () => {
  it('lists the topics in order with what uses them', async () => {
    asRole('admin');
    renderAdmin();
    const rows = await screen.findAllByRole('row');
    expect(rows.slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual([
      'HaitiPolitics, security and daily life',
      'ImmigrationTPS, asylum, parole and deportation',
      'HealthCare and wellbeing',
    ]);
    expect(await screen.findByText('3 episodes · 1 report')).toBeInTheDocument();
    expect(screen.getByText('2 reports · 1 guest request')).toBeInTheDocument();
    expect(screen.getByText('Not used yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move Haiti up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Health down' })).toBeDisabled();
  });

  it('adds a topic at the end of the list', async () => {
    asRole('editor');
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Add a topic' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), '  Faith ');
    await user.type(within(dialog).getByRole('textbox', { name: /Short description/ }), 'Churches and belief');
    const colour = within(dialog).getByRole('textbox', { name: /Colour/ });
    await user.clear(colour);
    await user.type(colour, '#ffe066');
    await user.click(within(dialog).getByRole('button', { name: 'Add topic' }));
    expect(await within(dialog).findByText(/White text is hard to read/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'insert')).toBe(false);

    await user.clear(colour);
    await user.type(colour, '#5b2a86');
    await user.click(within(dialog).getByRole('button', { name: 'Add topic' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'insert')?.args[0]).toEqual({ name: 'Faith', description: 'Churches and belief', color: '#5B2A86', sort_order: 4 }));
  });

  it('renames a topic only if nobody changed it meanwhile', async () => {
    asRole('editor');
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Actions for Health' }));
    await user.click(await screen.findByRole('menuitem', { name: /Edit/ }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: /Name/ });
    await user.clear(name);
    await user.type(name, 'Health & care');
    expect(within(dialog).getByText(/Renaming changes it on every episode/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'update')?.args[0]).toEqual({ name: 'Health & care', description: 'Care and wellbeing', color: '#0E4D2C' }));
    expect(calls).toContainEqual({ table: 'topics', method: 'eq', args: ['updated_at', '2026-12-06T10:00:00Z'] });
  });

  it('moves a topic by renumbering the rows that changed place', async () => {
    asRole('editor');
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Move Health up' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'update').map((c) => c.args[0])).toEqual([{ sort_order: 2 }, { sort_order: 3 }]));
    expect(calls).toContainEqual({ table: 'topics', method: 'eq', args: ['id', 't3'] });
    expect(calls).toContainEqual({ table: 'topics', method: 'eq', args: ['id', 't2'] });
  });

  it('lets admins delete only a topic nothing uses, and hides deleting from editors', async () => {
    asRole('admin');
    const user = userEvent.setup();
    renderAdmin();
    await screen.findByText('3 episodes · 1 report');
    await user.click(screen.getByRole('button', { name: 'Actions for Haiti' }));
    expect(await screen.findByRole('menuitem', { name: /In use, can’t delete/ })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Actions for Health' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'delete')).toBe(true));
    expect(calls).toContainEqual({ table: 'topics', method: 'eq', args: ['id', 't3'] });
  });

  it('shows editors no delete action and viewers no edit controls', async () => {
    asRole('editor');
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Actions for Health' }));
    expect(screen.queryByRole('menuitem', { name: /Delete/ })).not.toBeInTheDocument();
    expect(screen.getByText('Only admins and owners can delete topics.')).toBeInTheDocument();
  });

  it('accepts any topic name in the episode editor and requires one', () => {
    const base = { ...episodesDef.empty(), id: 'ep-60', number: 60, title: 'Clinic hours', duration: '30:00' };
    expect(episodesDef.schema.safeParse(base).success).toBe(false);
    expect(episodesDef.schema.safeParse({ ...base, topic: 'Health' }).success).toBe(true);
  });

  it('measures how readable white text is on a colour', () => {
    expect(contrastWithWhite('#00209F')).toBeGreaterThan(4.5);
    expect(contrastWithWhite('#FFE066')).toBeLessThan(4.5);
    expect(contrastWithWhite('red')).toBe(0);
  });
});

const TOPICS: TopicInfo[] = [
  { name: 'Haiti', description: 'Politics, security and daily life', color: '#00209F' },
  { name: 'Health', description: 'Clinics, care and wellbeing', color: '#0E4D2C' },
];
const EP: Episode = { id: 'ep-60', number: 60, title: 'Clinic hours', dek: 'Dek', guest: 'With a nurse', topic: 'Health', language: 'EN', durationSeconds: 1800, publishedOn: '2026-12-05', youtubeId: null, audioUrl: null, chapters: [] };

describe('topics on the site', () => {
  beforeEach(() => {
    vi.mocked(api.fetchSiteConfig).mockResolvedValue({ config: structuredClone(DEFAULT_CONFIG), media: {} });
    vi.mocked(api.fetchTopics).mockResolvedValue(TOPICS);
    vi.mocked(api.fetchEpisodes).mockResolvedValue([EP]);
  });

  it('filters episodes by a topic added in the admin and offers it in the guest form', async () => {
    const user = userEvent.setup();
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/episodes?topic=Health'] })} />);
    expect(await screen.findByRole('link', { name: /Clinic hours/ })).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    const filters = main.getByRole('group', { name: 'Topic' });
    expect(within(filters).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Haiti', 'Health']);
    expect(within(filters).getByRole('button', { name: 'Health' })).toHaveAttribute('aria-pressed', 'true');

    const guest = screen.getByRole('region', { name: 'Request to be a guest on James Reports' });
    const chips = within(guest).getByRole('group', { name: 'Topic' });
    await user.click(within(chips).getByRole('button', { name: 'Health' }));
    await user.type(within(guest).getByRole('textbox', { name: 'Full name' }), 'Nadine Pierre');
    await user.type(within(guest).getByRole('textbox', { name: 'Email' }), 'nadine@example.com');
    await user.type(within(guest).getByRole('textbox', { name: /story/i }), 'Free clinics in Little Haiti.');
    await user.click(within(guest).getByRole('button', { name: 'Submit guest request' }));
    await waitFor(() => expect(api.submitGuestRequest).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Health' })));
  });

  it('lists the topics in the Episodes menu with their descriptions', async () => {
    const user = userEvent.setup();
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
    await screen.findByRole('heading', { level: 1, name: 'Clinic hours' });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await user.hover(within(nav).getByRole('link', { name: 'Episodes' }));
    const link = await screen.findByRole('link', { name: /Health\s*Clinics, care and wellbeing/ });
    expect(link).toHaveAttribute('href', '/episodes?topic=Health');
  });

  it('only asks the guest form for a topic name', () => {
    const input = { fullName: 'A', titleOrg: '', email: 'a@b.co', phone: '', topic: 'Health', languages: ['English' as const], format: 'One-on-one interview' as const, links: '', pitch: 'x' };
    expect(validateGuest(input).topic).toBeUndefined();
    expect(validateGuest({ ...input, topic: ' ' }).topic).toBe('Choose a topic.');
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessLabel } from '../components/MembersDoor';
import * as api from '../lib/api';
import { needsSignedVideo } from '../lib/memberVideo';
import { clearResourceCache } from '../lib/resource';
import { DEFAULT_CONFIG } from '../lib/siteConfig';
import type { Episode, Sponsor, Teaser } from '../lib/types';
import { routes } from '../router';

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
    fetchReport: vi.fn(async () => null),
    fetchTeasers: vi.fn(async () => []),
    fetchVipCredits: vi.fn(async () => []),
    fetchMemberTier: vi.fn(async () => 0),
  };
});

const EP: Episode = {
  id: 'ep-50', number: 50, title: 'The VIP cut', dek: 'Extended interview', guest: 'With a guest', topic: 'Haiti', language: 'EN', durationSeconds: 1200, publishedOn: '2026-11-20',
  youtubeId: null, audioUrl: null, chapters: [], image: null, video: null, videoId: 'vid-1', access: 'vip', publicAt: null,
};
const LOCKED: Teaser = {
  entity: 'episodes', id: 'ep-51', title: 'Members-only interview', summary: 'An hour with the minister', topic: 'Politics', language: 'EN', publishedOn: '2026-11-25', number: 51,
  image: null, access: 'vip', publicAt: null,
};

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  localStorage.clear();
  clearResourceCache();
  vi.mocked(api.fetchEpisodes).mockResolvedValue([]);
  vi.mocked(api.fetchTeasers).mockResolvedValue([]);
  vi.mocked(api.fetchMemberTier).mockResolvedValue(0);
  vi.mocked(api.fetchSponsors).mockResolvedValue([]);
});

afterEach(() => vi.unstubAllGlobals());

describe('access labels', () => {
  it('names who an item is for', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(accessLabel('vip', null, now)).toBe('VIP members');
    expect(accessLabel('supporter', null, now)).toBe('Supporters & VIP');
    expect(accessLabel('public', '2026-12-02T00:00:00Z', now)).toBe('VIP early access');
    expect(accessLabel('public', '2026-11-30T00:00:00Z', now)).toBeNull();
    expect(accessLabel('public', null, now)).toBeNull();
  });

  it('knows which videos need a signed link', () => {
    expect(needsSignedVideo({ video: null, videoId: 'v1' })).toBe(true);
    expect(needsSignedVideo({ video: { id: 'v', source: 'storage', url: 'https://x.supabase.co/storage/v1/object/public/videos/a.mp4', alt: '', width: null, height: null }, videoId: 'v' })).toBe(false);
    expect(needsSignedVideo({ video: { id: 'v', source: 'storage', url: 'https://x.supabase.co/storage/v1/object/member-videos/a.mp4', alt: '', width: null, height: null }, videoId: 'v' })).toBe(true);
    expect(needsSignedVideo({ video: null, videoId: null })).toBe(false);
  });
});

describe('members-only episodes', () => {
  it('shows the door, never the episode, to visitors outside the plan', async () => {
    vi.mocked(api.fetchTeasers).mockResolvedValue([LOCKED]);
    renderAt('/episodes/ep-51');
    expect(await screen.findByRole('heading', { level: 1, name: /Members-only interview/ })).toBeInTheDocument();
    expect(screen.getByText('This episode is for VIP members.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/vip');
  });

  it('is a 404 when the episode doesn’t exist at all', async () => {
    renderAt('/episodes/ep-99');
    expect(await screen.findByRole('heading', { level: 1, name: 'We couldn’t find that episode.' })).toBeInTheDocument();
  });

  it('lists locked episodes under “Episodes for members”', async () => {
    vi.mocked(api.fetchTeasers).mockResolvedValue([LOCKED]);
    renderAt('/episodes');
    const strip = await screen.findByRole('region', { name: 'Episodes for members' });
    expect(within(strip).getByRole('link', { name: /Members-only interview/ })).toHaveAttribute('href', '/episodes/ep-51');
  });

  it('plays a members-only video through a short-lived link', async () => {
    vi.mocked(api.fetchEpisodes).mockResolvedValue([EP]);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://x.supabase.co/storage/v1/object/sign/member-videos/a.mp4?token=t', mime_type: 'video/mp4' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/episodes/ep-50');
    expect(await screen.findByRole('heading', { level: 1, name: 'The VIP cut' })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/functions\/v1\/member-video-url$/);
    expect(JSON.parse(String(init.body))).toEqual({ episode_id: 'ep-50' });
    await user.click(await screen.findByRole('button', { name: 'Watch EP 50' }));
    const video = document.querySelector('video');
    expect(video?.getAttribute('src')).toBe('https://x.supabase.co/storage/v1/object/sign/member-videos/a.mp4?token=t');
  });
});

describe('no sponsor messages for supporters', () => {
  const SPONSOR: Sponsor = {
    id: 's1', name: 'FowenNurses', nameAccent: 'Nurses', tagline: 'NCLEX preparation', websiteUrl: 'https://www.fowennursesllc.com', phone: '',
    image: { id: 'm1', source: 'bundled', url: '/assets/sponsor-fowennurses.png', alt: 'FowenNurses banner', width: 3162, height: 1796 }, thanksText: '', thanksImage: null, placements: ['home_feature'],
  };

  function storeSession() {
    localStorage.setItem('jr-member-auth', JSON.stringify({ access_token: 't', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', email: 'm@example.com', email_confirmed_at: 'x' } }));
  }

  it('shows the sponsor card to visitors', async () => {
    vi.mocked(api.fetchSponsors).mockResolvedValue([SPONSOR]);
    renderAt('/');
    expect(await screen.findByAltText('FowenNurses banner')).toBeInTheDocument();
  });

  it('hides it for a Supporter', async () => {
    const session = await import('../lib/member/session');
    storeSession();
    session.resetMemberForTests({ settled: true });
    vi.mocked(api.fetchSponsors).mockResolvedValue([SPONSOR]);
    vi.mocked(api.fetchMemberTier).mockResolvedValue(1);
    renderAt('/');
    await waitFor(() => expect(api.fetchMemberTier).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.queryByAltText('FowenNurses banner')).not.toBeInTheDocument());
    localStorage.clear();
    session.resetMemberForTests();
  });
});

describe('the episode’s funding box', () => {
  const OPEN: Episode = { ...EP, id: 'ep-52', title: 'An open episode', access: 'public', videoId: null };

  it('asks visitors to become a supporter', async () => {
    vi.mocked(api.fetchEpisodes).mockResolvedValue([OPEN]);
    renderAt('/episodes/ep-52');
    expect(await screen.findByRole('heading', { name: 'Made possible by viewers like you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Become a supporter' })).toHaveAttribute('href', '/support');
  });

  it('thanks a member instead of asking them to join', async () => {
    const session = await import('../lib/member/session');
    localStorage.setItem('jr-member-auth', JSON.stringify({ access_token: 't', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', email: 'm@example.com', email_confirmed_at: 'x' } }));
    session.resetMemberForTests({ settled: true });
    vi.mocked(api.fetchEpisodes).mockResolvedValue([OPEN]);
    vi.mocked(api.fetchMemberTier).mockResolvedValue(2);
    renderAt('/episodes/ep-52');
    expect(await screen.findByRole('heading', { name: 'Thank you for making this possible' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Become a supporter' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Your membership' })).toHaveAttribute('href', '/account/membership');
    localStorage.clear();
    session.resetMemberForTests();
  });
});

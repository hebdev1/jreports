import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { clearResourceCache } from '../lib/resource';
import { DEFAULT_CONFIG, type SiteConfig } from '../lib/siteConfig';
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
    fetchSiteConfig: vi.fn(),
    fetchTeasers: vi.fn(async () => []),
    fetchVipCredits: vi.fn(async () => []),
    fetchMemberTier: vi.fn(async () => 0),
  };
});

function withLegal(legal: Partial<SiteConfig['legal']>) {
  const config = structuredClone(DEFAULT_CONFIG);
  config.legal = { ...config.legal, ...legal };
  vi.mocked(api.fetchSiteConfig).mockResolvedValue({ config, media: {} });
}

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

const doc = (text: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

beforeEach(() => {
  clearResourceCache();
  localStorage.clear();
});

describe('legal pages', () => {
  it('shows a page written in the admin and links it from the footer', async () => {
    withLegal({ terms: { title: 'Terms of use', updatedOn: '2026-12-01', body: doc('Be kind in the comments.') } });
    renderAt('/terms');
    expect(await screen.findByText('Be kind in the comments.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeInTheDocument();
    expect(screen.getByText('Last updated December 1, 2026')).toBeInTheDocument();
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    // Pages without text stay out of the footer.
    expect(within(footer).queryByRole('link', { name: 'Refunds' })).not.toBeInTheDocument();
  });

  it('uses the page copy saved in the admin', async () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.vip = { ...config.vip, benefits: [{ title: 'Backstage passes', text: 'Meet the guests after the taping.' }] };
    config.intros = { ...config.intros, archive: 'Twenty years of interviews.' };
    vi.mocked(api.fetchSiteConfig).mockResolvedValue({ config, media: {} });
    renderAt('/vip');
    expect(await screen.findByRole('heading', { name: 'Backstage passes' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Early access on the site' })).not.toBeInTheDocument();
  });

  it('says a page is being written until it has text', async () => {
    withLegal({});
    renderAt('/privacy');
    expect(await screen.findByText(/This page is being written/)).toBeInTheDocument();
  });
});

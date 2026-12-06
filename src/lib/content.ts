import { fetchArchive, fetchEpisodes, fetchMemberTier, fetchReports, fetchSiteConfig, fetchSponsors, fetchTeasers, fetchTopics, fetchVipCredits } from './api';
import { useMember } from './member/session';
import { useResource } from './resource';
import { DEFAULT_CONFIG, type ImageSlot, type SiteConfig } from './siteConfig';
import { C, LAUNCH_TOPICS } from './theme';
import type { PublicMedia, TopicInfo } from './types';

export const useEpisodes = () => useResource('episodes', fetchEpisodes);
export const useReports = () => useResource('reports', fetchReports);
export const useArchive = () => useResource('archive', fetchArchive);
export const useSponsors = () => useResource('sponsors', fetchSponsors);
export const useSiteConfig = () => useResource('config', fetchSiteConfig);
/** Members-only and early-access items the visitor can't open yet. */
export const useTeasers = () => useResource('teasers', fetchTeasers);
/** VIP members thanked in the credits. */
export const useVipCredits = () => useResource('credits', fetchVipCredits);

/** The topics in display order: the list managed in the admin once loaded, the launch topics meanwhile. */
export function useTopics(): readonly TopicInfo[] {
  const r = useResource('topics', fetchTopics);
  return r.status === 'ready' ? r.data : LAUNCH_TOPICS;
}

/** The cover colour of a topic (the site's ink colour for a name that isn't in the list). */
export function useTopicColor(): (name: string) => string {
  const topics = useTopics();
  return (name) => topics.find((t) => t.name === name)?.color ?? C.ink;
}

/** The visitor's plan level: 0 free or signed out, 1 Supporter, 2 VIP. */
export function useMemberTier(): 0 | 1 | 2 {
  const member = useMember();
  const signedIn = member.status === 'signed_in';
  const r = useResource(signedIn ? 'tier' : 'tier:visitor', () => fetchMemberTier(signedIn));
  return r.status === 'ready' ? r.data : 0;
}

export interface ConfigView {
  /** Saved settings once loaded; the launch values while loading or if loading failed. */
  cfg: SiteConfig;
  status: 'loading' | 'error' | 'ready';
  retry: () => void;
  /** The image chosen for a fixed position: a media item, `null` for "use the original photo", `undefined` while unknown. */
  slot: (key: ImageSlot) => PublicMedia | null | undefined;
}

/**
 * Settings for the page chrome and fixed copy. Layout shows a visible notice
 * when they fail to load, so the launch values used meanwhile are never a
 * silent substitute.
 */
export function useConfig(): ConfigView {
  const r = useSiteConfig();
  if (r.status !== 'ready') {
    return { cfg: DEFAULT_CONFIG, status: r.status, retry: r.retry, slot: () => (r.status === 'error' ? null : undefined) };
  }
  const { config, media } = r.data;
  return {
    cfg: config,
    status: 'ready',
    retry: r.retry,
    slot: (key) => {
      const id = config.images[key];
      return id ? (media[id] ?? null) : null;
    },
  };
}

/** The YouTube channel used by every "Subscribe on YouTube" button. */
export const useChannelUrl = () => useConfig().cfg.social.youtube || DEFAULT_CONFIG.social.youtube;

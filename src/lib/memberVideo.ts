import { useEffect, useState } from 'react';
import { memberAccessToken } from './member/session';
import { readAdminToken } from './preview';
import type { Episode, PublicMedia } from './types';

/**
 * A members-only episode video, through a one-hour link from the
 * member-video-url function. The function reads the episode with the
 * visitor's own token, so it only answers people the database lets in.
 * The team's draft preview uses the admin session instead.
 */
export async function fetchMemberVideo(episodeId: string, preview = false): Promise<PublicMedia | null> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) return null;
  const token = preview ? readAdminToken() : await memberAccessToken();
  const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/member-video-url`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ episode_id: episodeId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { url?: string; mime_type?: string };
  if (!body.url) return null;
  return { id: `signed:${episodeId}`, source: 'storage', url: body.url, alt: '', width: null, height: null, mime_type: body.mime_type };
}

/** Whether an episode's video must be fetched through a signed link. */
export function needsSignedVideo(ep: Pick<Episode, 'video' | 'videoId'>): boolean {
  if (ep.video) return ep.video.url.includes('/storage/v1/object/member-videos/');
  return Boolean(ep.videoId);
}

/** The video to play: the public file, or a signed link fetched once per episode. */
export function useEpisodeVideo(ep: Pick<Episode, 'id' | 'video' | 'videoId'>, preview = false): { video: PublicMedia | null; loading: boolean } {
  const signed = needsSignedVideo(ep);
  const [state, setState] = useState<{ for: string; video: PublicMedia | null } | null>(null);
  useEffect(() => {
    if (!signed) return;
    let alive = true;
    fetchMemberVideo(ep.id, preview).then(
      (video) => alive && setState({ for: ep.id, video }),
      () => alive && setState({ for: ep.id, video: null }),
    );
    return () => {
      alive = false;
    };
  }, [ep.id, signed, preview]);
  if (!signed) return { video: ep.video ?? null, loading: false };
  if (!state || state.for !== ep.id) return { video: null, loading: true };
  return { video: state.video, loading: false };
}

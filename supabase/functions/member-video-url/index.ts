// A short-lived link to an episode's members-only video.
//
// The private "member-videos" bucket can't be read by visitors or members
// directly (a signed link they made themselves could last for years). This
// function:
// 1. Reads the episode *as the caller* (their token, or none for visitors),
//    so the database's own read rules decide whether they may see it:
//    VIP-only, Supporter-only and early-access episodes return no row to
//    people outside the plan.
// 2. Only then signs the video's file for one hour, with the secret key that
//    stays in this function's environment.
// Deployed with verify_jwt off because visitors have no token: an early-access
// episode becomes public later and its video must keep playing.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const LINK_SECONDS = 3600;
const EPISODE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return reply(500, { error: 'not_configured' });

  let body: { episode_id?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'invalid:body' });
  }
  const episodeId = typeof body.episode_id === 'string' ? body.episode_id : '';
  if (!EPISODE_ID.test(episodeId) || episodeId.length > 80) return reply(400, { error: 'invalid:episode_id' });

  // A user token is forwarded; anything else (no header, the publishable key) reads as a visitor.
  const authorization = req.headers.get('Authorization') ?? '';
  const userToken = /^Bearer eyJ/.test(authorization) ? authorization : null;
  const asCaller = createClient(url, anonKey, {
    global: userToken ? { headers: { Authorization: userToken } } : {},
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let { data: episode, error } = await asCaller.from('episodes').select('id, video_id').eq('id', episodeId).maybeSingle();
  if (error && userToken) {
    // An expired token: answer as a visitor rather than fail.
    const asVisitor = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    ({ data: episode, error } = await asVisitor.from('episodes').select('id, video_id').eq('id', episodeId).maybeSingle());
  }
  if (error) return reply(502, { error: 'lookup_failed' });
  if (!episode?.video_id) return reply(404, { error: 'not_found' });

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: media } = await admin.from('media_assets').select('path, url, visibility, mime_type, duration_seconds').eq('id', episode.video_id).maybeSingle();
  if (!media) return reply(404, { error: 'not_found' });
  if (media.visibility !== 'members') {
    return reply(200, { url: media.url, mime_type: media.mime_type, duration_seconds: media.duration_seconds, expires_in: null });
  }
  const { data: signed, error: signError } = await admin.storage.from('member-videos').createSignedUrl(media.path, LINK_SECONDS);
  if (signError || !signed?.signedUrl) return reply(502, { error: 'sign_failed' });
  return reply(200, { url: signed.signedUrl, mime_type: media.mime_type, duration_seconds: media.duration_seconds, expires_in: LINK_SECONDS });
});

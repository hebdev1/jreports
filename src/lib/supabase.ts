import { PostgrestClient } from '@supabase/postgrest-js';
import { memberAccessToken, memberTokenRejected } from './member/session';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/**
 * Sends the signed-in member's token with each request, so row-level security
 * shows members what their plan includes. If the server refuses the token
 * (expired or revoked), the request is repeated anonymously: the site keeps
 * working and the member's session is sorted out in the background.
 */
export const memberFetch: typeof fetch = async (input, init) => {
  const token = await memberAccessToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(input, { ...init, headers });
  if (res.status !== 401) return res;
  memberTokenRejected();
  headers.delete('Authorization');
  return fetch(input, { ...init, headers });
};

/**
 * The site reads content and calls the submission functions through
 * Supabase's data API client alone (no auth, realtime or storage code).
 * Null when the site was built without Supabase settings (see .env.example).
 */
export const supabase: PostgrestClient | null = url && key ? new PostgrestClient(`${url.replace(/\/$/, '')}/rest/v1`, { headers: { apikey: key }, fetch: memberFetch }) : null;

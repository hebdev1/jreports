import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { MEMBER_AUTH_KEY } from './session';

export type MemberClient = SupabaseClient;

/**
 * The member area's Supabase client (auth, data and functions). Loaded on
 * demand by ./session so visitors without an account never download it.
 * Only the publishable key is used; row-level security decides what a member
 * may read or change.
 */
export function createMemberClient(): MemberClient {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) throw new Error('not_configured');
  return createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: MEMBER_AUTH_KEY },
  });
}

import { useEffect, useSyncExternalStore } from 'react';
import type { MemberClient } from './client';

// The member's session, as the public site sees it.
//
// Visitors without an account never download the auth library: this module
// only reads what Supabase stored in localStorage. The auth client (./client,
// a separate chunk) loads when there is a stored session to keep fresh, on the
// /account pages, or when an emailed link brings tokens in the address bar.
//
// The key differs from the admin's ('jr-admin-auth'): the draft preview reads
// that one and must never run with a member's token.
export const MEMBER_AUTH_KEY = 'jr-member-auth';

export interface MemberUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
  displayName: string;
}

export type MemberState = { status: 'signed_out' } | { status: 'signed_in'; user: MemberUser };

interface StoredSession {
  access_token?: unknown;
  expires_at?: unknown;
  user?: { id?: unknown; email?: unknown; email_confirmed_at?: unknown; user_metadata?: { display_name?: unknown } };
}

export interface SessionLike {
  access_token: string;
  expires_at?: number;
  user: { id: string; email?: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> };
}

function toUser(u: StoredSession['user'] | SessionLike['user'] | undefined): MemberUser | null {
  if (!u || typeof u.id !== 'string') return null;
  const name = u.user_metadata?.display_name;
  return { id: u.id, email: typeof u.email === 'string' ? u.email : '', emailConfirmed: Boolean(u.email_confirmed_at), displayName: typeof name === 'string' ? name : '' };
}

/** The session Supabase stored for the member, if any (the access token may be expired). */
export function readMemberSession(): { token: string; expiresAt: number | null; user: MemberUser } | null {
  try {
    const raw = localStorage.getItem(MEMBER_AUTH_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession;
    const user = toUser(s.user);
    if (typeof s.access_token !== 'string' || !user) return null;
    return { token: s.access_token, expiresAt: typeof s.expires_at === 'number' ? s.expires_at : null, user };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------- store

let state: MemberState = { status: 'signed_out' };
let token: { value: string; expiresAt: number | null } | null = null;
const listeners = new Set<() => void>();
const identityListeners = new Set<() => void>();

function fromStorage() {
  const s = readMemberSession();
  state = s ? { status: 'signed_in', user: s.user } : { status: 'signed_out' };
  token = s ? { value: s.token, expiresAt: s.expiresAt } : null;
}
fromStorage();

function emit() {
  for (const l of listeners) l();
}

export function getMemberState(): MemberState {
  return state;
}

export function subscribeMember(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Called when the signed-in person changes (sign in, sign out, another account), so cached content reloads. */
export function onMemberIdentityChange(cb: () => void): () => void {
  identityListeners.add(cb);
  return () => identityListeners.delete(cb);
}

/** Applies a session from the auth client (or null when signed out). */
export function setMemberSession(session: SessionLike | null) {
  const before = state.status === 'signed_in' ? state.user.id : null;
  const user = session ? toUser(session.user) : null;
  if (session && user) {
    state = { status: 'signed_in', user };
    token = { value: session.access_token, expiresAt: session.expires_at ?? null };
  } else {
    state = { status: 'signed_out' };
    token = null;
  }
  const after = user?.id ?? null;
  emit();
  if (before !== after) for (const l of identityListeners) l();
}

export function useMember(): MemberState {
  return useSyncExternalStore(subscribeMember, getMemberState, getMemberState);
}

// ------------------------------------------------------------ auth client

let clientPromise: Promise<MemberClient> | null = null;
// True once the auth client has checked the stored session and any emailed
// link in the address bar. Pages that need a signed-in member wait for it, so a
// confirmation or reset link isn't mistaken for "signed out".
let settled = false;

function markSettled() {
  if (settled) return;
  settled = true;
  emit();
}

/** Loads the auth client once and keeps the store in sync with it. */
export function loadMemberClient(): Promise<MemberClient> {
  if (!clientPromise) {
    clientPromise = import('./client').then(async ({ createMemberClient }) => {
      const client = createMemberClient();
      client.auth.onAuthStateChange((_event, session) => {
        // Supabase asks not to await other calls inside this callback.
        setTimeout(() => setMemberSession(session as SessionLike | null), 0);
      });
      const { data } = await client.auth.getSession();
      setMemberSession((data.session as SessionLike | null) ?? null);
      markSettled();
      return client;
    });
    clientPromise.catch(() => {
      clientPromise = null;
      markSettled();
    });
  }
  return clientPromise;
}

export function isMemberSettled(): boolean {
  return settled;
}

/** Whether the signed-in state is final (see `settled`); loads the auth client if needed. */
export function useMemberSettled(): boolean {
  const value = useSyncExternalStore(subscribeMember, isMemberSettled, isMemberSettled);
  useEffect(() => {
    if (!value) void loadMemberClient().catch(() => undefined);
  }, [value]);
  return value;
}

/** Whether this page load needs the auth client right away. */
export function needsMemberClient(loc: { pathname: string; hash: string }): boolean {
  return state.status === 'signed_in' || loc.pathname === '/account' || loc.pathname.startsWith('/account/') || /(^|[#&])(access_token|error_code)=/.test(loc.hash);
}

const EXPIRY_MARGIN_MS = 30_000;

/**
 * The token to send with content requests, or null for anonymous ones.
 * An expired token waits (briefly) for the auth client to refresh it.
 */
export async function memberAccessToken(now = Date.now()): Promise<string | null> {
  if (state.status !== 'signed_in' || !token) return null;
  if (token.expiresAt === null || token.expiresAt * 1000 - EXPIRY_MARGIN_MS > now) return token.value;
  try {
    const client = await withTimeout(loadMemberClient(), 6000);
    const { data } = await withTimeout(client.auth.getSession(), 6000);
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** The server refused the member's token: drop it here and let the auth client sort the session out. */
export function memberTokenRejected() {
  token = null;
  void loadMemberClient()
    .then((c) => c.auth.refreshSession())
    .then(({ error }) => {
      if (error) setMemberSession(null);
    })
    .catch(() => setMemberSession(null));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** Test helper: re-read the stored session and forget the client. */
export function resetMemberForTests(opts: { settled?: boolean } = {}) {
  clientPromise = null;
  settled = opts.settled ?? false;
  fromStorage();
  emit();
}

/** A same-site path to return to after signing in; anything else goes to the account page. */
export function safeNext(raw: string | null | undefined, fallback = '/account'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || /^\/admin(\/|$|\?)/.test(raw)) return fallback;
  return raw;
}

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { MemberClient } from '../../lib/member/client';
import type { MembershipRow } from '../../lib/plans';

export interface MemberProfile {
  member_no: string;
  display_name: string;
  credit_name: string;
  show_in_credits: boolean;
  created_at: string;
}

/** The signed-in member's profile (created on the spot if it was missing). */
export function useProfileQuery(client: MemberClient | null | 'error') {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; profile: MemberProfile }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    setState({ status: 'loading' });
    void client.rpc('member_profile').then(({ data, error }) => {
      if (!alive) return;
      const row = Array.isArray(data) ? (data[0] as MemberProfile | undefined) : undefined;
      setState(error || !row ? { status: 'error' } : { status: 'ready', profile: row });
    });
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback((profile: MemberProfile) => setState({ status: 'ready', profile }), []);
  return { ...state, retry, set };
}

export interface MemberPayment {
  pledge_id: string;
  reference: string;
  kind: MembershipRow['kind'];
  amount_cents: number;
  period_start: string;
  period_end: string;
  paid_on: string;
}

// Pledges sent before the account existed are linked once per page load.
let claimed = false;

/** The member's memberships, gifts and payments. */
export function useMembershipQuery(client: MemberClient | null | 'error') {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: MembershipRow[]; payments: MemberPayment[] }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!client || client === 'error') return;
    let alive = true;
    (async () => {
      if (!claimed) {
        const { error } = await client.rpc('member_claim_pledges');
        if (!error) claimed = true;
      }
      const [rows, payments] = await Promise.all([client.rpc('member_membership'), client.rpc('member_payments')]);
      if (!alive) return;
      if (rows.error || payments.error) return setState({ status: 'error' });
      setState({ status: 'ready', rows: (rows.data ?? []) as MembershipRow[], payments: (payments.data ?? []) as MemberPayment[] });
    })().catch(() => alive && setState({ status: 'error' }));
    return () => {
      alive = false;
    };
  }, [client, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}

/**
 * The account frame (sidebar) loads the profile and memberships once and
 * shares them with the page, so a name saved on Profile or a plan paid on
 * Membership shows in the sidebar at once.
 */
export interface AccountData {
  profile: ReturnType<typeof useProfileQuery>;
  membership: ReturnType<typeof useMembershipQuery>;
}
export const AccountDataContext = createContext<AccountData | null>(null);

/** The profile, from the account frame when there is one. */
export function useMemberProfile(client: MemberClient | null | 'error') {
  const shared = useContext(AccountDataContext);
  const own = useProfileQuery(shared ? null : client);
  return shared ? shared.profile : own;
}

/** Memberships and payments, from the account frame when there is one. */
export function useMembership(client: MemberClient | null | 'error') {
  const shared = useContext(AccountDataContext);
  const own = useMembershipQuery(shared ? null : client);
  return shared ? shared.membership : own;
}

/** Test helper. */
export function resetClaimForTests() {
  claimed = false;
}

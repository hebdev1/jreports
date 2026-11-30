// The paid plans, as the site describes them. Prices are checked again by the
// database (support_pledges_plan_check, submit_support_pledge).

export type PlanKind = 'supporter' | 'vip';

export interface Plan {
  kind: PlanKind;
  name: string;
  cents: number;
  price: string;
  summary: string;
  perks: string[];
}

export const PLANS: Record<PlanKind, Plan> = {
  supporter: {
    kind: 'supporter',
    name: 'Supporter',
    cents: 500,
    price: '$5/mo',
    summary: 'Read and watch on the site without sponsor messages, and fund the reporting.',
    perks: ['No sponsor messages on jamesreports.com', 'Everything in a free account'],
  },
  vip: {
    kind: 'vip',
    name: 'VIP',
    cents: 4599,
    price: '$45.99/mo',
    summary: 'Early access, live sessions with James, exclusive content and your name in the credits.',
    perks: [
      'Early access to new episodes on the site',
      'Members-only links to premieres and the monthly live Q&A',
      'Exclusive episodes, extended cuts and reports',
      'The VIP briefing from James, in your account',
      'Priority invitations to events James hosts',
      'Your name in the credits, if you choose',
      'No sponsor messages on the site',
    ],
  },
};

/** 0 = free, 1 = Supporter, 2 = VIP (same numbers as the database's member_tier()). */
export type Tier = 0 | 1 | 2;
export const TIER_NAMES = ['Free', 'Supporter', 'VIP'] as const;

export interface MembershipRow {
  id: string;
  reference: string;
  kind: 'donation' | PlanKind;
  frequency: 'monthly' | 'once';
  amount_cents: number;
  total_cents: number;
  method: string;
  status: 'pending_payment' | 'paid' | 'cancelled';
  source: 'manual' | 'stripe';
  created_at: string;
  paid_at: string | null;
  paid_through: string | null;
  cancel_at_period_end: boolean;
  cancel_requested_at: string | null;
}

/** Whether a monthly pledge still gives access (cancelled ones count until their paid time ends). */
export function isLive(r: Pick<MembershipRow, 'status' | 'paid_through'>, now = Date.now()): boolean {
  return (r.status === 'paid' || r.status === 'cancelled') && r.paid_through !== null && new Date(r.paid_through).getTime() > now;
}

/** The member's level from their memberships, the same rule as private.member_tier(). */
export function tierOf(rows: MembershipRow[], now = Date.now()): Tier {
  let t: Tier = 0;
  for (const r of rows) {
    if (r.kind === 'donation' || !isLive(r, now)) continue;
    if (r.kind === 'vip') return 2;
    t = 1;
  }
  return t;
}

/** Where a membership or monthly gift stands, in the member's words. */
export type RowState = 'pending' | 'active' | 'renewal_due' | 'ending' | 'ended' | 'paid_once';
export function rowState(r: MembershipRow, now = Date.now()): RowState {
  if (r.status === 'pending_payment') return 'pending';
  if (r.frequency === 'once') return r.status === 'paid' ? 'paid_once' : 'ended';
  const live = isLive(r, now);
  if (r.status === 'paid') return live ? 'active' : 'renewal_due';
  return live ? 'ending' : 'ended';
}

export const MANUAL_METHODS = ['Cash App', 'Zelle', 'PayPal'] as const;

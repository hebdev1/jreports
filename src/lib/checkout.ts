import { memberAccessToken } from './member/session';

export type CheckoutRequest =
  | { purpose: 'supporter' | 'vip' }
  | { purpose: 'donation'; amount_cents: number; frequency: 'once' | 'monthly'; cover_fees: boolean; email?: string };

export interface CheckoutResult {
  /** Stripe Checkout or portal page to send the visitor to. */
  url?: string;
  /** A Supporter paying by card was moved to VIP on the same subscription. */
  upgraded?: boolean;
  /** not_configured / not_set_up (card payments aren't connected: use the manual path), sign_in_required, duplicate_plan, … */
  error?: string;
}

async function callFunction(name: string, body: unknown): Promise<CheckoutResult> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) return { error: 'not_configured' };
  const token = await memberAccessToken();
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/${name}`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => ({}))) as CheckoutResult;
    if (!res.ok) return { error: data.error ?? 'failed' };
    return data;
  } catch {
    return { error: 'network' };
  }
}

/** Starts a Stripe Checkout (or upgrades a card Supporter to VIP). */
export const startCheckout = (req: CheckoutRequest) => callFunction('member-checkout', req);

/** Stripe's page to cancel, change the card or see invoices. */
export const openBillingPortal = () => callFunction('member-billing-portal', {});

/** Card payments aren't connected (yet): the site falls back to the team's manual card link. */
export const cardsUnavailable = (r: CheckoutResult) => r.error === 'not_configured' || r.error === 'not_set_up';

export function checkoutMessage(error: string | undefined): string {
  switch (error) {
    case 'sign_in_required':
      return 'Sign in to your account first. Creating one is free.';
    case 'duplicate_plan':
      return 'You already have this plan, or a request for it. Your Membership page shows its status.';
    case 'invalid:amount_cents':
      return 'Card gifts start at $5. Choose a larger amount, or another way to pay.';
    case 'network':
      return 'We couldn’t reach the payment service. Check your connection and try again.';
    default:
      return 'The card payment couldn’t start. Please try again, or choose another way to pay.';
  }
}

/** Sends the browser to Stripe (kept as a function so tests can replace it). */
export const goTo = { assign: (url: string) => window.location.assign(url) };

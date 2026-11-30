// Starts a card payment with Stripe Checkout.
//
// { purpose: 'supporter' | 'vip' }            a monthly plan (signed-in members)
// { purpose: 'donation', amount_cents, frequency: 'once' | 'monthly', cover_fees }
//
// * Prices come from the server, never the browser: plans use the Stripe
//   prices created by stripe-setup (lookup keys), gifts are checked here.
// * Plans need a signed-in member with a confirmed email; monthly gifts too
//   (so the donor can stop them from their account). One-time gifts don't.
// * A member already paying Supporter by card who chooses VIP is upgraded on
//   the same subscription: Stripe charges the difference at once and the plan
//   changes only when that invoice is paid.
// * Without Stripe settings the function answers 503 not_configured, and the
//   site falls back to the team's manual card link.
import Stripe from 'npm:stripe@18.4.0';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const PLANS = { supporter: { lookupKey: 'jr_supporter_monthly', cents: 500 }, vip: { lookupKey: 'jr_vip_monthly', cents: 4599 } } as const;
const MIN_GIFT = 500;
const MAX_GIFT = 10_000_000;
const ORIGIN = /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  if (!url || !anonKey || !serviceKey || !stripeKey) return reply(503, { error: 'not_configured' });
  const livemode = stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_');
  const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const origin = req.headers.get('Origin') ?? '';
  const site = (Deno.env.get('SITE_URL') ?? (ORIGIN.test(origin) ? origin : '')).replace(/\/$/, '');
  if (!site) return reply(400, { error: 'invalid:origin' });

  let body: { purpose?: unknown; amount_cents?: unknown; frequency?: unknown; cover_fees?: unknown; email?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'invalid:body' });
  }

  // The caller, if signed in (a member token is a JWT; the publishable key isn't).
  const authorization = req.headers.get('Authorization') ?? '';
  let user: { id: string; email: string } | null = null;
  if (/^Bearer eyJ/.test(authorization)) {
    const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data } = await asCaller.auth.getUser(authorization.slice(7));
    if (data.user?.email && data.user.email_confirmed_at) user = { id: data.user.id, email: data.user.email };
  }

  const customerFor = async (u: { id: string; email: string }): Promise<string> => {
    const { data: existing } = await admin.rpc('stripe_customer_get', { p_user: u.id, p_livemode: livemode });
    if (typeof existing === 'string' && existing) return existing;
    const c = await stripe.customers.create({ email: u.email, metadata: { user_id: u.id } }, { idempotencyKey: `jr-customer-${u.id}-${livemode ? 'live' : 'test'}` });
    await admin.rpc('stripe_customer_set', { p_user: u.id, p_livemode: livemode, p_customer: c.id });
    const { data: stored } = await admin.rpc('stripe_customer_get', { p_user: u.id, p_livemode: livemode });
    return typeof stored === 'string' && stored ? stored : c.id;
  };

  const purpose = body.purpose;
  try {
    // ------------------------------------------------------------- plans
    if (purpose === 'supporter' || purpose === 'vip') {
      if (!user) return reply(401, { error: 'sign_in_required' });
      const plan = PLANS[purpose];

      const { data: open } = await admin
        .from('support_pledges')
        .select('id, kind, source, status, stripe_subscription_id')
        .eq('user_id', user.id)
        .in('kind', ['supporter', 'vip'])
        .in('status', ['pending_payment', 'paid']);
      const rows = (open ?? []) as Array<{ kind: string; source: string; status: string; stripe_subscription_id: string | null }>;
      if (rows.some((r) => r.kind === purpose)) return reply(409, { error: 'duplicate_plan' });

      const prices = await stripe.prices.list({ lookup_keys: [plan.lookupKey], active: true, limit: 1 });
      const price = prices.data[0];
      if (!price) return reply(503, { error: 'not_set_up' });

      // Supporter by card → VIP: change the price on the same subscription.
      const supporterSub = rows.find((r) => r.kind === 'supporter' && r.source === 'stripe' && r.stripe_subscription_id);
      if (purpose === 'vip' && supporterSub) {
        const sub = await stripe.subscriptions.retrieve(supporterSub.stripe_subscription_id!);
        if (sub.status === 'active' || sub.status === 'trialing') {
          await stripe.subscriptions.update(sub.id, {
            items: [{ id: sub.items.data[0].id, price: price.id }],
            proration_behavior: 'always_invoice',
            payment_behavior: 'pending_if_incomplete',
            cancel_at_period_end: false,
            metadata: { ...sub.metadata, user_id: user.id, kind: 'vip' },
          });
          return reply(200, { upgraded: true });
        }
      }

      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: await customerFor(user),
        line_items: [{ price: price.id, quantity: 1 }],
        client_reference_id: user.id,
        metadata: { user_id: user.id, kind: purpose },
        subscription_data: { metadata: { user_id: user.id, kind: purpose } },
        success_url: `${site}/account/membership?checkout=success`,
        cancel_url: `${site}/account/membership?plan=${purpose}`,
      });
      return reply(200, { url: session.url });
    }

    // ------------------------------------------------------------- gifts
    if (purpose === 'donation') {
      const amount = Number(body.amount_cents);
      if (!Number.isInteger(amount) || amount < MIN_GIFT || amount > MAX_GIFT) return reply(400, { error: 'invalid:amount_cents' });
      const cover = body.cover_fees === true;
      const total = cover ? Math.round(amount * 1.03) : amount;
      const monthly = body.frequency === 'monthly';
      const metadata: Record<string, string> = { kind: 'donation', base_cents: String(amount), cover_fees: String(cover), ...(user ? { user_id: user.id } : {}) };

      if (monthly) {
        if (!user) return reply(401, { error: 'sign_in_required' });
        const session = await stripe.checkout.sessions.create({
          mode: 'subscription',
          customer: await customerFor(user),
          line_items: [{ price_data: { currency: 'usd', unit_amount: total, recurring: { interval: 'month' }, product_data: { name: 'Monthly gift to James Reports' } }, quantity: 1 }],
          client_reference_id: user.id,
          metadata,
          subscription_data: { metadata },
          success_url: `${site}/support?gift=thanks`,
          cancel_url: `${site}/support`,
        });
        return reply(200, { url: session.url });
      }

      const email = typeof body.email === 'string' && EMAIL.test(body.email.trim()) ? body.email.trim() : undefined;
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        submit_type: 'donate',
        ...(user ? { customer: await customerFor(user), client_reference_id: user.id } : email ? { customer_email: email } : {}),
        line_items: [{ price_data: { currency: 'usd', unit_amount: total, product_data: { name: 'Gift to James Reports' } }, quantity: 1 }],
        metadata,
        payment_intent_data: { metadata },
        success_url: `${site}/support?gift=thanks`,
        cancel_url: `${site}/support`,
      });
      return reply(200, { url: session.url });
    }

    return reply(400, { error: 'invalid:purpose' });
  } catch (err) {
    console.error('checkout failed', err instanceof Error ? err.message : err);
    return reply(502, { error: 'stripe_failed' });
  }
});

// Owner-only: checks the Stripe connection and creates the two plan prices
// once (Supporter $5/month, VIP $45.99/month), found later by lookup key.
// { action: 'status' } reports; { action: 'create' } creates what is missing.
// Creating them here, once, avoids two checkouts racing to create prices.
import Stripe from 'npm:stripe@18.4.0';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const PLANS = [
  { lookupKey: 'jr_supporter_monthly', name: 'James Reports Supporter', cents: 500 },
  { lookupKey: 'jr_vip_monthly', name: 'James Reports VIP Club', cents: 4599 },
];
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anonKey) return reply(500, { error: 'not_configured' });

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });
  const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: who } = await asCaller.auth.getUser(authorization.slice(7));
  if (!who.user) return reply(401, { error: 'unauthorized' });
  const { data: me } = await asCaller.from('admin_members').select('role').eq('user_id', who.user.id).maybeSingle();
  if (me?.role !== 'owner') return reply(403, { error: 'forbidden:manage_team' });

  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!stripeKey) return reply(200, { connected: false, webhook: Boolean(webhookSecret), prices: [] });
  const mode = stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_') ? 'live' : 'test';

  let body: { action?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    /* status by default */
  }
  try {
    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
    const found = await stripe.prices.list({ lookup_keys: PLANS.map((p) => p.lookupKey), active: true, limit: 10 });
    const have = new Set(found.data.map((p) => p.lookup_key));
    if (body.action === 'create') {
      for (const plan of PLANS) {
        if (have.has(plan.lookupKey)) continue;
        const product = await stripe.products.create({ name: plan.name, metadata: { lookup_key: plan.lookupKey } }, { idempotencyKey: `jr-product-${plan.lookupKey}-${mode}` });
        await stripe.prices.create(
          { product: product.id, currency: 'usd', unit_amount: plan.cents, recurring: { interval: 'month' }, lookup_key: plan.lookupKey },
          { idempotencyKey: `jr-price-${plan.lookupKey}-${mode}` },
        );
        have.add(plan.lookupKey);
      }
    }
    return reply(200, { connected: true, mode, webhook: Boolean(webhookSecret), prices: PLANS.map((p) => ({ lookup_key: p.lookupKey, name: p.name, cents: p.cents, ready: have.has(p.lookupKey) })) });
  } catch (err) {
    console.error('stripe setup failed', err instanceof Error ? err.message : err);
    return reply(502, { error: 'stripe_failed' });
  }
});

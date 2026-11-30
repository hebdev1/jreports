// Opens Stripe's customer portal for the signed-in member: cancel a plan or
// monthly gift (at the end of the paid period), change the card, see invoices.
// The member's Stripe customer comes from the database, never the browser.
import Stripe from 'npm:stripe@18.4.0';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const ORIGIN = /^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i;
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

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });
  const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: who } = await asCaller.auth.getUser(authorization.slice(7));
  if (!who.user) return reply(401, { error: 'unauthorized' });

  const livemode = stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_');
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: customer } = await admin.rpc('stripe_customer_get', { p_user: who.user.id, p_livemode: livemode });
  if (typeof customer !== 'string' || !customer) return reply(404, { error: 'no_customer' });

  const origin = req.headers.get('Origin') ?? '';
  const site = (Deno.env.get('SITE_URL') ?? (ORIGIN.test(origin) ? origin : '')).replace(/\/$/, '');
  if (!site) return reply(400, { error: 'invalid:origin' });
  try {
    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
    const session = await stripe.billingPortal.sessions.create({ customer, return_url: `${site}/account/membership` });
    return reply(200, { url: session.url });
  } catch (err) {
    console.error('portal failed', err instanceof Error ? err.message : err);
    return reply(502, { error: 'stripe_failed' });
  }
});

// Receives Stripe's notifications and records what Stripe confirmed.
//
// * The signature is checked on the raw body with STRIPE_WEBHOOK_SECRET
//   (verify_jwt is off: Stripe has no Supabase token).
// * For anything about a subscription, the current subscription is fetched
//   from Stripe, so events arriving out of order still leave the right state.
// * The plan (Supporter / VIP) comes only from the price's lookup key; a
//   subscription without one is a monthly gift only when our own checkout
//   marked it so. Nothing else grants a plan.
// * The database applies each event id once (stripe_handle_event), in one
//   transaction. Any failure answers 500 so Stripe retries later.
import Stripe from 'npm:stripe@18.4.0';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const KIND_BY_LOOKUP: Record<string, 'supporter' | 'vip'> = { jr_supporter_monthly: 'supporter', jr_vip_monthly: 'vip' };

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Sub = Stripe.Subscription & { current_period_end?: number };

/** What the database needs to know about a subscription, or null when it isn't ours. */
function describe(sub: Sub, checkoutSessionId?: string): Record<string, unknown> | null {
  const item = sub.items.data[0];
  if (!item) return null;
  const lookup = item.price.lookup_key ?? '';
  const kind = KIND_BY_LOOKUP[lookup] ?? (sub.metadata?.kind === 'donation' && !lookup ? 'donation' : null);
  if (!kind) return null;
  const customer = typeof sub.customer === 'object' && sub.customer && !('deleted' in sub.customer && sub.customer.deleted) ? (sub.customer as Stripe.Customer) : null;
  return {
    subscription_id: sub.id,
    kind,
    amount_cents: (item.price.unit_amount ?? 0) * (item.quantity ?? 1),
    status: sub.status,
    user_id: sub.metadata?.user_id ?? '',
    email: customer?.email ?? '',
    name: customer?.name ?? '',
    cancel_at_period_end: sub.cancel_at_period_end,
    checkout_session_id: checkoutSessionId ?? '',
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!stripeKey || !secret || !url || !serviceKey) return json(503, { error: 'not_configured' });

  const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
  const signature = req.headers.get('Stripe-Signature') ?? '';
  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(raw, signature, secret, undefined, Stripe.createSubtleCryptoProvider());
  } catch {
    return json(400, { error: 'bad_signature' });
  }

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const record = async (type: string, data: Record<string, unknown>) => {
    const { data: result, error } = await db.rpc('stripe_handle_event', { p_event_id: event.id, p_type: type, p_data: data });
    if (error) throw new Error(error.message);
    return result;
  };
  const subscription = async (id: string, checkoutSessionId?: string) => describe((await stripe.subscriptions.retrieve(id, { expand: ['customer'] })) as Sub, checkoutSessionId);

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.mode === 'payment' && s.payment_status === 'paid' && s.metadata?.kind === 'donation') {
          return json(200, {
            result: await record('donation_paid', {
              checkout_session_id: s.id,
              payment_intent_id: typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? ''),
              amount_cents: s.amount_total ?? 0,
              base_cents: s.metadata.base_cents ?? '',
              cover_fees: s.metadata.cover_fees === 'true',
              email: s.customer_details?.email ?? '',
              name: s.customer_details?.name ?? '',
              user_id: s.metadata.user_id ?? '',
            }),
          });
        }
        if (s.mode === 'subscription' && s.subscription) {
          const d = await subscription(typeof s.subscription === 'string' ? s.subscription : s.subscription.id, s.id);
          return json(200, { result: d ? await record('subscription', d) : 'ignored' });
        }
        return json(200, { result: 'ignored' });
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'invoice.payment_failed': {
        const obj = event.data.object as { id: string; object: string; parent?: { subscription_details?: { subscription?: string | { id: string } } }; subscription?: string | { id: string } };
        const subId = obj.object === 'subscription' ? obj.id : (obj.parent?.subscription_details?.subscription ?? obj.subscription);
        if (!subId) return json(200, { result: 'ignored' });
        const d = await subscription(typeof subId === 'string' ? subId : subId.id);
        return json(200, { result: d ? await record('subscription', d) : 'ignored' });
      }
      case 'invoice.paid': {
        const inv = event.data.object as Stripe.Invoice & { subscription?: string | { id: string }; payment_intent?: string | { id: string } | null };
        const subRef = inv.parent?.subscription_details?.subscription ?? inv.subscription;
        if (!subRef) return json(200, { result: 'ignored' });
        const d = await subscription(typeof subRef === 'string' ? subRef : subRef.id);
        if (!d) return json(200, { result: 'ignored' });
        const line = inv.lines.data.find((l) => l.period?.end) ?? inv.lines.data[0];
        const pi = inv.payment_intent;
        return json(200, {
          result: await record('invoice_paid', {
            invoice_id: inv.id,
            payment_intent_id: typeof pi === 'string' ? pi : (pi?.id ?? ''),
            amount_cents: inv.amount_paid ?? 0,
            period_start: line?.period?.start ?? Math.floor(Date.now() / 1000),
            period_end: line?.period?.end ?? Math.floor(Date.now() / 1000),
            subscription: d,
          }),
        });
      }
      default:
        return json(200, { result: 'ignored' });
    }
  } catch (err) {
    console.error('webhook failed', event.type, event.id, err instanceof Error ? err.message : err);
    return json(500, { error: 'failed' });
  }
});

-- Card payments through Stripe (M5).
--
-- The edge functions talk to Stripe; the database only records what Stripe
-- confirmed, through one function that only the service role can call:
-- stripe_handle_event(event id, type, normalised data). Recording the event
-- id and applying it happen in the same transaction, so a retried or
-- duplicated webhook is applied exactly once, and a failed one is retried by
-- Stripe without leaving a half-recorded event behind.
--
-- * A Stripe subscription is one support_pledges row (source 'stripe'), found
--   by stripe_subscription_id. Its kind (supporter / vip / donation) comes
--   from the price, decided by the edge function from Stripe's own data.
-- * Each paid invoice is one pledge_payments row (stripe_invoice_id unique),
--   with the period it covers; paid_through follows from the ledger as for
--   manual payments.
-- * A one-time card gift is a donation pledge with one payment
--   (stripe_checkout_session_id / stripe_payment_intent_id unique).
-- * Stripe customer ids live in private.billing_customers, out of reach of
--   the API, one per member and per mode (test or live).

create table private.billing_customers (
  user_id uuid not null references auth.users (id) on delete cascade,
  livemode boolean not null,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now(),
  primary key (user_id, livemode)
);
revoke all on private.billing_customers from public, anon, authenticated;

create table private.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
revoke all on private.stripe_events from public, anon, authenticated;

-- The member's Stripe customer (edge functions only).
create or replace function public.stripe_customer_get(p_user uuid, p_livemode boolean)
returns text language sql stable security definer set search_path = '' as $$
  select stripe_customer_id from private.billing_customers where user_id = p_user and livemode = p_livemode
$$;
create or replace function public.stripe_customer_set(p_user uuid, p_livemode boolean, p_customer text)
returns void language sql security definer set search_path = '' as $$
  insert into private.billing_customers (user_id, livemode, stripe_customer_id) values (p_user, p_livemode, p_customer)
  on conflict (user_id, livemode) do nothing
$$;

-- Creates or updates the pledge behind a Stripe subscription.
create or replace function private.stripe_sync_subscription(d jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sub text := d ->> 'subscription_id';
  v_kind text := d ->> 'kind';
  v_amount integer := (d ->> 'amount_cents')::integer;
  v_status text := d ->> 'status';
  v_user uuid := nullif(d ->> 'user_id', '')::uuid;
  v_id uuid;
  v_ref text;
begin
  if v_sub is null or v_kind not in ('supporter', 'vip', 'donation') or v_amount is null then
    raise exception 'invalid:subscription' using errcode = '22023';
  end if;
  select id into v_id from public.support_pledges where stripe_subscription_id = v_sub for update;
  if v_id is null then
    v_ref := case v_kind
      when 'vip' then 'JR-VIP-' || nextval('private.vip_ref_seq')
      when 'supporter' then 'JR-S-' || nextval('private.supporter_ref_seq')
      else 'JR-D-' || nextval('private.donation_ref_seq') end;
    insert into public.support_pledges (reference, kind, frequency, amount_cents, cover_fees, total_cents, method, tier, full_name, email, user_id, source, stripe_subscription_id, stripe_checkout_session_id, cancel_at_period_end)
    values (
      v_ref, v_kind, 'monthly', v_amount, false, v_amount, 'Card',
      case v_kind when 'vip' then 'VIP' when 'supporter' then 'Supporter' end,
      left(coalesce(d ->> 'name', ''), 120), left(coalesce(d ->> 'email', ''), 254), v_user, 'stripe', v_sub,
      nullif(d ->> 'checkout_session_id', ''), coalesce((d ->> 'cancel_at_period_end')::boolean, false)
    )
    returning id into v_id;
  else
    -- An upgrade (Supporter -> VIP) changes the plan on the same subscription.
    update public.support_pledges set
      kind = v_kind,
      amount_cents = v_amount,
      total_cents = v_amount,
      tier = case v_kind when 'vip' then 'VIP' when 'supporter' then 'Supporter' else tier end,
      cancel_at_period_end = coalesce((d ->> 'cancel_at_period_end')::boolean, cancel_at_period_end),
      user_id = coalesce(user_id, v_user)
    where id = v_id;
  end if;

  if v_status in ('canceled', 'incomplete_expired', 'unpaid') then
    update public.support_pledges set status = 'cancelled', cancel_requested_at = coalesce(cancel_requested_at, now()) where id = v_id and status <> 'cancelled';
  elsif v_status in ('active', 'trialing', 'past_due') then
    update public.support_pledges set status = 'pending_payment' where id = v_id and status = 'cancelled';
    perform private.recompute_pledge(v_id);
  end if;
  return v_id;
end;
$$;

create or replace function public.stripe_handle_event(p_event_id text, p_type text, p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_pledge uuid;
  v_ref text;
  v_amount integer;
begin
  insert into private.stripe_events (id, type) values (p_event_id, p_type) on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  if p_type = 'subscription' then
    perform private.stripe_sync_subscription(p_data);

  elsif p_type = 'invoice_paid' then
    v_pledge := private.stripe_sync_subscription(p_data -> 'subscription');
    insert into public.pledge_payments (pledge_id, amount_cents, period_start, period_end, source, method, stripe_invoice_id, stripe_payment_intent_id)
    values (
      v_pledge, (p_data ->> 'amount_cents')::integer,
      to_timestamp((p_data ->> 'period_start')::bigint), to_timestamp((p_data ->> 'period_end')::bigint),
      'stripe', 'Card', p_data ->> 'invoice_id', nullif(p_data ->> 'payment_intent_id', '')
    )
    on conflict (stripe_invoice_id) do nothing;
    perform private.recompute_pledge(v_pledge);

  elsif p_type = 'donation_paid' then
    v_amount := (p_data ->> 'amount_cents')::integer;
    select id into v_pledge from public.support_pledges where stripe_checkout_session_id = p_data ->> 'checkout_session_id';
    if v_pledge is null then
      v_ref := 'JR-D-' || nextval('private.donation_ref_seq');
      insert into public.support_pledges (reference, kind, frequency, amount_cents, cover_fees, total_cents, method, full_name, email, user_id, source, stripe_checkout_session_id)
      values (
        v_ref, 'donation', 'once', coalesce(nullif(p_data ->> 'base_cents', '')::integer, v_amount), coalesce((p_data ->> 'cover_fees')::boolean, false), v_amount, 'Card',
        left(coalesce(p_data ->> 'name', ''), 120), left(coalesce(p_data ->> 'email', ''), 254), nullif(p_data ->> 'user_id', '')::uuid, 'stripe', p_data ->> 'checkout_session_id'
      )
      returning id into v_pledge;
    end if;
    insert into public.pledge_payments (pledge_id, amount_cents, period_start, period_end, source, method, stripe_payment_intent_id)
    values (v_pledge, v_amount, now(), now(), 'stripe', 'Card', nullif(p_data ->> 'payment_intent_id', ''))
    on conflict (stripe_payment_intent_id) do nothing;
    perform private.recompute_pledge(v_pledge);

  else
    raise exception 'invalid:type' using errcode = '22023';
  end if;
  return 'ok';
end;
$$;

revoke execute on function public.stripe_customer_get(uuid, boolean), public.stripe_customer_set(uuid, boolean, text), public.stripe_handle_event(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.stripe_customer_get(uuid, boolean), public.stripe_customer_set(uuid, boolean, text), public.stripe_handle_event(text, text, jsonb) to service_role;
revoke execute on function private.stripe_sync_subscription(jsonb) from public, anon, authenticated;

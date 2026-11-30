-- Member plans (M2): Supporter ($5/month) and VIP ($45.99/month), paid
-- manually for now (Cash App, Zelle, PayPal: the team records each payment)
-- and, later, by card through Stripe.
--
-- How it fits together
-- * support_pledges stays the record of each membership / gift. A plan row is
--   one membership; it can be linked to a member account (user_id).
-- * pledge_payments is the ledger: one row per payment received, each with the
--   period it covers. A pledge's paid_through is the end of the latest valid
--   (not voided) payment, so recording a month twice or reopening a pledge can
--   never add time by accident, and voiding a payment takes its time back.
-- * Status moves only through functions now. "Cancel" stops renewal: the
--   member keeps access until paid_through, as the VIP page promises.
-- * private.member_tier() is the signed-in member's level: 0 free, 1
--   Supporter, 2 VIP. Gated content uses it (next migration).
--
-- Security
-- * Members get no policy on support_pledges or pledge_payments. They read
--   their own rows through member_membership() / member_payments() (safe
--   columns only, never the team's notes) and act through
--   member_request_cancel().
-- * The team can no longer set status directly (update on status revoked);
--   notes stay directly editable by admins.
-- * A pledge is linked to an account only through the account's confirmed
--   email (auth.users.email_confirmed_at), never an email typed in a form.

-- ------------------------------------------------------------ support_pledges

alter table public.support_pledges drop constraint support_pledges_kind_check;
alter table public.support_pledges add constraint support_pledges_kind_check check (kind in ('donation', 'supporter', 'vip'));
alter table public.support_pledges drop constraint support_pledges_check1;

alter table public.support_pledges
  add column user_id uuid references auth.users (id) on delete set null,
  add column source text not null default 'manual' check (source in ('manual', 'stripe')),
  add column paid_through timestamptz,
  add column stripe_subscription_id text unique,
  add column stripe_checkout_session_id text unique,
  add column cancel_at_period_end boolean not null default false,
  add column cancel_requested_at timestamptz;

alter table public.support_pledges add constraint support_pledges_plan_check check (
  (kind <> 'vip' or (amount_cents = 4599 and frequency = 'monthly' and tier = 'VIP' and not cover_fees and (full_name <> '' or source = 'stripe')))
  and (kind <> 'supporter' or (amount_cents = 500 and frequency = 'monthly' and tier = 'Supporter' and not cover_fees))
  and (kind <> 'donation' or tier is null or tier in ('Supporter', 'Insider', 'Patron'))
);
create index support_pledges_user_idx on public.support_pledges (user_id, kind, status) where user_id is not null;

-- Status changes go through the functions below.
revoke update (status) on public.support_pledges from authenticated;

-- "Member since" is the first payment; cancelling no longer erases it.
create or replace function private.stamp_paid_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'paid' and new.paid_at is null then
    new.paid_at := now();
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------ payment ledger

create table public.pledge_payments (
  id uuid primary key default gen_random_uuid(),
  pledge_id uuid not null references public.support_pledges (id) on delete restrict,
  amount_cents integer not null check (amount_cents between 0 and 10000000),
  period_start timestamptz not null,
  period_end timestamptz not null,
  source text not null check (source in ('manual', 'stripe')),
  method text not null default '' check (char_length(method) <= 40),
  stripe_invoice_id text unique,
  stripe_payment_intent_id text unique,
  note text not null default '' check (char_length(note) <= 500),
  recorded_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text not null default '' check (char_length(void_reason) <= 300),
  check (period_end >= period_start)
);
comment on table public.pledge_payments is 'Payments received for pledges and memberships: one row per payment, with the period it covers. Written only by functions.';
create index pledge_payments_pledge_idx on public.pledge_payments (pledge_id, created_at desc);
create index pledge_payments_created_idx on public.pledge_payments (created_at desc) where voided_at is null;
alter table public.pledge_payments enable row level security;
create policy "Team reads payments" on public.pledge_payments for select to authenticated using (private.has_role('viewer'));
revoke all on public.pledge_payments from public, anon, authenticated;
grant select on public.pledge_payments to authenticated;
create trigger pledge_payments_audit after insert or update or delete on public.pledge_payments
  for each row execute function private.audit();

-- paid_through, paid_at and status from the ledger.
create or replace function private.recompute_pledge(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.support_pledges p set
    paid_through = x.through,
    paid_at = x.first_paid,
    status = case when p.status = 'cancelled' then 'cancelled' when x.n > 0 then 'paid' else 'pending_payment' end
  from (
    select count(*) as n, max(period_end) as through, min(created_at) as first_paid
    from public.pledge_payments where pledge_id = p_id and voided_at is null
  ) x
  where p.id = p_id;
end;
$$;

-- ------------------------------------------------------------ member level

-- 0 = free (or signed out), 1 = Supporter, 2 = VIP. A cancelled plan counts
-- until the end of what was paid.
create or replace function private.member_tier()
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce(max(case kind when 'vip' then 2 when 'supporter' then 1 end), 0)
  from public.support_pledges
  where user_id = auth.uid()
    and kind in ('supporter', 'vip')
    and status in ('paid', 'cancelled')
    and paid_through > now()
$$;
grant execute on function private.member_tier() to authenticated;

-- --------------------------------------------------------- team functions

create or replace function public.admin_record_payment(p_pledge uuid, p_expected_updated_at timestamptz, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.support_pledges;
  v_start timestamptz;
  v_end timestamptz;
begin
  if not private.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.support_pledges where id = p_pledge for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if r.updated_at is distinct from p_expected_updated_at then
    raise exception 'conflict' using errcode = '40001';
  end if;
  if r.source = 'stripe' then
    raise exception 'stripe_managed' using errcode = '22023';
  end if;
  if r.status = 'cancelled' then
    raise exception 'invalid:status' using errcode = '22023';
  end if;
  if r.frequency = 'monthly' then
    -- The next month starts where the paid time ends, or now if it has lapsed.
    v_start := greatest(coalesce(r.paid_through, now()), now());
    v_end := v_start + interval '1 month';
  else
    if exists (select 1 from public.pledge_payments where pledge_id = r.id and voided_at is null) then
      raise exception 'already_paid' using errcode = '22023';
    end if;
    v_start := now();
    v_end := now();
  end if;

  insert into public.pledge_payments (pledge_id, amount_cents, period_start, period_end, source, method, recorded_by, note)
  values (r.id, r.total_cents, v_start, v_end, 'manual', r.method, auth.uid(), left(btrim(coalesce(p_note, '')), 500));
  perform private.recompute_pledge(r.id);

  return (select jsonb_build_object('status', p.status, 'paid_through', p.paid_through, 'updated_at', p.updated_at) from public.support_pledges p where p.id = r.id);
end;
$$;

create or replace function public.admin_void_payment(p_payment uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.pledge_payments;
begin
  if not private.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_pay from public.pledge_payments where id = p_payment;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform 1 from public.support_pledges where id = v_pay.pledge_id for update;
  if v_pay.source = 'stripe' then
    raise exception 'stripe_managed' using errcode = '22023';
  end if;
  if v_pay.voided_at is not null then
    raise exception 'already_voided' using errcode = '22023';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'required:reason' using errcode = '22023';
  end if;
  update public.pledge_payments
    set voided_at = now(), voided_by = auth.uid(), void_reason = left(btrim(p_reason), 300)
    where id = p_payment;
  perform private.recompute_pledge(v_pay.pledge_id);
  return (select jsonb_build_object('status', p.status, 'paid_through', p.paid_through, 'updated_at', p.updated_at) from public.support_pledges p where p.id = v_pay.pledge_id);
end;
$$;

-- 'cancelled' stops a pledge or membership (paid time is kept); 'open' undoes that.
create or replace function public.admin_set_pledge_status(p_pledge uuid, p_status text, p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.support_pledges;
begin
  if not private.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status not in ('cancelled', 'open') then
    raise exception 'invalid:status' using errcode = '22023';
  end if;
  select * into r from public.support_pledges where id = p_pledge for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if r.updated_at is distinct from p_expected_updated_at then
    raise exception 'conflict' using errcode = '40001';
  end if;
  if r.source = 'stripe' then
    raise exception 'stripe_managed' using errcode = '22023';
  end if;
  if p_status = 'cancelled' then
    update public.support_pledges set status = 'cancelled', cancel_requested_at = coalesce(cancel_requested_at, now()) where id = r.id;
  else
    update public.support_pledges set status = 'pending_payment', cancel_requested_at = null where id = r.id;
    perform private.recompute_pledge(r.id);
  end if;
  return (select jsonb_build_object('status', p.status, 'paid_through', p.paid_through, 'updated_at', p.updated_at) from public.support_pledges p where p.id = r.id);
end;
$$;

-- Member accounts for the admin's Members page.
create or replace function public.admin_member_list(p_search text default '', p_limit integer default 25, p_offset integer default 0)
returns table (
  user_id uuid, member_no text, display_name text, email text, email_confirmed boolean,
  created_at timestamptz, last_sign_in_at timestamptz, tier integer, paid_through timestamptz, on_team boolean, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_term text := '%' || replace(replace(replace(btrim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not private.has_role('viewer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    with plans as (
      select sp.user_id as uid,
        max(case sp.kind when 'vip' then 2 when 'supporter' then 1 end) filter (where sp.status in ('paid', 'cancelled') and sp.paid_through > now()) as tier,
        max(sp.paid_through) filter (where sp.status in ('paid', 'cancelled')) as through
      from public.support_pledges sp
      where sp.user_id is not null and sp.kind in ('supporter', 'vip')
      group by sp.user_id
    ),
    rows as (
      select p.user_id, p.member_no, p.display_name, u.email::text as email, u.email_confirmed_at is not null as email_confirmed,
        p.created_at, u.last_sign_in_at, coalesce(pl.tier, 0) as tier, pl.through as paid_through,
        exists (select 1 from public.admin_members m where m.user_id = p.user_id) as on_team
      from public.member_profiles p
      join auth.users u on u.id = p.user_id
      left join plans pl on pl.uid = p.user_id
      where btrim(coalesce(p_search, '')) = ''
         or u.email ilike v_term or p.display_name ilike v_term or p.member_no ilike v_term
    )
    select r.*, count(*) over () as total
    from rows r
    order by r.created_at desc
    limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end;
$$;

create or replace function public.admin_member_detail(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role('viewer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'user_id', p.user_id,
      'member_no', p.member_no,
      'display_name', p.display_name,
      'credit_name', p.credit_name,
      'show_in_credits', p.show_in_credits,
      'email', u.email,
      'email_confirmed', u.email_confirmed_at is not null,
      'created_at', p.created_at,
      'last_sign_in_at', u.last_sign_in_at,
      'team_role', (select m.role from public.admin_members m where m.user_id = p.user_id),
      'pledges', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', sp.id, 'reference', sp.reference, 'kind', sp.kind, 'frequency', sp.frequency, 'total_cents', sp.total_cents,
          'method', sp.method, 'status', sp.status, 'source', sp.source, 'created_at', sp.created_at, 'paid_through', sp.paid_through
        ) order by sp.created_at desc)
        from public.support_pledges sp where sp.user_id = p.user_id
      ), '[]'::jsonb)
    )
    from public.member_profiles p
    join auth.users u on u.id = p.user_id
    where p.user_id = p_user
  );
end;
$$;

revoke execute on function public.admin_record_payment(uuid, timestamptz, text), public.admin_void_payment(uuid, text),
  public.admin_set_pledge_status(uuid, text, timestamptz), public.admin_member_list(text, integer, integer), public.admin_member_detail(uuid) from public, anon;
grant execute on function public.admin_record_payment(uuid, timestamptz, text), public.admin_void_payment(uuid, text),
  public.admin_set_pledge_status(uuid, text, timestamptz), public.admin_member_list(text, integer, integer), public.admin_member_detail(uuid) to authenticated;

-- ------------------------------------------------------- member functions

-- The signed-in member's memberships and gifts (no team notes).
create or replace function public.member_membership()
returns table (
  id uuid, reference text, kind text, frequency text, amount_cents integer, total_cents integer, method text,
  status text, source text, created_at timestamptz, paid_at timestamptz, paid_through timestamptz,
  cancel_at_period_end boolean, cancel_requested_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.reference, p.kind, p.frequency, p.amount_cents, p.total_cents, p.method,
    p.status, p.source, p.created_at, p.paid_at, p.paid_through, p.cancel_at_period_end, p.cancel_requested_at
  from public.support_pledges p
  where p.user_id = auth.uid()
  order by p.created_at desc
$$;

-- Payments received for the member's pledges (voided ones left out).
create or replace function public.member_payments()
returns table (pledge_id uuid, reference text, kind text, amount_cents integer, period_start timestamptz, period_end timestamptz, paid_on timestamptz)
language sql stable security definer set search_path = '' as $$
  select pp.pledge_id, p.reference, p.kind, pp.amount_cents, pp.period_start, pp.period_end, pp.created_at
  from public.pledge_payments pp
  join public.support_pledges p on p.id = pp.pledge_id
  where p.user_id = auth.uid() and pp.voided_at is null
  order by pp.created_at desc
  limit 200
$$;

create or replace function public.member_tier()
returns integer language sql stable security definer set search_path = '' as $$
  select private.member_tier()
$$;

-- Stops a manual membership or monthly gift; access lasts until paid_through.
create or replace function public.member_request_cancel(p_pledge uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.support_pledges;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.support_pledges where id = p_pledge and user_id = auth.uid() for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if r.source = 'stripe' then
    raise exception 'stripe_managed' using errcode = '22023';
  end if;
  if r.status = 'cancelled' then
    return;
  end if;
  if r.frequency <> 'monthly' and r.status = 'paid' then
    raise exception 'invalid:status' using errcode = '22023';
  end if;
  update public.support_pledges set status = 'cancelled', cancel_requested_at = now() where id = r.id;
end;
$$;

-- Links pledges sent before the account existed, by the account's confirmed email.
create or replace function public.member_claim_pledges()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_email text := private.confirmed_email();
  v_count integer;
begin
  if v_email is null then
    return 0;
  end if;
  update public.support_pledges set user_id = auth.uid()
  where user_id is null and lower(email) = lower(v_email);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.member_membership(), public.member_payments(), public.member_tier(),
  public.member_request_cancel(uuid), public.member_claim_pledges() from public, anon;
grant execute on function public.member_membership(), public.member_payments(), public.member_tier(),
  public.member_request_cancel(uuid), public.member_claim_pledges() to authenticated;

-- --------------------------------------------------- pledges from the site

create sequence private.supporter_ref_seq start 1001;

create or replace function public.submit_support_pledge(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_account_email text := private.confirmed_email();
  v_accounts_open boolean := coalesce((select (c.value ->> 'enabled')::boolean from public.site_config c where c.key = 'membership'), false);
  v_email text;
  v_kind text;
  v_frequency text;
  v_amount integer;
  v_cover boolean;
  v_tier text;
  v_name text;
  v_ref text;
begin
  perform private.reject_bots(payload);
  -- A signed-in member's pledge always uses the account's confirmed email.
  v_email := coalesce(v_account_email, private.clean_email(payload ->> 'email'));
  if (select count(*) from public.support_pledges where lower(email) = lower(v_email) and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_kind := private.pick_one(payload ->> 'kind', 'kind', array['donation', 'supporter', 'vip']);
  v_frequency := private.pick_one(payload ->> 'frequency', 'frequency', array['monthly', 'once']);
  if jsonb_typeof(payload -> 'amount_cents') is distinct from 'number' then
    raise exception 'invalid:amount_cents' using errcode = '22023';
  end if;
  if (payload ->> 'amount_cents')::numeric not between 100 and 10000000 or (payload ->> 'amount_cents')::numeric % 1 <> 0 then
    raise exception 'invalid:amount_cents' using errcode = '22023';
  end if;
  v_amount := (payload ->> 'amount_cents')::numeric::integer;
  v_cover := private.flag(payload -> 'cover_fees', 'cover_fees');
  v_name := private.clean(payload ->> 'full_name', 'full_name', 120, v_kind = 'vip');

  if v_kind in ('supporter', 'vip') then
    -- Once accounts are open, plans belong to an account (that's how access is granted).
    if v_accounts_open and v_account_email is null then
      raise exception 'required:account' using errcode = '22023';
    end if;
    if v_kind = 'supporter' and not v_accounts_open then
      raise exception 'invalid:kind' using errcode = '22023';
    end if;
    if v_account_email is not null and exists (
      select 1 from public.support_pledges
      where user_id = v_uid and kind = v_kind and status in ('pending_payment', 'paid')
    ) then
      raise exception 'duplicate:plan' using errcode = '22023';
    end if;
    if v_frequency <> 'monthly' or v_amount <> (case v_kind when 'vip' then 4599 else 500 end) then
      raise exception 'invalid:amount_cents' using errcode = '22023';
    end if;
    if not private.flag(payload -> 'agreed', 'agreed') then
      raise exception 'required:agreed' using errcode = '22023';
    end if;
    v_tier := case v_kind when 'vip' then 'VIP' else 'Supporter' end;
    v_cover := false;
    v_ref := case v_kind when 'vip' then 'JR-VIP-' || nextval('private.vip_ref_seq') else 'JR-S-' || nextval('private.supporter_ref_seq') end;
  else
    -- Gifts carry no tier: the Support page no longer sells perks.
    v_tier := null;
    v_ref := 'JR-D-' || nextval('private.donation_ref_seq');
  end if;

  insert into public.support_pledges (reference, kind, frequency, amount_cents, cover_fees, total_cents, method, tier, full_name, email, user_id)
  values (
    v_ref, v_kind, v_frequency, v_amount, v_cover,
    case when v_cover then round(v_amount * 1.03)::integer else v_amount end,
    private.pick_one(payload ->> 'method', 'method', array['Card', 'PayPal', 'Apple Pay', 'Google Pay', 'Cash App', 'Zelle']),
    v_tier, v_name, v_email,
    case when v_account_email is not null then v_uid end
  );
  return v_ref;
end;
$$;


-- --------------------------------------------------------- admin figures

create or replace function public.admin_pledge_summary(p_kind text, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_kinds text[];
begin
  if not private.has_role('viewer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_kinds := case p_kind
    when 'donation' then array['donation']
    when 'membership' then array['supporter', 'vip']
    when 'vip' then array['vip']
    when 'supporter' then array['supporter']
  end;
  if v_kinds is null then
    raise exception 'invalid:kind' using errcode = '22023';
  end if;
  return (
    with p as (select * from public.support_pledges where kind = any (v_kinds)),
    pay as (
      select pp.* from public.pledge_payments pp join p on p.id = pp.pledge_id
      where pp.voided_at is null
    ),
    active as (
      select * from p where frequency = 'monthly' and status in ('paid', 'cancelled') and paid_through > now()
    )
    select jsonb_build_object(
      'period', jsonb_build_object(
        'pledges', (select count(*) from p where created_at >= p_from and created_at < p_to),
        'pledged_cents', (select coalesce(sum(total_cents), 0) from p where created_at >= p_from and created_at < p_to and status <> 'cancelled'),
        'paid', (select count(*) from pay where created_at >= p_from and created_at < p_to),
        'paid_cents', (select coalesce(sum(amount_cents), 0) from pay where created_at >= p_from and created_at < p_to)
      ),
      'status', jsonb_build_object(
        'pending_payment', (select count(*) from p where status = 'pending_payment'),
        'paid', (select count(*) from p where status = 'paid'),
        'cancelled', (select count(*) from p where status = 'cancelled')
      ),
      'pending_cents', (select coalesce(sum(total_cents), 0) from p where status = 'pending_payment'),
      'renewal_due', (select count(*) from p where frequency = 'monthly' and status = 'paid' and paid_through <= now()),
      'monthly_active', jsonb_build_object(
        'count', (select count(*) from active),
        'people', (select count(distinct coalesce(user_id::text, lower(email))) from active),
        'cents', (select coalesce(sum(total_cents), 0) from active where status = 'paid')
      ),
      'one_time_paid', jsonb_build_object(
        'count', (select count(*) from p where status = 'paid' and frequency = 'once'),
        'cents', (select coalesce(sum(total_cents), 0) from p where status = 'paid' and frequency = 'once')
      ),
      'by_method', coalesce((select jsonb_object_agg(method, n) from (select method, count(*) as n from p where status <> 'cancelled' group by method) m), '{}'::jsonb),
      'by_tier', coalesce((select jsonb_object_agg(coalesce(tier, 'none'), n) from (select tier, count(*) as n from p where status <> 'cancelled' group by tier) t), '{}'::jsonb)
    )
  );
end;
$$;

create or replace function public.admin_dashboard(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin boolean := private.has_role('admin');
begin
  if not private.has_role('viewer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'period', jsonb_build_object(
      'booking', (select count(*) from public.booking_requests where created_at >= p_from and created_at < p_to),
      'guest', (select count(*) from public.guest_requests where created_at >= p_from and created_at < p_to),
      'pledges', (select count(*) from public.support_pledges where created_at >= p_from and created_at < p_to),
      'pledged_cents', (select coalesce(sum(total_cents), 0) from public.support_pledges where created_at >= p_from and created_at < p_to and status <> 'cancelled'),
      'newsletter', (select count(*) from public.newsletter_subscribers where created_at >= p_from and created_at < p_to),
      'releases', case when v_admin then (select count(*) from public.talent_releases where signed_at >= p_from and signed_at < p_to) end,
      'members', (select count(*) from public.member_profiles where created_at >= p_from and created_at < p_to)
    ),
    'pending', jsonb_build_object(
      'booking_new', (select count(*) from public.booking_requests where status = 'new'),
      'guest_new', (select count(*) from public.guest_requests where status = 'new'),
      'pledges_unpaid', (select count(*) from public.support_pledges where status = 'pending_payment'),
      'vip_unpaid', (select count(*) from public.support_pledges where status = 'pending_payment' and kind in ('supporter', 'vip')),
      'memberships_attention', (select count(*) from public.support_pledges where kind in ('supporter', 'vip') and source = 'manual'
        and (status = 'pending_payment' or (status = 'paid' and paid_through <= now()))),
      'donations_unpaid', (select count(*) from public.support_pledges where status = 'pending_payment' and kind = 'donation'),
      'drafts_pending', (select count(*) from public.content_drafts)
    ),
    'content', (
      select jsonb_object_agg(entity, counts) from (
        select 'episodes' as entity, jsonb_build_object('published', count(*) filter (where status = 'published'), 'draft', count(*) filter (where status = 'draft'), 'archived', count(*) filter (where status = 'archived')) as counts from public.episodes
        union all
        select 'reports', jsonb_build_object('published', count(*) filter (where status = 'published'), 'draft', count(*) filter (where status = 'draft'), 'archived', count(*) filter (where status = 'archived')) from public.reports
        union all
        select 'archive_items', jsonb_build_object('published', count(*) filter (where status = 'published'), 'draft', count(*) filter (where status = 'draft'), 'archived', count(*) filter (where status = 'archived')) from public.archive_items
        union all
        select 'sponsors', jsonb_build_object('published', count(*) filter (where status = 'published'), 'draft', count(*) filter (where status = 'draft'), 'archived', count(*) filter (where status = 'archived')) from public.sponsors
      ) x
    ),
    'subscribers', (select count(*) from public.newsletter_subscribers where status = 'subscribed'),
    'members', (select count(*) from public.member_profiles p where not exists (select 1 from public.admin_members m where m.user_id = p.user_id)),
    'episodes_without_media', (select count(*) from public.episodes where status = 'published' and youtube_id is null and audio_url is null and video_id is null),
    'media', (select count(*) from public.media_assets)
  );
end;
$$;

-- ------------------------------------------------ payment instructions

alter table public.site_config drop constraint site_config_key_check;
alter table public.site_config add constraint site_config_key_check
  check (key in ('brand', 'seo', 'contact', 'social', 'navigation', 'footer', 'ticker', 'fundraising', 'home', 'credits', 'about', 'watch', 'podcast', 'images', 'membership', 'payments'));

create or replace function private.validate_member_config()
returns trigger language plpgsql set search_path = '' as $$
declare
  v jsonb := new.value;
begin
  if new.key = 'membership' then
    if jsonb_typeof(v -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid:membership.enabled' using errcode = '22023';
    end if;
  elsif new.key = 'payments' then
    perform private.cfg_text(v -> 'cashapp', 'payments.cashapp', 31);
    if coalesce(v ->> 'cashapp', '') <> '' and v ->> 'cashapp' !~ '^\$[A-Za-z0-9_-]{1,30}$' then
      raise exception 'invalid:payments.cashapp' using errcode = '22023';
    end if;
    perform private.cfg_text(v -> 'zelle', 'payments.zelle', 120);
    perform private.cfg_url(v -> 'paypal', 'payments.paypal');
    if coalesce(v ->> 'paypal', '') <> '' and v ->> 'paypal' !~ '^https://(www\.)?(paypal\.me|paypal\.com)/' then
      raise exception 'invalid:payments.paypal' using errcode = '22023';
    end if;
    perform private.cfg_text(v -> 'note', 'payments.note', 300);
  end if;
  return new;
end;
$$;

insert into public.site_config (key, value) values ('payments', '{"cashapp": "", "zelle": "", "paypal": "", "note": ""}') on conflict (key) do nothing;

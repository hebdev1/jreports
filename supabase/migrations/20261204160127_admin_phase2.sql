-- Admin phase 2: what the admin could not do without new database rules.
--
-- 1. Memberships and donations the team records by hand: create one for a
--    payment that came in outside the site's forms, correct a name, email,
--    method or (for unpaid donations) the amount, and delete a test or spam
--    pledge that never received a payment. Stripe-managed pledges stay
--    read-only here, as before.
-- 2. VIP credit names: the team can correct the name a member chose for the
--    credits, or hide it. A hidden name stays hidden even if the member turns
--    "thank me" back on; the member's own choice is untouched.
-- 3. Live sessions: an optional number of places. Replies stop when it is
--    full (checked under a lock, so two last-second replies can't both get
--    in), and editors can remove a reply.
-- 4. Members list: filter by plan (Free / Supporter / VIP).
-- 5. Legal pages (terms, privacy, refunds) written in the admin and shown on
--    the site, in site_config under the new key 'legal'.

-- ======================================================== 1. pledges by hand

-- A pledge the team records itself (someone paid outside the site's forms).
create or replace function public.admin_create_pledge(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := p ->> 'kind';
  v_frequency text := coalesce(p ->> 'frequency', 'monthly');
  v_amount integer;
  v_method text := coalesce(p ->> 'method', '');
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_user uuid;
  v_ref text;
  v_id uuid;
begin
  if not private.has_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_kind not in ('donation', 'supporter', 'vip') then
    raise exception 'invalid:kind' using errcode = '22023';
  end if;
  if v_method not in ('Card', 'PayPal', 'Cash App', 'Zelle') then
    raise exception 'invalid:method' using errcode = '22023';
  end if;
  if char_length(v_name) > 120 then
    raise exception 'invalid:full_name' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'invalid:email' using errcode = '22023';
  end if;
  if v_kind = 'vip' and v_name = '' then
    raise exception 'required:full_name' using errcode = '22023';
  end if;

  if v_kind = 'donation' then
    if v_frequency not in ('once', 'monthly') then
      raise exception 'invalid:frequency' using errcode = '22023';
    end if;
    begin
      v_amount := (p ->> 'amount_cents')::integer;
    exception when others then
      raise exception 'invalid:amount_cents' using errcode = '22023';
    end;
    if v_amount is null or v_amount < 100 or v_amount > 10000000 then
      raise exception 'invalid:amount_cents' using errcode = '22023';
    end if;
  else
    v_frequency := 'monthly';
    v_amount := case v_kind when 'vip' then 4599 else 500 end;
  end if;

  -- Optional link to a member account (the Members page passes its id).
  if nullif(p ->> 'user_id', '') is not null then
    select u.id into v_user from auth.users u where u.id = (p ->> 'user_id')::uuid;
    if v_user is null then
      raise exception 'invalid:user_id' using errcode = '22023';
    end if;
  end if;

  v_ref := case v_kind
    when 'vip' then 'JR-VIP-' || nextval('private.vip_ref_seq')
    when 'supporter' then 'JR-S-' || nextval('private.supporter_ref_seq')
    else 'JR-D-' || nextval('private.donation_ref_seq')
  end;

  insert into public.support_pledges (reference, kind, frequency, amount_cents, cover_fees, total_cents, method, tier, full_name, email, user_id, source, notes)
  values (v_ref, v_kind, v_frequency, v_amount, false, v_amount, v_method,
          case v_kind when 'vip' then 'VIP' when 'supporter' then 'Supporter' end,
          v_name, v_email, v_user, 'manual', left(btrim(coalesce(p ->> 'notes', '')), 4000))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'reference', v_ref);
end;
$$;

-- Corrections: name, email and method on any manual pledge; amount and
-- frequency only on a donation that has no payment recorded yet.
create or replace function public.admin_update_pledge(p_pledge uuid, p_expected_updated_at timestamptz, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.support_pledges;
  v_name text;
  v_email text;
  v_method text;
  v_amount integer;
  v_frequency text;
  v_paid boolean;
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

  v_name := btrim(coalesce(p ->> 'full_name', r.full_name));
  v_email := lower(btrim(coalesce(p ->> 'email', r.email)));
  v_method := coalesce(p ->> 'method', r.method);
  if char_length(v_name) > 120 or (r.kind = 'vip' and v_name = '') then
    raise exception 'invalid:full_name' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'invalid:email' using errcode = '22023';
  end if;
  if v_method not in ('Card', 'PayPal', 'Apple Pay', 'Google Pay', 'Cash App', 'Zelle') then
    raise exception 'invalid:method' using errcode = '22023';
  end if;

  v_amount := r.amount_cents;
  v_frequency := r.frequency;
  if r.kind = 'donation' and (p ? 'amount_cents' or p ? 'frequency') then
    v_paid := exists (select 1 from public.pledge_payments where pledge_id = r.id and voided_at is null);
    if v_paid then
      raise exception 'invalid:already_paid' using errcode = '22023';
    end if;
    if p ? 'amount_cents' then
      begin
        v_amount := (p ->> 'amount_cents')::integer;
      exception when others then
        raise exception 'invalid:amount_cents' using errcode = '22023';
      end;
      if v_amount is null or v_amount < 100 or v_amount > 10000000 then
        raise exception 'invalid:amount_cents' using errcode = '22023';
      end if;
    end if;
    if p ? 'frequency' then
      v_frequency := p ->> 'frequency';
      if v_frequency not in ('once', 'monthly') then
        raise exception 'invalid:frequency' using errcode = '22023';
      end if;
    end if;
  end if;

  update public.support_pledges set
    full_name = v_name,
    email = v_email,
    method = v_method,
    amount_cents = v_amount,
    -- A corrected donation amount replaces the total (the fee cover no longer applies).
    total_cents = case when v_amount <> r.amount_cents then v_amount else r.total_cents end,
    cover_fees = case when v_amount <> r.amount_cents then false else r.cover_fees end,
    frequency = v_frequency
  where id = r.id;

  return (select jsonb_build_object('updated_at', s.updated_at) from public.support_pledges s where s.id = r.id);
end;
$$;

-- Test or spam: delete a manual pledge that never had a payment, voided or not
-- (payments keep the ledger honest, so a pledge that had one is cancelled instead).
create or replace function public.admin_delete_pledge(p_pledge uuid, p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.support_pledges;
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
  if exists (select 1 from public.pledge_payments where pledge_id = r.id) then
    raise exception 'invalid:has_payments' using errcode = '22023';
  end if;
  delete from public.support_pledges where id = r.id;
end;
$$;

revoke execute on function public.admin_create_pledge(jsonb), public.admin_update_pledge(uuid, timestamptz, jsonb), public.admin_delete_pledge(uuid, timestamptz) from public, anon;
grant execute on function public.admin_create_pledge(jsonb), public.admin_update_pledge(uuid, timestamptz, jsonb), public.admin_delete_pledge(uuid, timestamptz) to authenticated;

-- ========================================================= 2. credit names

alter table public.member_profiles add column credits_blocked boolean not null default false;
comment on column public.member_profiles.credits_blocked is 'Set by the team: the name is left out of the public VIP credits whatever the member chose.';

create or replace function public.admin_set_member_credit(p_user uuid, p_credit_name text, p_blocked boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('editor') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_credit_name, ''))) > 80 then
    raise exception 'invalid:credit_name' using errcode = '22023';
  end if;
  update public.member_profiles
    set credit_name = btrim(coalesce(p_credit_name, '')), credits_blocked = coalesce(p_blocked, false)
    where user_id = p_user;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.admin_set_member_credit(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_member_credit(uuid, text, boolean) to authenticated;

create or replace function public.vip_credits()
returns table (name text)
language sql stable security definer set search_path = '' as $$
  select distinct coalesce(nullif(btrim(p.credit_name), ''), nullif(btrim(p.display_name), '')) as name
  from public.member_profiles p
  where p.show_in_credits
    and not p.credits_blocked
    and coalesce(nullif(btrim(p.credit_name), ''), nullif(btrim(p.display_name), '')) is not null
    and exists (
      select 1 from public.support_pledges s
      where s.user_id = p.user_id and s.kind = 'vip' and s.status in ('paid', 'cancelled') and s.paid_through > now()
    )
  order by 1
$$;

-- ==================================================== 3. places and replies

alter table public.member_events add column capacity integer check (capacity is null or capacity between 1 and 100000);
comment on column public.member_events.capacity is 'How many members can ask to attend; empty = no limit.';

create or replace function private.event_rsvp_capacity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_capacity integer;
begin
  -- Lock the event row so two replies at the same moment are counted one after the other.
  select capacity into v_capacity from public.member_events where id = new.event_id for update;
  if v_capacity is not null and (select count(*) from public.member_event_rsvps where event_id = new.event_id) >= v_capacity then
    raise exception 'event_full' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger member_event_rsvps_capacity before insert on public.member_event_rsvps for each row execute function private.event_rsvp_capacity();

create policy "Editors remove replies" on public.member_event_rsvps for delete to authenticated using (private.has_role('editor'));

-- Places left, for the member's Live page (members can't count other replies).
create or replace function public.event_places_left(p_event uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select case when e.capacity is null then null
              else greatest(e.capacity - (select count(*)::integer from public.member_event_rsvps r where r.event_id = e.id), 0) end
  from public.member_events e
  where e.id = p_event and e.status = 'published' and (select private.member_tier()) >= e.min_tier
$$;
revoke execute on function public.event_places_left(uuid) from public, anon;
grant execute on function public.event_places_left(uuid) to authenticated;

-- ============================================== 4. members list by plan

drop function public.admin_member_list(text, integer, integer);
create or replace function public.admin_member_list(p_search text default '', p_limit integer default 25, p_offset integer default 0, p_tier integer default null)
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
  if p_tier is not null and p_tier not in (0, 1, 2) then
    raise exception 'invalid:tier' using errcode = '22023';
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
      where (btrim(coalesce(p_search, '')) = ''
         or u.email ilike v_term or p.display_name ilike v_term or p.member_no ilike v_term)
        and (p_tier is null or coalesce(pl.tier, 0) = p_tier)
    )
    select r.*, count(*) over () as total
    from rows r
    order by r.created_at desc
    limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end;
$$;
revoke execute on function public.admin_member_list(text, integer, integer, integer) from public, anon;
grant execute on function public.admin_member_list(text, integer, integer, integer) to authenticated;

-- ======================================================= 5. legal pages

alter table public.site_config drop constraint site_config_key_check;
alter table public.site_config add constraint site_config_key_check
  check (key in ('brand', 'seo', 'contact', 'social', 'navigation', 'footer', 'ticker', 'fundraising', 'home', 'credits', 'about', 'watch', 'podcast', 'images', 'membership', 'payments', 'legal'));

-- { terms | privacy | refunds: { title, updatedOn ('YYYY-MM-DD' or ''), body (TipTap doc or null) } }
create or replace function private.validate_legal_config()
returns trigger language plpgsql set search_path = '' as $$
declare
  v jsonb := new.value;
  k text;
  page jsonb;
begin
  if new.key <> 'legal' then
    return new;
  end if;
  if jsonb_typeof(v) <> 'object' then
    raise exception 'invalid:legal' using errcode = '22023';
  end if;
  foreach k in array array['terms', 'privacy', 'refunds'] loop
    page := v -> k;
    if page is null or jsonb_typeof(page) <> 'object' then
      raise exception 'invalid:legal.%', k using errcode = '22023';
    end if;
    perform private.cfg_text(page -> 'title', 'legal.' || k || '.title', 120, true);
    if coalesce(page ->> 'updatedOn', '') <> '' and page ->> 'updatedOn' !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid:legal.%.updatedOn', k using errcode = '22023';
    end if;
    if page ? 'body' and jsonb_typeof(page -> 'body') <> 'null'
       and (jsonb_typeof(page -> 'body') <> 'object' or page -> 'body' ->> 'type' is distinct from 'doc') then
      raise exception 'invalid:legal.%.body', k using errcode = '22023';
    end if;
  end loop;
  if octet_length(v::text) > 400000 then
    raise exception 'invalid:legal.too_long' using errcode = '22023';
  end if;
  return new;
end;
$$;
grant execute on function private.validate_legal_config() to authenticated;
create trigger site_config_validate_legal before insert or update on public.site_config for each row execute function private.validate_legal_config();

insert into public.site_config (key, value) values ('legal', '{
  "terms": {"title": "Terms of use", "updatedOn": "", "body": null},
  "privacy": {"title": "Privacy policy", "updatedOn": "", "body": null},
  "refunds": {"title": "Refund policy", "updatedOn": "", "body": null}
}') on conflict (key) do nothing;

-- The member page shows the team's credits choice too.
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
      'credits_blocked', p.credits_blocked,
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

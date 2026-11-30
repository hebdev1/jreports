-- Member accounts (M1): every signed-up visitor gets a profile. Plans,
-- payments and gated content come in later migrations; until the founder
-- turns site_config.membership.enabled on, the site doesn't advertise any of it.
--
-- Security notes
-- * Members can read and change only their own profile, and only the
--   display name and credit fields (column grants). The member number and
--   timestamps are set by the database.
-- * The profile trigger on auth.users never raises: a failure there would block
--   every sign-up and every team invitation.
-- * Newsletter preferences are reached through two functions that act only on
--   the signed-in user's own, confirmed email address.

-- ------------------------------------------------------------------ profiles

create sequence private.member_no_seq start 1001;

create table public.member_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  member_no text not null unique,
  display_name text not null default '' check (char_length(display_name) <= 120),
  credit_name text not null default '' check (char_length(credit_name) <= 80),
  show_in_credits boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.member_profiles is 'One row per member account (auth.users). Members edit display_name, credit_name and show_in_credits only.';

alter table public.member_profiles enable row level security;
create policy "Members read their own profile" on public.member_profiles
  for select to authenticated using (user_id = (select auth.uid()) or private.has_role('viewer'));
create policy "Members edit their own profile" on public.member_profiles
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.member_profiles from public, anon, authenticated;
grant select on public.member_profiles to authenticated;
grant update (display_name, credit_name, show_in_credits) on public.member_profiles to authenticated;

create or replace function private.member_profile_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.display_name := btrim(new.display_name);
  new.credit_name := btrim(new.credit_name);
  new.updated_at := now();
  return new;
end;
$$;
create trigger member_profiles_touch before update on public.member_profiles
  for each row execute function private.member_profile_touch();

create or replace function private.create_member_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.member_profiles (user_id, member_no, display_name)
    values (
      new.id,
      'JR-M-' || nextval('private.member_no_seq'),
      left(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), 120)
    )
    on conflict (user_id) do nothing;
  exception when others then
    raise warning 'member profile not created for %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;
create trigger on_auth_user_created_member_profile after insert on auth.users
  for each row execute function private.create_member_profile();

-- Existing accounts (the team) get a profile too.
insert into public.member_profiles (user_id, member_no, display_name)
select u.id, 'JR-M-' || nextval('private.member_no_seq'), coalesce(m.display_name, '')
from auth.users u
left join public.admin_members m on m.user_id = u.id
order by u.created_at
on conflict (user_id) do nothing;

-- The signed-in member's profile, created on the spot if the trigger missed it.
create or replace function public.member_profile()
returns table (member_no text, display_name text, credit_name text, show_in_credits boolean, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.member_profiles (user_id, member_no)
  values (v_uid, 'JR-M-' || nextval('private.member_no_seq'))
  on conflict (user_id) do nothing;
  return query
    select p.member_no, p.display_name, p.credit_name, p.show_in_credits, p.created_at
    from public.member_profiles p where p.user_id = v_uid;
end;
$$;
revoke execute on function public.member_profile() from public, anon;
grant execute on function public.member_profile() to authenticated;

-- ---------------------------------------------------------------- newsletter

-- The signed-in user's email, only once it has been confirmed.
create or replace function private.confirmed_email()
returns text language sql stable security definer set search_path = '' as $$
  select u.email from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

alter table public.newsletter_subscribers drop constraint newsletter_subscribers_source_check;
alter table public.newsletter_subscribers add constraint newsletter_subscribers_source_check
  check (source in ('subscribe_dialog', 'footer', 'account'));

create or replace function public.member_newsletter_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := private.confirmed_email();
  r public.newsletter_subscribers;
begin
  if v_email is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.newsletter_subscribers where lower(email) = lower(v_email);
  if not found or r.status <> 'subscribed' then
    return jsonb_build_object('subscribed', false);
  end if;
  return jsonb_build_object(
    'subscribed', true,
    'language', r.language,
    'alert_premiere', r.alert_premiere,
    'alert_briefing', r.alert_briefing,
    'alert_breaking', r.alert_breaking
  );
end;
$$;

create or replace function public.member_newsletter_set(payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_email text := private.confirmed_email();
  v_premiere boolean;
  v_briefing boolean;
  v_breaking boolean;
begin
  if v_email is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'invalid:payload' using errcode = '22023';
  end if;

  -- Unsubscribing keeps the row (the team's exports filter on status), like the admin does.
  if not private.flag(payload -> 'subscribed', 'subscribed') then
    update public.newsletter_subscribers set status = 'unsubscribed', updated_at = now()
    where lower(email) = lower(v_email) and status <> 'unsubscribed';
    return;
  end if;

  v_premiere := private.flag(payload -> 'alert_premiere', 'alerts');
  v_briefing := private.flag(payload -> 'alert_briefing', 'alerts');
  v_breaking := private.flag(payload -> 'alert_breaking', 'alerts');
  if not (v_premiere or v_briefing or v_breaking) then
    raise exception 'required:alerts' using errcode = '22023';
  end if;

  insert into public.newsletter_subscribers (email, language, alert_premiere, alert_briefing, alert_breaking, source)
  values (
    v_email,
    private.pick_one(payload ->> 'language', 'language', array['English', 'Français', 'Kreyòl', 'Español']),
    v_premiere, v_briefing, v_breaking,
    'account'
  )
  on conflict ((lower(email))) do update
    set language = excluded.language,
        alert_premiere = excluded.alert_premiere,
        alert_briefing = excluded.alert_briefing,
        alert_breaking = excluded.alert_breaking,
        status = 'subscribed',
        updated_at = now();
end;
$$;

revoke execute on function public.member_newsletter_get(), public.member_newsletter_set(jsonb) from public, anon;
grant execute on function public.member_newsletter_get(), public.member_newsletter_set(jsonb) to authenticated;
-- The helpers they call run as the function owner; members never call them directly.
revoke execute on function private.confirmed_email() from public, anon, authenticated;

-- ------------------------------------------------------- membership switch

alter table public.site_config drop constraint site_config_key_check;
alter table public.site_config add constraint site_config_key_check
  check (key in ('brand', 'seo', 'contact', 'social', 'navigation', 'footer', 'ticker', 'fundraising', 'home', 'credits', 'about', 'watch', 'podcast', 'images', 'membership'));

-- Validates the settings groups added for members. The original
-- validate_config() trigger still stamps version, updated_at and updated_by.
create or replace function private.validate_member_config()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.key = 'membership' then
    if jsonb_typeof(new.value -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid:membership.enabled' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
grant execute on function private.validate_member_config() to authenticated;
create trigger site_config_validate_member before insert or update on public.site_config
  for each row execute function private.validate_member_config();

insert into public.site_config (key, value) values ('membership', '{"enabled": false}') on conflict (key) do nothing;

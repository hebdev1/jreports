-- VIP benefits (M4): live sessions (premieres, the monthly Q&A, events),
-- the VIP briefing, and names in the credits.
--
-- * member_events: each live session with its join link. Members see an
--   event only when their plan includes it (min_tier), so the join link is
--   never sent to anyone else. RSVPs are for events with limited places.
-- * briefings: James's members-only letter, rich text like report articles.
-- * vip_credits(): the names active VIP members chose to show in the credits
--   (only members who opted in, only the name they gave).
-- * Editors write drafts; only admins publish or change a published item.

create or replace function private.perk_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.has_role('admin') then
    if new.status <> 'draft' or (tg_op = 'UPDATE' and old.status <> 'draft') then
      raise exception 'forbidden:publish' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    new.published_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$$;
grant execute on function private.perk_guard() to authenticated;

-- ------------------------------------------------------------- live sessions

create table public.member_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('premiere', 'qa', 'event')),
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 2000),
  starts_at timestamptz not null,
  ends_at timestamptz check (ends_at is null or ends_at > starts_at),
  location text not null default '' check (char_length(location) <= 200),
  join_url text not null default '' check (join_url = '' or (join_url ~ '^https://[^\s]+$' and char_length(join_url) <= 500)),
  rsvp boolean not null default false,
  min_tier integer not null default 2 check (min_tier in (1, 2)),
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.member_events is 'Members-only live sessions. A member sees an event (and its join link) only when their plan includes it.';
create index member_events_starts_idx on public.member_events (starts_at desc);
alter table public.member_events enable row level security;
create policy "Read events by plan" on public.member_events for select to authenticated using (
  (select private.has_role('viewer'))
  or (status = 'published' and (select private.member_tier()) >= min_tier)
);
create policy "Editors add events" on public.member_events for insert to authenticated with check (private.has_role('editor'));
create policy "Editors edit events" on public.member_events for update to authenticated using (private.has_role('editor')) with check (private.has_role('editor'));
create policy "Admins delete events" on public.member_events for delete to authenticated using (private.has_role('admin'));
revoke all on public.member_events from public, anon, authenticated;
grant select, insert, update, delete on public.member_events to authenticated;
create trigger member_events_guard before insert or update on public.member_events for each row execute function private.perk_guard();
create trigger member_events_audit after insert or update or delete on public.member_events for each row execute function private.audit();

create table public.member_event_rsvps (
  event_id uuid not null references public.member_events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
alter table public.member_event_rsvps enable row level security;
create policy "Members see their replies" on public.member_event_rsvps for select to authenticated using (user_id = (select auth.uid()) or private.has_role('viewer'));
-- A member can reply only to an event they can see that takes replies and hasn't started.
create policy "Members reply" on public.member_event_rsvps for insert to authenticated with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.member_events e where e.id = event_id and e.rsvp and e.starts_at > now())
);
create policy "Members withdraw" on public.member_event_rsvps for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.member_event_rsvps from public, anon, authenticated;
grant select, insert, delete on public.member_event_rsvps to authenticated;

-- RSVP counts and names for the team.
create or replace function public.admin_event_rsvps(p_event uuid)
returns table (user_id uuid, display_name text, email text, member_no text, replied_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not private.has_role('viewer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select r.user_id, coalesce(p.display_name, ''), u.email::text, coalesce(p.member_no, ''), r.created_at
    from public.member_event_rsvps r
    join auth.users u on u.id = r.user_id
    left join public.member_profiles p on p.user_id = r.user_id
    where r.event_id = p_event
    order by r.created_at;
end;
$$;
revoke execute on function public.admin_event_rsvps(uuid) from public, anon;
grant execute on function public.admin_event_rsvps(uuid) to authenticated;

-- ---------------------------------------------------------------- briefings

create table public.briefings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  summary text not null default '' check (char_length(summary) <= 400),
  body jsonb check (body is null or (jsonb_typeof(body) = 'object' and body ->> 'type' = 'doc' and octet_length(body::text) <= 1000000)),
  language text not null default 'English' check (language in ('English', 'Français', 'Kreyòl', 'Español')),
  min_tier integer not null default 2 check (min_tier in (1, 2)),
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.briefings is 'The VIP briefing: letters from James for members. Rendered from a whitelist of rich-text nodes.';
create index briefings_published_idx on public.briefings (published_at desc);
alter table public.briefings enable row level security;
create policy "Read briefings by plan" on public.briefings for select to authenticated using (
  (select private.has_role('viewer'))
  or (status = 'published' and (select private.member_tier()) >= min_tier)
);
create policy "Editors add briefings" on public.briefings for insert to authenticated with check (private.has_role('editor'));
create policy "Editors edit briefings" on public.briefings for update to authenticated using (private.has_role('editor')) with check (private.has_role('editor'));
create policy "Admins delete briefings" on public.briefings for delete to authenticated using (private.has_role('admin'));
revoke all on public.briefings from public, anon, authenticated;
grant select, insert, update, delete on public.briefings to authenticated;
create trigger briefings_guard before insert or update on public.briefings for each row execute function private.perk_guard();
create trigger briefings_audit after insert or update or delete on public.briefings for each row execute function private.audit();

-- ------------------------------------------------------------------ credits

-- Names of active VIP members who chose to be thanked, as they wrote them.
create or replace function public.vip_credits()
returns table (name text)
language sql stable security definer set search_path = '' as $$
  select distinct coalesce(nullif(btrim(p.credit_name), ''), nullif(btrim(p.display_name), '')) as name
  from public.member_profiles p
  where p.show_in_credits
    and coalesce(nullif(btrim(p.credit_name), ''), nullif(btrim(p.display_name), '')) is not null
    and exists (
      select 1 from public.support_pledges s
      where s.user_id = p.user_id and s.kind = 'vip' and s.status in ('paid', 'cancelled') and s.paid_through > now()
    )
  order by 1
$$;
revoke execute on function public.vip_credits() from public;
grant execute on function public.vip_credits() to anon, authenticated;

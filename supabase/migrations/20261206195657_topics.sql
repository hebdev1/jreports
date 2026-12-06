-- Topics the team manages: the categories of episodes, reports and guest
-- requests were a fixed list (Haiti, Immigration, Politics, Community,
-- Culture, Sports, Entertainment) checked in three tables and in the guest
-- form. They become rows the admin adds, renames, colours, describes and
-- orders; content points at them by name (on update cascade, so renaming a
-- topic renames it everywhere), and a topic in use can't be deleted.

create table public.topics (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 40 and name = btrim(name)),
  description text not null default '' check (char_length(description) <= 120),
  color text not null default '#0B1F5C' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.topics is 'Categories of episodes, reports and guest requests, managed in the admin (Content → Topics).';

insert into public.topics (name, description, color, sort_order) values
  ('Haiti', 'Politics, security and daily life', '#00209F', 1),
  ('Immigration', 'TPS, asylum, parole and deportation', '#D21034', 2),
  ('Politics', 'Elections, policy and the diaspora vote', '#8A0B24', 3),
  ('Community', 'South Florida neighborhoods and families', '#0B1F5C', 4),
  ('Culture', 'Art, music and Haitian identity', '#081230', 5),
  ('Sports', 'Athletes, teams and the games we follow', '#B00D2B', 6),
  ('Entertainment', 'Film, TV, music and the people behind them', '#4A5578', 7);

alter table public.topics enable row level security;
create policy "Anyone reads topics" on public.topics for select to anon, authenticated using (true);
create policy "Editors add topics" on public.topics for insert to authenticated with check (private.has_role('editor'));
create policy "Editors edit topics" on public.topics for update to authenticated using (private.has_role('editor')) with check (private.has_role('editor'));
create policy "Admins delete topics" on public.topics for delete to authenticated using (private.has_role('admin'));
revoke all on public.topics from public, anon, authenticated;
grant select on public.topics to anon, authenticated;
grant insert, update, delete on public.topics to authenticated;
create trigger topics_stamp before update on public.topics for each row execute function private.stamp_updated();
create trigger topics_audit after insert or update or delete on public.topics for each row execute function private.audit();

-- Content points at a topic by name. Renaming cascades; deleting one in use is refused.
alter table public.episodes drop constraint episodes_topic_check,
  add constraint episodes_topic_fkey foreign key (topic) references public.topics (name) on update cascade;
alter table public.reports drop constraint reports_topic_check,
  add constraint reports_topic_fkey foreign key (topic) references public.topics (name) on update cascade;
alter table public.guest_requests drop constraint guest_requests_topic_check,
  add constraint guest_requests_topic_fkey foreign key (topic) references public.topics (name) on update cascade;
create index episodes_topic_idx on public.episodes (topic);
create index reports_topic_idx on public.reports (topic);
create index guest_requests_topic_idx on public.guest_requests (topic);

-- How many items use each topic, for the admin (deleting is offered only at zero).
create or replace function public.admin_topic_usage()
returns table (name text, episodes bigint, reports bigint, guest_requests bigint)
language sql stable security definer set search_path = '' as $$
  select t.name,
    (select count(*) from public.episodes e where e.topic = t.name),
    (select count(*) from public.reports r where r.topic = t.name),
    (select count(*) from public.guest_requests g where g.topic = t.name)
  from public.topics t
  where private.has_role('viewer')
$$;
revoke execute on function public.admin_topic_usage() from public, anon;
grant execute on function public.admin_topic_usage() to authenticated;

-- The guest form accepts the current topics.
create or replace function public.submit_guest_request(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_ref text;
begin
  perform private.reject_bots(payload);
  v_email := private.clean_email(payload ->> 'email');
  if (select count(*) from public.guest_requests where lower(email) = lower(v_email) and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_ref := 'JR-G-' || nextval('private.guest_ref_seq');
  insert into public.guest_requests (reference, full_name, title_org, email, phone, topic, languages, format, links, pitch)
  values (
    v_ref,
    private.clean(payload ->> 'full_name', 'full_name', 120, true),
    private.clean(payload ->> 'title_org', 'title_org', 160),
    v_email,
    private.clean_phone(payload ->> 'phone'),
    private.pick_one(payload ->> 'topic', 'topic', (select coalesce(array_agg(t.name order by t.sort_order), '{}') from public.topics t)),
    private.pick_many(payload -> 'languages', 'languages', array['English', 'Français', 'Kreyòl', 'Español']),
    private.pick_one(payload ->> 'format', 'format', array['One-on-one interview', 'Remote · video call']),
    private.clean(payload ->> 'links', 'links', 500),
    private.clean(payload ->> 'pitch', 'pitch', 4000, true)
  );
  return v_ref;
end;
$$;

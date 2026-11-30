-- Member content (M3): episodes and reports can be for Supporters or VIP
-- members only, and public ones can open early to VIP members.
--
-- * access: 'public' (everyone), 'supporter' (Supporter and VIP), 'vip'.
-- * early_access_hours: for public items, how long VIP members see them
--   before everyone. public_at is set when the item is first published
--   (published + those hours) and is null when there is no early access.
-- * Gating is row-level: a visitor who may not read an item gets no row at
--   all (no title leak through the API, no body, no video or YouTube id).
--   The site shows a "members only" teaser from content_teasers(), which
--   returns only safe columns.
-- * Both old read policies are replaced by one: permissive policies are
--   OR'd, so leaving either in place would open everything again.
-- * Members-only videos live in the private "member-videos" bucket. Nobody
--   outside the team can list or read it; the member-video-url function
--   hands out one-hour links to people who may read the episode.

-- ------------------------------------------------------------------ columns

alter table public.episodes
  add column access text not null default 'public' check (access in ('public', 'supporter', 'vip')),
  add column early_access_hours integer not null default 0 check (early_access_hours in (0, 24, 48, 72)),
  add column public_at timestamptz;
alter table public.reports
  add column access text not null default 'public' check (access in ('public', 'supporter', 'vip')),
  add column early_access_hours integer not null default 0 check (early_access_hours in (0, 24, 48, 72)),
  add column public_at timestamptz;
grant select (access, early_access_hours, public_at) on public.episodes, public.reports to anon;

-- Early access starts when an item is first published.
create or replace function private.stamp_public_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published')
     and new.public_at is null and new.access = 'public' and new.early_access_hours > 0 then
    new.public_at := now() + make_interval(hours => new.early_access_hours);
  end if;
  return new;
end;
$$;
grant execute on function private.stamp_public_at() to authenticated;
create trigger episodes_public_at before insert or update on public.episodes for each row execute function private.stamp_public_at();
create trigger reports_public_at before insert or update on public.reports for each row execute function private.stamp_public_at();

-- Drafts may change access and early access; publishing applies them.
create or replace function private.editable_columns(p_entity text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_entity
    when 'episodes' then array['number', 'title', 'dek', 'guest', 'topic', 'language', 'duration_seconds', 'published_on', 'youtube_id', 'audio_url', 'video_id', 'chapters', 'image_id', 'seo_title', 'seo_description', 'access', 'early_access_hours']
    when 'reports' then array['topic', 'title', 'dek', 'read_minutes', 'published_on', 'url', 'body', 'image_id', 'author', 'seo_title', 'seo_description', 'access', 'early_access_hours']
    when 'archive_items' then array['name', 'show', 'image_url', 'href', 'sort_order']
    when 'sponsors' then array['name', 'name_accent', 'tagline', 'website_url', 'phone', 'image_id', 'thanks_text', 'thanks_image_id', 'placements', 'sort_order']
  end
$$;

-- -------------------------------------------------------------- read rules

-- Visitors (anon) evaluate the policies too, so they need these helpers.
-- Each one is security definer and only reveals the caller's own role/level.
grant usage on schema private to anon;
grant execute on function private.role_rank(text), private.admin_role(), private.has_role(text), private.member_tier() to anon;

-- Whether the caller may read an item (used by functions; policies inline it).
create or replace function private.can_read(p_access text, p_public_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_role('viewer')
    or (p_access = 'public' and (p_public_at is null or p_public_at <= now()))
    or private.member_tier() >= (case p_access when 'supporter' then 1 else 2 end)
$$;

drop policy "Visitors read published episodes" on public.episodes;
drop policy "Team reads all episodes" on public.episodes;
drop policy "Visitors read published reports" on public.reports;
drop policy "Team reads all reports" on public.reports;

-- (select ...) runs once per query, not once per row.
create policy "Read episodes by plan" on public.episodes for select to anon, authenticated using (
  (select private.has_role('viewer'))
  or (status = 'published' and (
    (access = 'public' and (public_at is null or public_at <= now()))
    or (select private.member_tier()) >= (case access when 'supporter' then 1 else 2 end)
  ))
);
create policy "Read reports by plan" on public.reports for select to anon, authenticated using (
  (select private.has_role('viewer'))
  or (status = 'published' and (
    (access = 'public' and (public_at is null or public_at <= now()))
    or (select private.member_tier()) >= (case access when 'supporter' then 1 else 2 end)
  ))
);

-- Members-only files (see below). Added here because the teaser function reads it.
alter table public.media_assets add column visibility text not null default 'public' check (visibility in ('public', 'members'));
grant select (visibility) on public.media_assets to anon;

-- What the site may show about an item the visitor can't open yet.
create or replace function public.content_teasers()
returns table (
  entity text, id text, title text, summary text, topic text, language text, published_on date, number integer,
  image_url text, image_alt text, access text, public_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select 'episodes'::text, e.id, e.title, e.dek, e.topic, e.language, e.published_on, e.number,
    m.url, m.alt, e.access, e.public_at
  from public.episodes e
  left join public.media_assets m on m.id = e.image_id and m.visibility = 'public'
  where e.status = 'published' and not private.can_read(e.access, e.public_at)
  union all
  select 'reports'::text, r.id, r.title, r.dek, r.topic, null::text, r.published_on, null::integer,
    m.url, m.alt, r.access, r.public_at
  from public.reports r
  left join public.media_assets m on m.id = r.image_id and m.visibility = 'public'
  where r.status = 'published' and not private.can_read(r.access, r.public_at)
$$;
revoke execute on function public.content_teasers() from public;
grant execute on function public.content_teasers() to anon, authenticated;

-- --------------------------------------------------------- members videos

alter table public.media_assets add constraint media_assets_members_video check (
  visibility = 'public' or (kind = 'video' and source = 'storage' and url like '%/storage/v1/object/member-videos/%')
);

-- Members-only files are invisible outside the team, even by id.
drop policy "Media is public" on public.media_assets;
create policy "Read media" on public.media_assets for select to anon, authenticated using (
  visibility = 'public' or (select private.has_role('viewer'))
);

-- Where a file lives is fixed when it is uploaded.
create or replace function private.media_visibility_fixed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.visibility is distinct from old.visibility then
    raise exception 'invalid:visibility' using errcode = '22023';
  end if;
  return new;
end;
$$;
grant execute on function private.media_visibility_fixed() to authenticated;
create trigger media_assets_visibility_fixed before update on public.media_assets for each row execute function private.media_visibility_fixed();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('member-videos', 'member-videos', false, 5368709120, array['video/mp4', 'video/webm', 'video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Editors upload member videos" on storage.objects for insert to authenticated with check (bucket_id = 'member-videos' and private.has_role('editor'));
create policy "Editors replace member videos" on storage.objects for update to authenticated using (bucket_id = 'member-videos' and private.has_role('editor')) with check (bucket_id = 'member-videos' and private.has_role('editor'));
create policy "Admins remove member videos" on storage.objects for delete to authenticated using (bucket_id = 'member-videos' and private.has_role('admin'));
create policy "Team reads member videos" on storage.objects for select to authenticated using (bucket_id = 'member-videos' and private.has_role('viewer'));

-- A gated or early-access episode must use a members-only video: a file in
-- the public bucket can be fetched by anyone who finds its address.
create or replace function private.check_gated_video()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.video_id is not null and (new.access <> 'public' or new.early_access_hours > 0)
     and (select m.visibility from public.media_assets m where m.id = new.video_id) is distinct from 'members' then
    raise exception 'invalid:video_members_only' using errcode = '22023';
  end if;
  return new;
end;
$$;
grant execute on function private.check_gated_video() to authenticated;
create trigger episodes_gated_video before insert or update on public.episodes for each row execute function private.check_gated_video();

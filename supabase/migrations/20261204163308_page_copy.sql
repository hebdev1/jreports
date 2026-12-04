-- Admin phase 3: page copy that was fixed in the code becomes editable.
--
-- New site_config keys (each saved on its own from Site → Page copy, and the
-- awards band from Site → About page):
--   booking  { services[{kicker,title,body,items[]}], adProducts[{tag,title,body,spec}], reachTitle, reachText, stats[{value,label}] }
--   support  { uses[{title,text}], amounts[int dollars] }
--   vip      { benefits[{title,text}], compare[{label,free,supporter,vip}], faq[{q,a}], faqPledge[{q,a}] }
--   awards   { title, text, stats[{value,label}] }
--   intros   { episodes, podcast, archive }
-- The rows start empty ('{}'): the site shows its built-in text until a page is
-- saved. Fields are checked when present, so a partial document stays valid.

alter table public.site_config drop constraint site_config_key_check;
alter table public.site_config add constraint site_config_key_check
  check (key in ('brand', 'seo', 'contact', 'social', 'navigation', 'footer', 'ticker', 'fundraising', 'home', 'credits', 'about', 'watch', 'podcast', 'images',
                 'membership', 'payments', 'legal', 'booking', 'support', 'vip', 'awards', 'intros'));

-- An array of objects, each with the given text fields (name:max_length), at most max_items long.
create or replace function private.cfg_items(v jsonb, path text, max_items integer, fields text[])
returns void language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  f text;
  i integer := 0;
begin
  if v is null then
    return;
  end if;
  if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > max_items then
    raise exception 'invalid:%', path using errcode = '22023';
  end if;
  for item in select * from jsonb_array_elements(v) loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'invalid:%[%]', path, i using errcode = '22023';
    end if;
    foreach f in array fields loop
      perform private.cfg_text(item -> split_part(f, ':', 1), path || '[' || i || '].' || split_part(f, ':', 1), split_part(f, ':', 2)::integer, true);
    end loop;
    i := i + 1;
  end loop;
end;
$$;

create or replace function private.validate_copy_config()
returns trigger language plpgsql set search_path = '' as $$
declare
  v jsonb := new.value;
  item jsonb;
  s jsonb;
  i integer;
begin
  if new.key not in ('booking', 'support', 'vip', 'awards', 'intros') then
    return new;
  end if;
  if jsonb_typeof(v) <> 'object' then
    raise exception 'invalid:%', new.key using errcode = '22023';
  end if;

  if new.key = 'booking' then
    perform private.cfg_items(v -> 'services', 'booking.services', 6, array['kicker:40', 'title:80', 'body:400']);
    if v ? 'services' then
      i := 0;
      for item in select * from jsonb_array_elements(v -> 'services') loop
        if jsonb_typeof(item -> 'items') is distinct from 'array' or jsonb_array_length(item -> 'items') > 8 then
          raise exception 'invalid:booking.services[%].items', i using errcode = '22023';
        end if;
        for s in select * from jsonb_array_elements(item -> 'items') loop
          perform private.cfg_text(s, 'booking.services[' || i || '].items', 80, true);
        end loop;
        i := i + 1;
      end loop;
    end if;
    perform private.cfg_items(v -> 'adProducts', 'booking.adProducts', 12, array['tag:60', 'title:80', 'body:400', 'spec:120']);
    perform private.cfg_items(v -> 'stats', 'booking.stats', 3, array['value:20', 'label:60']);
    if v ? 'reachTitle' then perform private.cfg_text(v -> 'reachTitle', 'booking.reachTitle', 120, true); end if;
    if v ? 'reachText' then perform private.cfg_text(v -> 'reachText', 'booking.reachText', 600); end if;

  elsif new.key = 'support' then
    perform private.cfg_items(v -> 'uses', 'support.uses', 6, array['title:60', 'text:300']);
    if v ? 'amounts' then
      if jsonb_typeof(v -> 'amounts') <> 'array' or jsonb_array_length(v -> 'amounts') not between 1 and 8 then
        raise exception 'invalid:support.amounts' using errcode = '22023';
      end if;
      for s in select * from jsonb_array_elements(v -> 'amounts') loop
        if jsonb_typeof(s) <> 'number' or (s #>> '{}')::numeric <> trunc((s #>> '{}')::numeric) or (s #>> '{}')::numeric not between 1 and 100000 then
          raise exception 'invalid:support.amounts' using errcode = '22023';
        end if;
      end loop;
    end if;

  elsif new.key = 'vip' then
    perform private.cfg_items(v -> 'benefits', 'vip.benefits', 12, array['title:80', 'text:300']);
    perform private.cfg_items(v -> 'compare', 'vip.compare', 15, array['label:80']);
    if v ? 'compare' then
      for item in select * from jsonb_array_elements(v -> 'compare') loop
        if jsonb_typeof(item -> 'free') <> 'boolean' or jsonb_typeof(item -> 'supporter') <> 'boolean' or jsonb_typeof(item -> 'vip') <> 'boolean' then
          raise exception 'invalid:vip.compare' using errcode = '22023';
        end if;
      end loop;
    end if;
    perform private.cfg_items(v -> 'faq', 'vip.faq', 10, array['q:160', 'a:600']);
    perform private.cfg_items(v -> 'faqPledge', 'vip.faqPledge', 10, array['q:160', 'a:600']);

  elsif new.key = 'awards' then
    if v ? 'title' then perform private.cfg_text(v -> 'title', 'awards.title', 120, true); end if;
    if v ? 'text' then perform private.cfg_text(v -> 'text', 'awards.text', 600); end if;
    perform private.cfg_items(v -> 'stats', 'awards.stats', 6, array['value:20', 'label:60']);

  elsif new.key = 'intros' then
    if v ? 'episodes' then perform private.cfg_text(v -> 'episodes', 'intros.episodes', 400); end if;
    if v ? 'podcast' then perform private.cfg_text(v -> 'podcast', 'intros.podcast', 400); end if;
    if v ? 'archive' then perform private.cfg_text(v -> 'archive', 'intros.archive', 400); end if;
  end if;
  return new;
end;
$$;
grant execute on function private.validate_copy_config(), private.cfg_items(jsonb, text, integer, text[]) to authenticated;
create trigger site_config_validate_copy before insert or update on public.site_config for each row execute function private.validate_copy_config();

insert into public.site_config (key, value) values ('booking', '{}'), ('support', '{}'), ('vip', '{}'), ('awards', '{}'), ('intros', '{}')
on conflict (key) do nothing;

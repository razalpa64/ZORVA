-- =====================================================================
-- ZORVA catalog overhaul migration (idempotent — safe to run repeatedly)
-- =====================================================================
-- Run this in the Supabase SQL Editor AFTER sql/zorva-setup.sql, on an
-- existing project (fresh projects: run setup first, then this file).
--
-- What it adds:
--   * volumes: a real Volume level between publication runs (series)
--     and issues, plus issues.volume_id (nullable — issues without a
--     volume sit directly under their run; existing records untouched).
--   * Keyword join tables for series/volumes/issues (titles already had
--     title_keywords), title-level characters/creators joins.
--   * titles.banner_asset_id / alt_title / language / sort_order,
--     series.imprint, publishers.slug / description.
--   * story_arcs / crossover_events / reading_orders / related_titles
--     (present in sql/schema.sql, missing from zorva-setup.sql).
--   * A public Supabase Storage bucket "covers" for uploaded artwork
--     (admins write, everyone reads). If the bucket cannot be created
--     the app falls back to storing pasted image URLs.
--
-- No existing rows are changed, guessed at, or deleted. New columns are
-- nullable/defaulted; issues keep volume_id = null until an admin
-- assigns them (never silently remapped).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. VOLUMES + issue link
-- ---------------------------------------------------------------------
create table if not exists public.volumes (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.series (id) on delete cascade,
  name text not null,
  volume_number text,
  description text,
  cover_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.issues
  add column if not exists volume_id uuid references public.volumes (id) on delete set null;

create index if not exists volumes_series_id_idx on public.volumes (series_id);
create index if not exists issues_volume_id_idx on public.issues (volume_id);
create index if not exists issues_series_id_idx on public.issues (series_id);

-- One volume number per run (when a number is actually given).
create unique index if not exists volumes_series_number_key
  on public.volumes (series_id, lower(volume_number))
  where volume_number is not null and volume_number <> '';

-- ---------------------------------------------------------------------
-- 2. KEYWORD + PEOPLE JOIN TABLES (many-to-many)
-- ---------------------------------------------------------------------
create table if not exists public.series_keywords (
  series_id uuid not null references public.series (id) on delete cascade,
  keyword_id uuid not null references public.keywords (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (series_id, keyword_id)
);

create table if not exists public.volume_keywords (
  volume_id uuid not null references public.volumes (id) on delete cascade,
  keyword_id uuid not null references public.keywords (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (volume_id, keyword_id)
);

create table if not exists public.issue_keywords (
  issue_id uuid not null references public.issues (id) on delete cascade,
  keyword_id uuid not null references public.keywords (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (issue_id, keyword_id)
);

create table if not exists public.title_characters (
  title_id uuid not null references public.titles (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, character_id)
);

create table if not exists public.title_creators (
  title_id uuid not null references public.titles (id) on delete cascade,
  creator_id uuid not null references public.creators (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, creator_id)
);

-- Case-insensitive keyword uniqueness (the app also dedupes by slug).
create unique index if not exists keywords_lower_name_key
  on public.keywords (lower(name));

-- ---------------------------------------------------------------------
-- 3. EXTRA METADATA COLUMNS
-- ---------------------------------------------------------------------
alter table public.titles
  add column if not exists banner_asset_id uuid,
  add column if not exists alt_title text,
  add column if not exists language text not null default 'en',
  add column if not exists sort_order integer not null default 0;

alter table public.series
  add column if not exists imprint text;

alter table public.publishers
  add column if not exists slug text,
  add column if not exists description text;

create unique index if not exists publishers_slug_key
  on public.publishers (slug)
  where slug is not null;

-- Backfill publisher slugs (identity data only — never guesses content).
update public.publishers
set slug = lower(regexp_replace(
  regexp_replace(
    regexp_replace(name, '&', ' and ', 'g'),
    '[^A-Za-z0-9]+', '-', 'g'),
  '^-+|-+$', '', 'g'))
where slug is null;

-- ---------------------------------------------------------------------
-- 4. STORY ORGANIZATION TABLES (parity with sql/schema.sql)
-- ---------------------------------------------------------------------
create table if not exists public.story_arcs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.story_arc_issues (
  arc_id uuid not null references public.story_arcs (id) on delete cascade,
  issue_id uuid not null references public.issues (id) on delete cascade,
  position integer not null default 0,
  primary_key uuid primary key default gen_random_uuid(),
  unique (arc_id, issue_id)
);

create table if not exists public.crossover_events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  start_date date,
  end_date date,
  created_at timestamptz not null default now()
);

create table if not exists public.crossover_event_issues (
  event_id uuid not null references public.crossover_events (id) on delete cascade,
  issue_id uuid not null references public.issues (id) on delete cascade,
  position integer not null default 0,
  primary_key uuid primary key default gen_random_uuid(),
  unique (event_id, issue_id)
);

create table if not exists public.reading_orders (
  id uuid primary key default gen_random_uuid(),
  title_id uuid references public.titles (id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.reading_order_items (
  reading_order_id uuid not null references public.reading_orders (id) on delete cascade,
  issue_id uuid not null references public.issues (id) on delete cascade,
  position integer not null default 0,
  primary_key uuid primary key default gen_random_uuid(),
  unique (reading_order_id, issue_id)
);

create table if not exists public.related_titles (
  title_id uuid not null references public.titles (id) on delete cascade,
  related_title_id uuid not null references public.titles (id) on delete cascade,
  relation text,
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, related_title_id),
  check (title_id <> related_title_id)
);

-- ---------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.volumes enable row level security;
alter table public.series_keywords enable row level security;
alter table public.volume_keywords enable row level security;
alter table public.issue_keywords enable row level security;
alter table public.title_characters enable row level security;
alter table public.title_creators enable row level security;
alter table public.story_arcs enable row level security;
alter table public.story_arc_issues enable row level security;
alter table public.crossover_events enable row level security;
alter table public.crossover_event_issues enable row level security;
alter table public.reading_orders enable row level security;
alter table public.reading_order_items enable row level security;
alter table public.related_titles enable row level security;

-- Volumes: public reads published volumes of published runs; admins all.
drop policy if exists "volumes_public_read" on public.volumes;
create policy "volumes_public_read" on public.volumes
  for select using (
    status = 'published'
    and exists (
      select 1 from public.series s
      join public.titles t on t.id = s.title_id
      where s.id = volumes.series_id
        and s.status = 'published'
        and t.status = 'published'
    )
  );
drop policy if exists "volumes_admin_all" on public.volumes;
create policy "volumes_admin_all" on public.volumes
  using (public.is_admin()) with check (public.is_admin());

-- Reference/join data: readable by everyone, writable only by admins.
do $$
declare t text;
begin
  for t in select unnest(array[
    'series_keywords','volume_keywords','issue_keywords',
    'title_characters','title_creators','story_arcs','story_arc_issues',
    'crossover_events','crossover_event_issues','reading_orders',
    'reading_order_items','related_titles'
  ])
  loop
    execute format('drop policy if exists %I on public.%I', t || '_public', t);
    execute format(
      'create policy %I on public.%I for select using (true)',
      t || '_public', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t);
  end loop;
end; $$;

-- ---------------------------------------------------------------------
-- 6. GRANTS + updated_at triggers for volumes
-- ---------------------------------------------------------------------
grant select on public.volumes, public.series_keywords, public.volume_keywords,
  public.issue_keywords, public.title_characters, public.title_creators,
  public.story_arcs, public.story_arc_issues, public.crossover_events,
  public.crossover_event_issues, public.reading_orders,
  public.reading_order_items, public.related_titles
  to anon, authenticated;
grant select, insert, update, delete on all tables in schema public
  to authenticated, service_role;

drop trigger if exists volumes_touch on public.volumes;
create trigger volumes_touch
  before update on public.volumes
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 7. COVER ARTWORK STORAGE (public bucket; admins upload)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('covers', 'covers', true)
on conflict (id) do nothing;

drop policy if exists "covers_public_read" on storage.objects;
create policy "covers_public_read" on storage.objects
  for select using (bucket_id = 'covers');

drop policy if exists "covers_admin_insert" on storage.objects;
create policy "covers_admin_insert" on storage.objects
  for insert with check (bucket_id = 'covers' and public.is_admin());

drop policy if exists "covers_admin_update" on storage.objects;
create policy "covers_admin_update" on storage.objects
  for update using (bucket_id = 'covers' and public.is_admin())
  with check (bucket_id = 'covers' and public.is_admin());

drop policy if exists "covers_admin_delete" on storage.objects;
create policy "covers_admin_delete" on storage.objects
  for delete using (bucket_id = 'covers' and public.is_admin());

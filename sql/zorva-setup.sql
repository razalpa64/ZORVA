-- =====================================================================
-- ZORVA — Supabase setup (RUN THIS ONCE)
-- Supabase Dashboard → SQL Editor → New query → paste everything → Run.
-- Idempotent: safe to run more than once. Uses your normal dashboard
-- login (the SQL editor runs with your database password server-side —
-- the password itself never enters the app or this file).
--
-- What this does:
--   1. Creates all ZORVA tables (auth profiles, catalog, user data).
--   2. Enables Row Level Security (RLS) on EVERY table.
--   3. Public may read only PUBLISHED catalog rows.
--   4. Users may read/write only their OWN private rows.
--   5. Admins (role in user_roles) may manage the catalog (is_admin()).
--   6. Auto-creates a profile + default role when a user signs up.
--   7. Seeds the 9 functional genres (taxonomy only — no fake comics).
--   8. Removes any demo/seed titles from earlier builds.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------

-- NOTE: if this project already ran an earlier version of this
-- script, also run sql/migration-catalog-overhaul.sql afterwards
-- (idempotent; adds volumes, keyword join tables, extra metadata
-- columns, story-organization tables and the covers storage bucket).
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  display_name text,
  avatar_url text,
  onboarding_completed boolean not null default false,
  account_status text not null default 'active',
  personalization_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username));

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table if not exists public.publishers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.franchises (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.genres (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.keywords (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.creators (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  created_at timestamptz not null default now()
);
create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.titles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  synopsis text,
  franchise_id uuid references public.franchises (id) on delete set null,
  primary_publisher_id uuid references public.publishers (id) on delete set null,
  cover_asset_id uuid,
  featured_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.series (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.titles (id) on delete cascade,
  name text not null,
  volume_number text,
  start_year integer,
  end_year integer,
  publisher_id uuid references public.publishers (id) on delete set null,
  format text,
  series_type text,
  description text,
  cover_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.issues (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.series (id) on delete cascade,
  issue_number text not null,
  issue_title text,
  publication_date date,
  display_order integer not null default 0,
  description text,
  page_count integer,
  cover_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists issues_series_number_key
  on public.issues (series_id, issue_number);

create table if not exists public.cover_assets (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,
  mime_type text,
  width integer,
  height integer,
  created_at timestamptz not null default now()
);

create table if not exists public.file_assets (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid references public.issues (id) on delete cascade,
  storage_provider text not null default 'google_drive',
  external_file_id text not null,
  original_filename text,
  mime_type text,
  file_size bigint,
  checksum text,
  processing_status text not null default 'pending'
    check (processing_status in ('pending','processing','ready','failed')),
  last_verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.title_genres (
  title_id uuid not null references public.titles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  unique (title_id, genre_id)
);
create table if not exists public.series_genres (
  series_id uuid not null references public.series (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  unique (series_id, genre_id)
);
create table if not exists public.issue_genres (
  issue_id uuid not null references public.issues (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  unique (issue_id, genre_id)
);
create table if not exists public.title_keywords (
  title_id uuid not null references public.titles (id) on delete cascade,
  keyword_id uuid not null references public.keywords (id) on delete cascade,
  unique (title_id, keyword_id)
);
create table if not exists public.issue_creators (
  issue_id uuid not null references public.issues (id) on delete cascade,
  creator_id uuid not null references public.creators (id) on delete cascade,
  unique (issue_id, creator_id)
);
create table if not exists public.issue_characters (
  issue_id uuid not null references public.issues (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  unique (issue_id, character_id)
);

create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  theme text default 'charcoal',
  reading_mode text default 'book',
  page_animation text default 'realistic',
  animation_quality text default 'realistic',
  reading_direction text default 'ltr',
  background_style text default 'charcoal',
  zoom_preference text default 'fit',
  show_page_counter boolean default true,
  show_toolbar boolean default true,
  autoplay boolean default false,
  preferred_library_layout text default 'grid',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reading_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid not null references public.issues (id) on delete cascade,
  page integer not null default 0,
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, issue_id)
);
create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  page integer not null default 0,
  note text,
  created_at timestamptz not null default now()
);
create table if not exists public.favorites (
  user_id uuid not null references public.profiles (id) on delete cascade,
  title_id uuid not null references public.titles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, title_id)
);
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.collection_items (
  collection_id uuid not null references public.collections (id) on delete cascade,
  issue_id uuid not null references public.issues (id) on delete cascade,
  primary key (collection_id, issue_id)
);
create table if not exists public.reading_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  title_snapshot text,
  page integer,
  read_at timestamptz not null default now()
);
create table if not exists public.user_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_type text not null,
  title_id uuid references public.titles (id) on delete set null,
  genre_id uuid references public.genres (id) on delete set null,
  value double precision,
  created_at timestamptz not null default now()
);
create table if not exists public.user_interests (
  user_id uuid not null references public.profiles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  interest_score double precision not null default 0,
  interaction_count integer not null default 0,
  last_interaction_at timestamptz,
  primary key (user_id, genre_id)
);
create table if not exists public.user_genre_preferences (
  user_id uuid not null references public.profiles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  primary key (user_id, genre_id)
);
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  actor_role text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb,
  created_at timestamptz not null default now()
);

-- updated_at triggers
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

do $$
declare t text;
begin
  for t in select 'public.profiles' union all select 'public.titles'
           union all select 'public.series' union all select 'public.issues'
           union all select 'public.user_preferences'
  loop
    execute format('drop trigger if exists set_updated_at on %s', t);
    execute format('create trigger set_updated_at before update on %s for each row execute function public.touch_updated_at()', t);
  end loop;
end; $$;

-- ---------------------------------------------------------------------
-- 2. SECURITY-DEFINER HELPERS (must exist before policies that use them)
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean language sql security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where p.id = auth.uid() and r.role = 'admin'
  );
$$;

-- Username -> email, used ONLY by the login flow before a session exists.
-- The app never displays the returned email and uses generic error
-- messages so valid/invalid usernames look identical.
create or replace function public.resolve_username_auth(p_username text)
returns table(email text)
language sql security definer
set search_path = public, pg_temp
as $$
  select a.email
  from public.profiles pl
  join auth.users a on a.id = pl.id
  where lower(pl.username) = lower(p_username)
    and pl.account_status = 'active'
  limit 1;
$$;

grant execute on function public.is_admin() to anon, authenticated, service_role;
grant execute on function public.resolve_username_auth(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. SIGNUP TRIGGER — profile + default role for every new auth user
-- ---------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_username text := new.raw_user_meta_data ->> 'username';
  v_name text := new.raw_user_meta_data ->> 'display_name';
begin
  if v_username is null or btrim(v_username) = '' then
    v_username := split_part(new.email, '@', 1);
  end if;

  insert into public.profiles (id, username, display_name, onboarding_completed)
  values (new.id, v_username, coalesce(v_name, v_username), false)
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict (user_id, role) do nothing;

  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: every existing user gets a profile username + default role.
insert into public.profiles (id, username, display_name)
select a.id,
       coalesce(a.raw_user_meta_data ->> 'username', split_part(a.email, '@', 1)),
       coalesce(a.raw_user_meta_data ->> 'display_name',
                a.raw_user_meta_data ->> 'username', split_part(a.email, '@', 1))
from auth.users a
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
select p.id, 'user' from public.profiles p
on conflict (user_id, role) do nothing;

-- ---------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

do $$
declare t text;
begin
  for t in
    select unnest(array[
      'profiles','user_roles','user_preferences','reading_progress',
      'bookmarks','favorites','collections','collection_items',
      'reading_history','user_activity','user_interests',
      'user_genre_preferences','audit_logs','publishers','franchises',
      'genres','keywords','creators','characters','titles','series',
      'issues','cover_assets','file_assets','title_genres',
      'series_genres','issue_genres','title_keywords','issue_creators',
      'issue_characters'
    ])
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end; $$;

-- Helper macro-style policies are written out explicitly for clarity.

-- profiles: own row read/update; admins read all.
drop policy if exists "profiles_self" on public.profiles;
create policy "profiles_self" on public.profiles
  using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists "profiles_admin_read" on public.profiles;
create policy "profiles_admin_read" on public.profiles
  for select using (public.is_admin());

-- user_roles: own read; admins manage (guarded again in the app UI).
drop policy if exists "user_roles_self_read" on public.user_roles;
create policy "user_roles_self_read" on public.user_roles
  for select using (auth.uid() = user_id);
drop policy if exists "user_roles_admin_all" on public.user_roles;
create policy "user_roles_admin_all" on public.user_roles
  using (public.is_admin()) with check (public.is_admin());

-- Private user tables: strictly own rows.
drop policy if exists "prefs_self" on public.user_preferences;
create policy "prefs_self" on public.user_preferences
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "progress_self" on public.reading_progress;
create policy "progress_self" on public.reading_progress
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "bookmarks_self" on public.bookmarks;
create policy "bookmarks_self" on public.bookmarks
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "favorites_self" on public.favorites;
create policy "favorites_self" on public.favorites
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "collections_self" on public.collections;
create policy "collections_self" on public.collections
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "collection_items_self" on public.collection_items;
create policy "collection_items_self" on public.collection_items
  using (
    exists (select 1 from public.collections c
            where c.id = collection_id and c.user_id = auth.uid())
  ) with check (
    exists (select 1 from public.collections c
            where c.id = collection_id and c.user_id = auth.uid())
  );

drop policy if exists "history_self" on public.reading_history;
create policy "history_self" on public.reading_history
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "activity_self" on public.user_activity;
create policy "activity_self" on public.user_activity
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "interests_self" on public.user_interests;
create policy "interests_self" on public.user_interests
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "genre_pref_self" on public.user_genre_preferences;
create policy "genre_pref_self" on public.user_genre_preferences
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "audit_admin_read" on public.audit_logs;
create policy "audit_admin_read" on public.audit_logs
  for select using (public.is_admin());
drop policy if exists "audit_insert_own" on public.audit_logs;
create policy "audit_insert_own" on public.audit_logs
  for insert with check (auth.uid() = actor_id);

-- Public catalog: published rows readable by everyone (anon included).
drop policy if exists "titles_public_read" on public.titles;
create policy "titles_public_read" on public.titles
  for select using (status = 'published');
drop policy if exists "titles_admin_all" on public.titles;
create policy "titles_admin_all" on public.titles
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "series_public_read" on public.series;
create policy "series_public_read" on public.series
  for select using (status = 'published');
drop policy if exists "series_admin_all" on public.series;
create policy "series_admin_all" on public.series
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "issues_public_read" on public.issues;
create policy "issues_public_read" on public.issues
  for select using (status = 'published');
drop policy if exists "issues_admin_all" on public.issues;
create policy "issues_admin_all" on public.issues
  using (public.is_admin()) with check (public.is_admin());

-- Reference data: readable by everyone, writable only by admins.
do $$
declare t text;
begin
  for t in select unnest(array[
    'publishers','franchises','genres','keywords','creators','characters',
    'title_genres','series_genres','issue_genres','title_keywords',
    'issue_creators','issue_characters','cover_assets'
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

-- File assets contain Drive file ids: signed-in readers + admins only.
drop policy if exists "file_assets_auth_read" on public.file_assets;
create policy "file_assets_auth_read" on public.file_assets
  for select to authenticated using (true);
drop policy if exists "file_assets_admin_all" on public.file_assets;
create policy "file_assets_admin_all" on public.file_assets
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 5. GRANTS (RLS still decides what each role may actually see/do)
-- ---------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;
grant select on public.publishers, public.franchises, public.genres,
  public.keywords, public.creators, public.characters, public.titles,
  public.series, public.issues, public.cover_assets, public.title_genres,
  public.series_genres, public.issue_genres, public.title_keywords,
  public.issue_creators, public.issue_characters, public.file_assets
  to anon, authenticated;
grant select, insert, update, delete on all tables in schema public
  to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. SEED — functional genre taxonomy only (no demo comics)
-- ---------------------------------------------------------------------

insert into public.genres (name) values
  ('Superhero'), ('Science Fiction'), ('Fantasy'), ('Horror'),
  ('Mystery'), ('Action'), ('Adventure'), ('Manga'),
  ('Independent Comics')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------
-- 7. CLEANUP — remove demo content shipped by earlier builds
-- ---------------------------------------------------------------------

delete from public.titles
where slug in ('secret-wars', 'spider-man', 'x-men', 'batman',
               'superman', 'justice-league');

delete from public.publishers p
where p.name in ('Marvel', 'DC', 'Independent Press')
  and not exists (select 1 from public.titles t where t.primary_publisher_id = p.id)
  and not exists (select 1 from public.series s where s.publisher_id = p.id);

delete from public.franchises f
where f.name in ('Marvel', 'DC', 'Independent')
  and not exists (select 1 from public.titles t where t.franchise_id = f.id);

-- ---------------------------------------------------------------------
-- 8. MAKE YOURSELF ADMIN (replace the email, run ONCE)
-- ---------------------------------------------------------------------
-- insert into public.profiles (id, username, display_name, onboarding_completed)
-- select id, 'admin', 'Administrator', true from auth.users where email = 'YOU@EXAMPLE.COM'
-- on conflict (id) do update set onboarding_completed = true;
--
-- insert into public.user_roles (user_id, role)
-- select id, 'admin' from auth.users where email = 'YOU@EXAMPLE.COM'
-- on conflict (user_id, role) do nothing;
--
-- Then sign in normally at /login — you will land in the admin panel.
-- =====================================================================

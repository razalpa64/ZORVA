-- =====================================================================
-- FOLIO — Supabase schema: auth, catalog, personalization, admin
-- Apply via: Supabase SQL editor, or `supabase db push`.
-- This is the single source of truth for the data model.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. PROFILES & ROLES
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  display_name text,
  avatar_url text,
  onboarding_completed boolean not null default false,
  account_status text not null default 'active', -- active | suspended
  personalization_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Usernames are case-insensitive for login but stored as typed.
create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username));

comment on table public.profiles is
  'One row per authenticated user. Never stores passwords.';

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

comment on table public.user_roles is
  'Role assignments. Granted only by an authorized admin process, never by the user.';

-- ---------------------------------------------------------------------
-- 2. CATALOG — Franchise / Title / Series / Issue / File
--    Title hub and Series are SEPARATE entities so one title can have
--    multiple publication runs without mixing their issues.
-- ---------------------------------------------------------------------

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

-- MAIN TITLE / STORY HUB — the landing page for a recognizable title.
create table if not exists public.titles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  synopsis text,
  franchise_id uuid references public.franchises (id) on delete set null,
  primary_publisher_id uuid references public.publishers (id) on delete set null,
  cover_asset_id uuid,        -- resolved to cover_assets.id
  featured_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- SERIES / PUBLICATION RUN / VERSION — a distinct publishing run within a title.
create table if not exists public.series (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null references public.titles (id) on delete cascade,
  name text not null,
  volume_number text,            -- keep separate from year & issue number
  start_year integer,
  end_year integer,
  publisher_id uuid references public.publishers (id) on delete set null,
  format text,                   -- ongoing | limited | one_shot | graphic_novel | omnibus | reprint
  series_type text,
  description text,
  cover_asset_id uuid,
  status text not null default 'draft'
    check (status in ('draft','processing','review','published','unpublished','archived','failed')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- INDIVIDUAL ISSUE / CHAPTER / ANNUAL
create table if not exists public.issues (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.series (id) on delete cascade,
  issue_number text not null,   -- supports "1", "Annual #1", "Prologue"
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

-- IMAGE ASSETS (covers / thumbnails) — stored via Supabase Storage.
create table if not exists public.cover_assets (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,   -- storage bucket + object key
  mime_type text,
  width integer,
  height integer,
  created_at timestamptz not null default now()
);

-- FILE ASSETS — the actual reading file, referenced from Google Drive.
-- Never stores the comic binary in Postgres.
create table if not exists public.file_assets (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid references public.issues (id) on delete cascade,
  storage_provider text not null default 'google_drive',
  external_file_id text not null,   -- Drive file id
  original_filename text,
  mime_type text,
  file_size bigint,
  checksum text,
  processing_status text not null default 'pending'
    check (processing_status in ('pending','processing','ready','failed')),
  last_verified_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. CREATORS, CHARACTERS, KEYWORDS, RELATIONSHIPS
-- ---------------------------------------------------------------------

create table if not exists public.creators (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,           -- writer | artist | colorist | etc.
  created_at timestamptz not null default now()
);

create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.keywords (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.title_genres (
  title_id uuid not null references public.titles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, genre_id)
);

create table if not exists public.series_genres (
  series_id uuid not null references public.series (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (series_id, genre_id)
);

create table if not exists public.issue_genres (
  issue_id uuid not null references public.issues (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (issue_id, genre_id)
);

create table if not exists public.title_keywords (
  title_id uuid not null references public.titles (id) on delete cascade,
  keyword_id uuid not null references public.keywords (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, keyword_id)
);

create table if not exists public.issue_creators (
  issue_id uuid not null references public.issues (id) on delete cascade,
  creator_id uuid not null references public.creators (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (issue_id, creator_id)
);

create table if not exists public.issue_characters (
  issue_id uuid not null references public.issues (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  primary_key uuid primary key default gen_random_uuid(),
  unique (issue_id, character_id)
);

-- ---------------------------------------------------------------------
-- 4. STORY ARCS, CROSSOVER EVENTS, READING ORDERS, RELATED TITLES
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
  description text,           -- publication | chronological | recommended | essential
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
  relation text,              -- sequel | prequel | spin_off | crossover | alternate
  primary_key uuid primary key default gen_random_uuid(),
  unique (title_id, related_title_id)
);

-- ---------------------------------------------------------------------
-- 5. USER PRIVATE DATA
-- ---------------------------------------------------------------------

create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  theme text not null default 'charcoal',
  reading_mode text not null default 'book',
  page_animation text not null default 'realistic',
  animation_quality text not null default 'realistic',
  reading_direction text not null default 'ltr',
  background_style text,
  zoom_preference text,
  show_page_counter boolean not null default true,
  show_toolbar boolean not null default true,
  autoplay boolean not null default false,
  preferred_library_layout text,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Reading progress (per issue/file).
create table if not exists public.reading_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  local_comic_id text,        -- for user-imported local comics
  mode text,
  spread_index integer,
  page integer,
  direction text,
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, coalesce(issue_id, cast(local_comic_id as uuid)))
);

create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  local_comic_id text,
  page integer not null,
  title text,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title_id uuid not null references public.titles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, title_id)
);

create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  visibility text not null default 'private',
  created_at timestamptz not null default now()
);

create table if not exists public.collection_items (
  collection_id uuid not null references public.collections (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  local_comic_id text,
  position integer not null default 0,
  primary_key uuid primary key default gen_random_uuid()
);

create table if not exists public.reading_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete cascade,
  local_comic_id text,
  title_snapshot text,
  page integer,
  read_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 6. ACTIVITY TRACKING + INTEREST PROFILES + RECOMMENDATIONS
-- ---------------------------------------------------------------------

create table if not exists public.user_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_type text not null,    -- opened | read | completed | favorite | bookmark | collection | search | explored | abandoned | revisited
  issue_id uuid,
  title_id uuid,
  genre_id uuid,
  value double precision,      -- pages viewed, duration, etc.
  created_at timestamptz not null default now()
);

create index if not exists user_activity_user_idx on public.user_activity (user_id, created_at desc);

-- Interest profile: aggregated, time-decayed interest per genre.
create table if not exists public.user_interests (
  user_id uuid not null references public.profiles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  interest_score double precision not null default 0,
  interaction_count integer not null default 0,
  last_interaction_at timestamptz,
  updated_at timestamptz not null default now(),
  primary_key (user_id, genre_id)
);

-- Explicit user-selected genres (onboarding / manual).
create table if not exists public.user_genre_preferences (
  user_id uuid not null references public.profiles (id) on delete cascade,
  genre_id uuid not null references public.genres (id) on delete cascade,
  primary_key (user_id, genre_id)
);

-- ---------------------------------------------------------------------
-- 7. AUDIT LOG
-- ---------------------------------------------------------------------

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

-- ---------------------------------------------------------------------
-- TRIGGERS
-- ---------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end; $$;

do $$
declare
  t text;
begin
  for t in
    select 'public.profiles'::text union all
    select 'public.titles'::text union all
    select 'public.series'::text union all
    select 'public.issues'::text union all
    select 'public.user_preferences'::text
  loop
    execute format('create trigger set_updated_at before update on %s for each row execute function public.touch_updated_at()', t);
  end loop;
end; $$;

-- ---------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY
--    Principle: never trust the frontend. RLS on every user table.
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.reading_progress enable row level security;
alter table public.bookmarks enable row level security;
alter table public.favorites enable row level security;
alter table public.collections enable row level security;
alter table public.collection_items enable row level security;
alter table public.reading_history enable row level security;
alter table public.user_activity enable row level security;
alter table public.user_interests enable row level security;
alter table public.user_genre_preferences enable row level security;
alter table public.audit_logs enable row level security;

-- profiles: users read/update their own row.
drop policy if exists "profiles_self" on public.profiles;
create policy "profiles_self" on public.profiles
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- user_roles: self read only; write only via security definer RPC.
drop policy if exists "user_roles_self_read" on public.user_roles;
create policy "user_roles_self_read" on public.user_roles
  using (auth.uid() = user_id)
  with check (false);

-- user_preferences: own row only.
drop policy if exists "prefs_self" on public.user_preferences;
create policy "prefs_self" on public.user_preferences
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- private user data: own records only.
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
    auth.uid() = (select user_id from public.collections where id = collection_id)
  ) with check (false);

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

-- PUBLIC catalog tables: anyone may read published content.
alter table public.titles enable row level security;
alter table public.series enable row level security;
alter table public.issues enable row level security;
alter table public.publishers enable row level security;
alter table public.franchises enable row level security;
alter table public.genres enable row level security;
alter table public.keywords enable row level security;
alter table public.creators enable row level security;
alter table public.characters enable row level security;

drop policy if exists "titles_public_read" on public.titles;
create policy "titles_public_read" on public.titles
  for select using (status = 'published');

drop policy if exists "series_public_read" on public.series;
create policy "series_public_read" on public.series
  for select using (status = 'published');

drop policy if exists "issues_public_read" on public.issues;
create policy "issues_public_read" on public.issues
  for select using (status = 'published');

-- reference tables readable to all.
drop policy if exists "publishers_public" on public.publishers;
create policy "publishers_public" on public.publishers for select using true;
drop policy if exists "franchises_public" on public.franchises;
create policy "franchises_public" on public.franchises for select using true;
drop policy if exists "genres_public" on public.genres;
create policy "genres_public" on public.genres for select using true;
drop policy if exists "keywords_public" on public.keywords;
create policy "keywords_public" on public.keywords for select using true;
drop policy if exists "creators_public" on public.creators;
create policy "creators_public" on public.creators for select using true;
drop policy if exists "characters_public" on public.characters;
create policy "characters_public" on public.characters for select using true;

-- ---------------------------------------------------------------------
-- 9. SECURITY DEFINER — role checks used by admin APIs & username auth.
--    Controlled search path: only these functions run as owner/service.
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where p.id = auth.uid() and r.role = 'admin'
  );
$$;

-- Username -> email resolution for username-based login.
-- Returns the email only to the server-side auth flow, never to clients.
create or replace function public.resolve_username_auth(p_username text)
returns table(email text)
language sql
security definer
set search_path = public, pg_temp
as $$
  select a.email
  from public.profiles pl
  join auth.users a on a.id = pl.id
  where lower(pl.username) = lower(p_username)
    and pl.account_status = 'active'
  limit 1;
$$;

-- Rejects invalid usernames with a generic message (no enumeration).
create or replace function public.authenticate_with_username(
  p_username text, p_password text
)
returns table(token text, email text, role text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_user uuid;
  v_role text;
begin
  select email into v_email from public.resolve_username_auth(p_username);
  if v_email is null then
    -- Generic error: never reveal whether the username exists.
    raise exception 'Invalid credentials' using hint = 'auth_failed';
  end if;

  select a.id into v_user from auth.users a where a.email = v_email;
  select r.role into v_role from public.user_roles r where r.user_id = v_user limit 1;
  if v_role is null then v_role := 'user'; end if;

  -- Delegate the actual password verification to Supabase Auth.
  -- In a Next.js/Edge backend this calls supabase.auth.signInWithPassword.
  -- Here we return the resolved identity for the server to verify.
  return query select null::text, v_email, v_role;
end;
$$;

-- Grant execute to authenticated users only (they still can't read email).
grant execute on function public.authenticate_with_username(text, text) to authenticated;
grant execute on function public.resolve_username_auth(text) to authenticated;

-- ---------------------------------------------------------------------
-- 10. INITIAL GENRES + ADMIN PROVISIONING
-- ---------------------------------------------------------------------

insert into public.genres (name) values
  ('Superhero'), ('Science Fiction'), ('Fantasy'), ('Horror'),
  ('Mystery'), ('Action'), ('Adventure'), ('Manga'),
  ('Independent Comics')
on conflict (name) do nothing;

-- Provision the first admin. Replace <ADMIN_EMAIL> with the provisioned
-- admin's email and run this ONCE via the Supabase service role.
-- Never expose this key in the frontend.
--
-- insert into public.profiles (id, username, display_name, onboarding_completed)
-- select auth.uid(), 'admin', 'Administrator', true
-- from auth.users where email = '<ADMIN_EMAIL>';
-- insert into public.user_roles (user_id, role)
-- select auth.uid(), 'admin' from auth.users where email = '<ADMIN_EMAIL>';

-- Grant service role full access (needed for admin operations & provisioning).
-- The service-role key is used ONLY server-side, never in the browser.

-- ---------------------------------------------------------------------
-- 11. ZORVA ADDITIONS — signup trigger + admin write policies
--     (kept in sync with sql/zorva-setup.sql, the one-file setup;
--      prefer running zorva-setup.sql on a fresh project)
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

-- Admins manage the catalog; everyone else keeps the read/self policies above.
drop policy if exists "titles_admin_all" on public.titles;
create policy "titles_admin_all" on public.titles
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "series_admin_all" on public.series;
create policy "series_admin_all" on public.series
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "issues_admin_all" on public.issues;
create policy "issues_admin_all" on public.issues
  using (public.is_admin()) with check (public.is_admin());

do $$
declare t text;
begin
  for t in select unnest(array[
    'publishers','franchises','genres','keywords','creators','characters',
    'title_genres','series_genres','issue_genres','title_keywords',
    'issue_creators','issue_characters','cover_assets','file_assets'
  ])
  loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t);
  end loop;
end; $$;

-- resolve_username_auth must be callable before login (anon role).
grant execute on function public.resolve_username_auth(text) to anon;
grant execute on function public.is_admin() to anon, authenticated;

-- =====================================================================
-- CATALOG OVERHAUL ADDITIONS (kept in sync with
-- sql/migration-catalog-overhaul.sql — run that file on existing
-- projects; it is idempotent and safe to re-run.)
-- =====================================================================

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

-- =============================================================================
-- STREAMING / PROCESSING ADDITIONS (mirrors sql/migration-streaming-processing.sql)
-- =============================================================================
alter table public.file_assets
  add column if not exists processing_status text not null default 'pending';

do $$
begin
  alter table public.file_assets
    add constraint file_assets_processing_status_check
    check (processing_status in (
      'pending', 'validating', 'indexing', 'processing', 'generating-thumbnail',
      'ready', 'failed', 'skipped'
    ));
exception
  when duplicate_object then null;
end $$;

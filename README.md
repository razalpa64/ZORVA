# Folio — Digital Comic Reader

A premium digital comic reading platform whose identity is a realistic
physical-book reading experience. This repository now includes the full
platform: the reader engine, a Supabase-backed auth + personalization
system, a hidden secure admin area, and an advanced comic catalog
(franchise → title hub → series/run → issue → file asset).

## Stack

- React 18 + TypeScript + Vite 6
- Tailwind CSS v4 (design system: warm ivory + deep charcoal + muted ochre)
- `@supabase/supabase-js` for auth + Postgres (with a local IndexedDB
  fallback so the app runs without a backend configured)
- `react-router-dom` for routing
- pdf.js (PDF), node-unrar-js (CBR), JSZip (CBZ) for the reading pipeline
- Google Drive for comic file storage (backend-proxied, never raw share links)

## Getting started

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build
```

The app runs immediately in **local mode** (no Supabase configured):
register/login works against an IndexedDB store, the seed catalog is
present, and reading a catalog issue streams the sample PDF so the whole
pipeline is testable. Set the environment variables below to switch to
production Supabase.

## Environment variables

All are optional for local mode. Create a `.env` file (or set them in your
hosting environment) to enable the production backend.

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Production | Your Supabase project URL. Enables real auth + Postgres. |
| `VITE_SUPABASE_ANON_KEY` | Production | Supabase anon/public key (safe for the browser). |
| `VITE_DRIVE_PROXY` | Production | URL of the backend `/api/drive/file` proxy that streams Drive files with secure auth. |

**Never** put the Supabase **service-role key** in the frontend. It is used
only by a server-side backend (Edge Functions / a Node server) for admin
provisioning and privileged writes.

## Applying the database schema

The full schema, RLS policies, and security-definer functions live in
[`sql/schema.sql`](sql/schema.sql). Apply it via the Supabase SQL editor or
`supabase db push`. It creates:

- `profiles`, `user_roles` (roles: `user`, `admin`)
- Catalog: `publishers`, `franchises`, `genres`, `titles` (story hub),
  `series` (publication runs — **separate from titles**), `issues`,
  `cover_assets`, `file_assets`
- Relationships: `creators`, `characters`, `keywords`, `story_arcs`,
  `crossover_events`, `reading_orders`, `related_titles`
- User data: `user_preferences`, `reading_progress`, `bookmarks`,
  `favorites`, `collections`, `reading_history`
- Personalization: `user_activity`, `user_interests`,
  `user_genre_preferences`
- `audit_logs`

Row Level Security is enabled on every table. Private user data is
scoped to `auth.uid()`; public catalog tables expose only `status =
'published'` rows; admin checks use security-definer functions.

## Initial administrator provisioning

The admin interface is **not advertised** anywhere in the public UI. There
is no admin login button. An administrator uses the exact same login page
as everyone else; the backend determines the role.

Provision the first admin **once**, server-side, using the Supabase
service role (never in the browser):

```sql
-- Run via the Supabase service role after creating the auth account.
insert into public.profiles (id, username, display_name, onboarding_completed)
select auth.uid(), '<ADMIN_USERNAME>', 'Administrator', true
from auth.users where email = '<ADMIN_EMAIL>';

insert into public.user_roles (user_id, role)
select auth.uid(), 'admin' from auth.users where email = '<ADMIN_EMAIL>';
```

Replace `<ADMIN_EMAIL>` / `<ADMIN_USERNAME>` with the provisioned admin's
real values. Do not commit real credentials. The admin then logs in at the
normal `/login` page with their username + password and is redirected to
`/admin` based on the server-verified role.

## Authorization model

- **One login page** for all users. No admin button, no admin registration,
  no mention of admin privileges.
- **Username-based login**: the backend resolves username → email via the
  security-definer `resolve_username_auth` RPC, then verifies the password
  with Supabase Auth. Generic errors prevent account enumeration. The
  email is never exposed to the client.
- **Server-verified roles**: `verifyAdmin` / `is_admin()` check the role in
  the database. The frontend never decides authorization — `localStorage`
  and cookies are session conveniences, never the source of truth.
- **Route protection**: `/admin/*` and `/dashboard` are guarded, and the
  admin panel re-verifies the role on mount. Direct `/admin` access by an
  ordinary user is redirected; unauthorized API calls are rejected by RLS.
- **No last-admin self-removal**: the user manager prevents an admin from
  revoking their own role when they are the final administrator.

## Personalization engine

- **Activity tracking**: meaningful events (opened, read, completed,
  favorite, bookmark, collection, search, explored, abandoned, revisited)
  are batched + debounced (4s flush). Meaningful actions weigh more
  (completion = 4× a brief open).
- **Interest profiles**: `user_interests` aggregates per-genre scores with
  time decay (45-day half-life), so interests evolve and don't lock a user
  into one genre.
- **Recommendations**: transparent weighted scoring over genre affinity,
  franchise affinity, and explicit genre prefs. Excludes completed and
  favorited titles. Onboarding seeds genre prefs before enough data exists.
- **Controls**: users can reset their interest profile, clear history, or
  disable activity-based personalization entirely.

## Cookie & preference persistence

- **Cookies**: browser-level (theme, reading mode, last library view,
  consent state). Never store passwords, service-role keys, or auth claims.
- **Supabase**: permanent per-account preferences (`user_preferences`),
  synced across devices.
- **Merge on login**: guest cookie preferences are merged into the account
  without overwriting existing account settings.
- **Cookie consent**: essential (always on), preferences, and analytics
  (opt-in). Revisit choices anytime.

## Reader

The physical-book engine (canvas-based open book with a curved spine,
realistic page-turn that shows real artwork on both sides, moving shadows,
drag/touch/keyboard) is unchanged and source-agnostic. It reads from either
a user-imported local file or a Google Drive-backed catalog issue through
the same `ComicDocument` abstraction. PDF and CBR/CBZ both load efficiently
with lazy decoding, prefetching, and natural page sorting.

## Tests

```bash
node tools/test-spread.mjs        # page-turn / spread sequencing (LTR + RTL)
node tools/test-auth-security.mjs # auth, authorization, personalization
node tools/verify-pdf.mjs         # PDF pipeline smoke test
node tools/gen-test-pdf.mjs       # regenerate the sample PDF
```

All 28 security/authorization tests and 16 spread-sequencing tests pass.

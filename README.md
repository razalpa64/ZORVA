# ZORVA — Read it like a book ✳

A comic reading room with a real physical-book page-turn engine — curved
spine, artwork on both sides of every turn, moving shadows — wrapped in an
editorial, studio-style interface: warm cream paper, hard ink borders,
massive grotesque type, sticker badges, marquee tickers and scroll-reveal
motion — with a living comic-book layer on top: halftone print textures,
speech-bubble mascots (original green-screen characters, keyed to
transparent cutouts and animated in CSS), tilted panel collages, and a
page-turn wipe on every route change.

**No fake content.** The catalog ships empty. Whatever appears in the
library is real: published by an admin into Supabase, or opened from your
own PDF / CBZ / CBR files on your device.

## Stack

- React 18 + TypeScript + **Vite 6** (this is a Vite SPA — *not* Next.js,
  so `@supabase/ssr` / Next middleware helpers do not apply; the correct
  browser integration is `@supabase/supabase-js`, already in `package.json`)
- Tailwind CSS v4 design tokens + a handcrafted editorial stylesheet
- `@supabase/supabase-js` for Auth + Postgres (Row Level Security)
- pdf.js (PDF), node-unrar-js (CBR), JSZip (CBZ) reading pipeline
- Google Drive for catalog comic files (backend-proxied, never raw links)

## Getting started

```bash
npm install
cp .env.example .env.local   # fill in your Supabase URL + publishable key
npm run dev                  # http://localhost:5173
npm run build                # type-check + production build
```

Without env vars the app runs in **local mode** (IndexedDB fallback with
the same auth/personalization surface) so the reader and flows are fully
testable offline.

## 🔐 Connecting Supabase — securely (do these steps in order)

> ### ⚠️ First: rotate the secrets you pasted into chat
> The **secret (service-role) key** and the **database password** were
> shared in plaintext. Treat both as compromised:
> 1. Supabase Dashboard → **Project Settings → API** → rotate/regenerate
>    the secret key.
> 2. **Project Settings → Database** → reset the database password.
>
> Neither value belongs in this repo, in `.env` files committed to git, or
> in frontend code. The app never needs them.

### Why the publishable key *can* live in the browser

`sb_publishable_…` is public by design: it identifies your project and the
`anon` role. Real protection comes from **Postgres Row Level Security** —
every table has RLS enabled, the public can read only `published` catalog
rows, users can touch only their own private rows, and catalog writes
require an admin role verified in the database (`is_admin()`).

### Step 1 — Apply the database setup (once)

1. Open your Supabase project → **SQL Editor** → **New query**.
2. Paste the contents of [`sql/zorva-setup.sql`](sql/zorva-setup.sql) and **Run**.
   It is idempotent — safe to re-run. It creates all tables, enables RLS +
   policies, adds the signup trigger (profile + role per new user), seeds
   the 9 genres, and deletes any demo titles from earlier builds.
   (Prefer the classic split-file route? `sql/schema.sql` is kept in sync —
   run it instead; both paths end at the same schema.)
   Then also run [`sql/migration-catalog-overhaul.sql`](sql/migration-catalog-overhaul.sql)
   (volumes, keyword joins, extra metadata, covers bucket).
   Then also run [`sql/migration-streaming-processing.sql`](sql/migration-streaming-processing.sql)
   (background processing status for linked Drive files).
3. (Optional, recommended) **Authentication → Providers → Email**: keep
   “Confirm email” **on** for production. The app handles both modes and
   tells the user to check their inbox when confirmation is pending.

### Step 2 — Configure the app

`.env.local` (gitignored — never committed):

```
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
# Optional, only once a Drive streaming backend exists:
# VITE_DRIVE_PROXY=https://your-backend.example.com/api/drive/file
```

### Step 3 — Create your first admin

Register a normal account through the app first, then in the SQL Editor
(replace the email, uncomment, run once):

```sql
insert into public.profiles (id, username, display_name, onboarding_completed)
select id, 'admin', 'Administrator', true
from auth.users where email = 'YOU@EXAMPLE.COM'
on conflict (id) do update set onboarding_completed = true;

insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'YOU@EXAMPLE.COM'
on conflict (user_id, role) do nothing;
```

Sign in at `/login` — the server-verified role sends you to `/admin`.
There is **no admin button or admin signup anywhere in the public UI**.

## Publishing comics

1. Put the comic file in Google Drive; copy its **file ID** (or share URL).
2. `/admin` → **Titles** → create a title (draft) → **Series** → add a run →
   **Issues** → create an issue and paste the Drive reference.
3. Set statuses to **published**. RLS then exposes exactly those rows.
4. (Existing projects) run `sql/migration-catalog-overhaul.sql` once in
   the Supabase SQL Editor — it adds volumes, keyword join tables,
   extra metadata columns, story-organization tables and the public
   `covers` storage bucket. Idempotent; existing records untouched.
   The catalog is hierarchical — Publisher → Main Title → Publication
   Run → Volume → Issue — with admin managers for every level,
   smart auto-generated keywords, hierarchy-aware search
   (`secret wars #3` finds the issue), a content tree, and CSV bulk
   import. See `docs/catalog-architecture.md`.
5. Streaming needs no extra backend on Vercel: the repo ships an
   `/api/drive` serverless function that proxies Drive downloads
   server-side (share files as “Anyone with the link”). Large files
   download as parallel byte-range chunks with a stall watchdog, the
   reader shows live MB/percent progress, and downloaded comics are
   cached on the device (IndexedDB) so reopening is instant. Opening is
   streamed, not download-then-read: PDFs load through PDF.js with
   HTTP Range + progressive rendering (`disableAutoFetch` on, so the
   first pages paint while the rest arrives), CBZ archives are
   indexed by fetching only the tail + central directory and then
   fetching pages one at a time, and CBR (browsers have no RAR
   streaming API) downloads via validated parallel chunks and then
   extracts pages lazily. The reader shell (book skeleton with the
   issue cover + progress) appears instantly; see
   `docs/streaming-reader.md`. Downloads go browser-direct from
   Google first so no serverless time cap can truncate a large file;
   the bundled `/api/drive` function (ETag/206-aware) is the fallback
   delivery path and probes range support before parallelizing.
   Every whole-file download is size- and format-validated before
   caching, so a cut-off transfer can never poison the device cache.
   When an admin links a Drive file it is also indexed in the
   background (page count recorded, cover generated if missing —
   status shown on the Drive tab). For large files
   (>100MB interstitials) add a Google API key as the **server-side**
   Vercel env `DRIVE_API_KEY`, or deploy your own proxy (service-account
   authorized, id validated against `file_assets`) and set
   `VITE_DRIVE_PROXY`. Failures always show an honest message — never
   placeholder content.

**Bulk folder import (Admin → Bulk Comic Import):** paste a Google
Drive *folder* link to scan it, auto-generate covers/metadata from the
files (ComicInfo.xml, PDF metadata, filename patterns, cover scoring —
no OCR, no invented data), review, and import the whole run in one
click (Draft by default). Link-shared folders scan without any API
key (keyless public folder view); optionally set the server-side
`DRIVE_API_KEY` in Vercel to upgrade listing to the official Drive
API with full pagination and checksums. Details and limits:
`docs/bulk-import.md`.

## Reading your own files

On Home or Library, **“Open a comic file”** reads a local PDF/CBZ/CBR
entirely in your browser (nothing is uploaded) and renders it in the same
book engine.

## Auth model (unchanged, hardened)

- **One login page** for everyone; role decided server-side after sign-in.
- **Username login**: `resolve_username_auth` (security-definer RPC)
  resolves username → email, Supabase Auth verifies the password, errors
  are generic (no account enumeration). The email is never shown in the UI.
  Password reset reuses the same resolution and always answers generically.
- **Sessions** are owned by Supabase Auth (persisted + auto-refreshed);
  the app re-reads role/profile from Postgres and never trusts
  `localStorage`/cookies for authorization.
- **Email-confirmation signups** correctly stay logged-out until confirmed.

## Personalization, preferences, cookies

- Batched activity tracking → time-decayed genre interests → transparent
  recommendations (no random picks, no fabricated metrics).
- Per-account preferences sync via `user_preferences`; guests use a
  `zorva:prefs` cookie merged into the account at login.
- Cookie consent: essential (always on), preferences, analytics (opt-in).

## Tests

```bash
node tools/test-spread.mjs         # page-turn / spread sequencing (LTR + RTL)
node tools/test-auth-security.mjs  # auth, authorization, personalization
node tools/verify-pdf.mjs          # PDF pipeline smoke test
npm run build                      # type-check + production build
```

## Project layout

```
index.html                  fonts, title, favicon
src/lib/supabase.ts         browser client (publishable key only)
src/lib/store.ts            local IndexedDB fallback + shared types
src/lib/data.ts             catalog mapping/sync, prefs, activity, interests
src/lib/auth.ts             username auth, sessions, role verification
src/components/             Shell, Marquee, Reveal, Reader & chrome
src/pages/                  Home, Library, TitleDetail, Login, Register,
                            Onboarding, Dashboard, Admin, readers
sql/zorva-setup.sql         one-file Supabase setup (run this)
sql/migration-catalog-overhaul.sql  catalog overhaul migration (run after setup)
sql/migration-streaming-processing.sql  processing-status column (run after overhaul)
sql/schema.sql              reference schema (kept in sync)
```

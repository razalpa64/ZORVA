# Catalog architecture — audit, changes, and operations

This document records the catalog/admin overhaul: what was wrong, what
changed, what you must run once in Supabase, and what is honestly still
limited. The reader, authentication, RLS model, and Google Drive
pipeline were preserved untouched.

## 1. What was wrong (audit findings)

| # | Defect | Consequence |
|---|--------|-------------|
| 1 | No Volume entity. Runs and volumes were conflated in `series.volume_number` free text. | No way to group a run's issues into volumes; run pages couldn't exist. |
| 2 | `keywords` / `title_keywords` tables existed in SQL but the app never read or wrote them. | Search only substring-matched title name/description. |
| 3 | Publishers were read-only in admin (a dropdown populated from the DB). | Couldn't create a publisher without SQL. |
| 4 | Covers could not be set anywhere: no admin field, and `saveCatalog` dropped non-UUID cover values. | Every public card was a placeholder, even when artwork existed. |
| 5 | No publication-run or volume pages. TitleDetail mixed all runs' issues behind tabs. | "Secret Wars (1984)" and "(2015)" issues blurred together. |
| 6 | No breadcrumbs; Library search knew nothing of runs, issues, years, creators, or keywords. | Navigation felt flat; `secret wars #3` was unfindable. |
| 7 | Story-arc/crossover/reading-order tables existed in `sql/schema.sql` but not in `sql/zorva-setup.sql`. | The user-runnable setup silently lacked them. |
| 8 | Admin trash icons did nothing; no duplicate protection in editors. | Destructive-looking UI with no function; duplicate slugs/issue numbers possible at the UI layer. |

## 2. The hierarchy now

```
Publisher ──< Main Title (hub) ──< Publication Run ──< Volume ──< Issue
                                    Publication Run ──< Issue        (no volume)
```

- **Main Title** (`titles`): the hub page (`/title/:slug`) — poster,
  banner, alt title, publisher, genres, keywords, characters, creators,
  featured, language, sort order, and cards for every run.
- **Publication Run** (`series`): `/run/:seriesId` — its own cover,
  years, imprint, publisher override, format (ongoing, limited,
  mini-series, one-shot, annual, graphic novel, trade paperback,
  omnibus, reprint, manga), volumes, and direct issues. Runs never
  share issues.
- **Volume** (`volumes`, new): `/volume/:volumeId` — numbered/ named
  groupings inside one run (TPBs, manga volumes). Issues may also sit
  directly under a run (`issues.volume_id IS NULL`); nothing is forced
  into a volume shape.
- **Issue** (`issues`): number (supports "Annual 1", "Prologue"),
  title, date, pages, cover, Drive file, creators, characters, story
  arcs (many-to-many links — arcs never duplicate issue records),
  keywords, status.
- **Publisher** (`publishers`): `/publisher/:publisherId` hub listing
  its titles and runs.

Story arcs/crossovers are relationships (`story_arc_issues`), edited
per-issue in the app today; crossover/reading-order *tables* ship in
the migration for parity, with admin surfaces deliberately deferred
until there is content that needs them (no fake sections).

## 3. Keywords — smart by default, deduplicated by slug

- Registry table `keywords` + join tables per level
  (`title_keywords`, `series_keywords`, `volume_keywords`,
  `issue_keywords`). No comma-strings in the database.
- `src/lib/keywords.ts` generates suggestions from each record's own
  metadata: title/run names, year phrases ("secret wars 2015"),
  "#3" forms for issues, publisher, imprint, format, genres,
  creators, characters, story arcs.
- Generation only *suggests*; on every admin save the union of manual
  + smart keywords is written (slug-deduped: "Doctor Doom" ≡
  "doctor doom"). The Keyword manager shows live usage counts and can
  rename/delete across all records at once.
- Public search (`src/lib/search.ts`) ranks hierarchically: exact
  main title > run (incl. year-qualified queries) > issue
  (`secret wars #3` lands on the issue). Keywords, alt titles,
  creators, characters, genres and publisher names all match.
  Library results are grouped Titles / Publication runs / Issues.

## 4. Database changes (`sql/migration-catalog-overhaul.sql`)

Idempotent; run once in Supabase SQL Editor after `zorva-setup.sql`.
Adds: `volumes` table + `issues.volume_id` (FK `ON DELETE SET NULL`,
partial unique index on `(series_id, lower(volume_number))`),
keyword/people join tables, `titles.banner_asset_id/alt_title/
language/sort_order`, `series.imprint`, `publishers.slug/description`
(+slug backfill), story-organization tables, RLS policies mirroring
the existing pattern (public read of published chains; admins via
`is_admin()`), grants, `volumes` updated_at trigger, and a public
`covers` Storage bucket (public read; admin-only write).

**Existing data is never remapped or guessed at.** Issues keep
`volume_id = null` until an admin assigns them; ambiguous records stay
as-is and surface in the Content Tree for review.

The app probes for migration columns/tables before writing them, so
deploys keep saving even before the migration is run — the new fields
simply stay empty until then. The Overview tab reminds you.

## 5. Admin panel (rebuilt)

Grouped sidebar — Dashboard (Overview, Content tree), Catalog
(Publishers, Main Titles, Runs, Volumes, Issues, Genres, Keywords),
Assets & tools (Google Drive, Bulk CSV import), System (Users,
Analytics). Every section is functional; nothing decorative.

- **Titles/Runs/Volumes/Issues editors**: covers (upload → downscaled
  to the `covers` bucket, or paste a URL; inline data-URL fallback),
  banner on titles, imprint/publisher overrides, validated years,
  duplicate guards (slug, run+volume issue number, volume number),
  people/arc fields, keyword editor with smart suggestions.
- **Delete semantics are safe**: titles with runs archive instead of
  deleting; deleting a run confirms counts (Drive files are never
  touched); deleting a volume moves its issues up to the run;
  publishers in use can't be deleted.
- **Content tree**: the full hierarchy with status pills and
  missing-cover/no-file warnings; search filter; eye buttons jump to
  the right editor with the record open.
- **Bulk CSV import**: header-mapped columns, full preview with
  per-row errors (duplicates, bad dates/Drive refs), imports only
  valid rows and reports the rest. Bulk publish/unpublish/archive in
  the Issues tab via checkboxes.
- **Google Drive**: browser-direct validated downloads with the
  `/api/drive` proxy as fallback (see README); the create-&-link flow gained
  Publisher and Volume fields plus automatic keywords.
- Saves write an `audit_logs` row (best-effort) with record counts.

## 6. Public experience

- Breadcrumbs on title/run/volume/publisher pages
  (Library › Publisher › Title › Run › Volume).
- Title hub: banner hero, keyword chips (→ prefilled library search),
  characters/creators, run cards with real issue counts, related
  titles (shared genre/franchise — computed, never hardcoded).
- Run page: volumes + direct issues, publisher/imprint/years/format,
  title-level creators/characters.
- Volume page and publisher hub with the same issue cards and reader
  hand-off (`/read/:issueId` unchanged; progress still keyed by issue).
- Library: genre + publisher filters, `?q=` deep-linking, grouped
  hierarchy search. Home gained a "Browse by publisher" rail.
- No fake ratings/counts anywhere: every number shown is computed
  from catalog rows or real user activity.

## 7. Testing

- `tsc --noEmit`, production build.
- Existing suites: spread 16/16, curl 67/67, drive 26/26, auth 28/28.
- New `tools/test-keywords.mjs` (36 checks): slugify/dedupe, smart
  generation for all levels, legacy-catalog normalization (defaults,
  dangling volume refs dropped, records preserved), hierarchy helpers,
  search ranking incl. `secret wars #3`, keyword/creator/publisher
  matches, and published-only filtering.

## 8. Remaining limitations (honest list)

- **Run the migration** (above) to activate volumes/keyword joins/
  cover uploads in Supabase; the UI degrades gracefully until then.
- Cover uploads target the `covers` bucket; without it they fall back
  to inline data URLs (fine for local mode, heavy for production —
  run the migration). No crop UI beyond downscale; aspect ratios are
  handled by CSS `object-fit`.
- CSV import expects the documented headers (aliases supported);
  column-mapping UI and ZIP bulk-cover import are not included.
- Crossover events / reading orders have tables + RLS but no admin
  surface yet (added deliberately only when content needs them —
  story arcs are editable per issue now).
- Search ranking is client-side over the loaded catalog (right-sized
  for this catalog scale); move to Postgres FTS/`pg_trgm` if the
  catalog grows into thousands of titles.
- Keyword rename/delete cascade through the app model on next save;
  there is no standalone registry-only persistence (unused keywords
  are pruned on save by design).

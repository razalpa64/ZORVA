# Bulk Comic Import — Drive folder → catalog

Admin → **Assets & tools → Bulk Comic Import**. Upload comics to one
Google Drive folder, paste the folder link, scan, generate metadata,
review, import. No new tables: issues are ordinary catalog records in
the existing Publisher → Title → Run → Volume → Issue hierarchy.

## Requirements — read this first

**No Drive API key is required for link-shared folders.** When
`DRIVE_API_KEY` is not set, the server lists the folder through
Google's public `embeddedfolderview` page — the same keyless listing
used by other Drive folder tools — which works for folders shared as
“Anyone with the link”. The folder must have that sharing level; a
private folder still cannot be scanned this way.

Setting the optional server-side `DRIVE_API_KEY` (Google API key with
the Drive API enabled, in the Vercel environment) upgrades listing to
the official Drive API: full pagination and complete metadata
(size, modified time, md5 checksum). Without a key the public listing
is best-effort: Google's embedded page is undocumented, returns
name/id/MIME (and sometimes a human-readable size) but no checksum or
precise modified time, so md5-based duplicate detection is simply
unavailable for that scan. Either way the browser never sees
credentials, and files keep their Drive ids for the normal streaming
reader pipeline.

## Workflow

1. **Destination** — pick existing publisher/title/run/volume or type
   new names inline (created on import, reused if the name already
   exists — never duplicated). Runs stay distinct: *Secret Wars
   (1984)* and *(2015)* are different runs of one title.
2. **Scan** — paste a folder URL (`/drive/folders/…`), optional
   recursive descent into subfolders. Metadata only; nothing is
   downloaded. With a server API key, Drive API pagination is handled
   server-side; without one, each folder is read from its public
   embedded view.
3. **Generate Metadata** — sequential, cancellable analysis of the
   selected files (progress bar + per-file status; **Retry failed**
   re-queues failures; re-running never duplicates).
4. **Review** — the table is the editor: issue number, title, date
   inline; the per-row **Review** panel has the large cover, a
   cover-page override (“use page N as cover”), cover-image upload,
   per-issue volume override, and keywords (chips editor with
   suggestions). Bulk keywords can be appended to all selected rows.
5. **Import** — Draft (default) or Publish. One catalog save. Summary
   lists imported issues (linked to the title page) and every skip
   with its reason.

## What analysis actually extracts (no OCR, no invention)

| Source | Used for |
|---|---|
| `ComicInfo.xml` inside CBZ | series, title, number, volume, date, writers/artists/etc., characters, genres, story arc — highest trust |
| PDF metadata (streamed probe) | page count, title, author (tool names like “calibre” filtered), creation date |
| Filename patterns | issue number (`#001`, trailing numbers, `Vol 1 Issue 1`, `SW_001`), specials (Annual/One-Shot/Giant-Size/Prologue/Epilogue/Variant), volumes, years — ambiguous cases (e.g. a lone year-like number) are left blank for review |
| Cover scoring | inspects opening pages; blank/credits-like pages score ~0, colorful portrait artwork scores high. A later-page pick or weak score = **Needs review**, never silent trust. Named `cover.jpg` entries in CBZ win outright. |
| Catalog generators | keywords unioned from title/run/publisher/genres/creators/characters/arcs + the above |

Disagreements (ComicInfo vs filename) become warnings; the embedded
metadata wins. Keywords are only ever suggested from those verified
fields — there is no OCR/AI content reading, so character names come
from ComicInfo.xml, not from recognizing faces on the page.

## Ordering, duplicates, idempotency

- Ordering: numeric issues ascending; Prologue → numerics → Annual →
  Special/One-Shot/Giant-Size → Epilogue; variants sort right after
  their base issue. Specials are never renumbered into the sequence.
- Duplicates: same Drive file id already linked → hard skip;
  same md5 checksum twice in one folder → flagged, unselected;
  same issue number in the target run/volume → skipped with reason.
- Re-importing the same batch is safe: linked file ids are skipped.
- Covers are generated from the file itself and stored via the
  existing covers pipeline (bucket upload, JPEG downscale). Analysis
  itself keeps the cover as a blob in the browser; it is uploaded at
  import, so abandoned scans leave nothing behind.

## Processing model & limits (honest)

- Analysis runs in the admin's browser, sequentially (one file at a
  time → bounded memory, true cancellation between files).
  PDF/CBZ analysis is cheap thanks to streaming (metadata/index +
  opening pages only). **CBR analysis downloads each file whole**
  (no browser RAR streaming exists) — for a 100-file CBR folder this
  is real bandwidth and time; the progress bar says what it's doing,
  and you can import finished files while… simply press Cancel, then
  use the rows already marked Ready.
- Folder listing is capped server-side (10,000 files / 200 folders).
  The keyless public view may itself cap how many entries Google
  renders per folder; the API-key path has no such practical limit.
- Drive API rate limits surface as a clear “wait and scan again”.
- Genres from ComicInfo are matched to existing catalog genres by
  name; unmatched genre names still land in keywords (nothing lost).
- Creator *roles* (writer vs penciller) aren't stored in the catalog
  model — names are (existing behavior everywhere else in ZORVA).

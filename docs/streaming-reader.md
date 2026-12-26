# Streaming reader — instant preview architecture

Goal: click a Drive comic → the physical book appears immediately →
first pages render while the rest streams in the background. One
reader/engine for local files, Drive files, and admin previews.

## What was wrong before

Every Drive comic was downloaded **whole** (`fetchDriveFile` → Blob)
before any page could render: PDF via `getDocument({data})` on the
full buffer, CBZ/CBR via full-archive parse. A 200 MB file meant
200 MB before page 1 — and a mid-transfer cut-off could poison the
device cache (fixed in PR #19 with validation).

## Per-format strategy (`src/lib/driveOpen.ts`)

| Format | Open path | Bytes before first page | Fallback |
|---|---|---|---|
| PDF | PDF.js URL loading: `disableRange:false`, `disableStream:false`, `disableAutoFetch:true`, `rangeChunkSize:256KB` | xref/metadata + chunks covering page 1 (typically ≪1 MB) | validated whole-blob → `getDocument({data})` |
| CBZ | Range ZIP (`src/lib/zipRange.ts`): fetch tail (≤66 KB) → EOCD (ZIP64-aware) → central directory → fetch+inflate single entries | ~66 KB tail + CD + first entries — **fixed cost, independent of archive size** | proxy-range fetcher (only when meta proves upstream honors Range) → whole-blob JSZip |
| CBR | Whole-file validated chunked download, then lazy per-page extraction (header scan + filtered extract, serialized) | full file (unavoidable — see below) | — (blob pipeline *is* the path) |
| Unknown | whole-blob + magic-byte detection | full file | — |

### Why CBR cannot truly stream (honest limitation)

RAR has no browser streaming API: `node-unrar-js` (WASM) requires the
complete archive buffer, and most comic CBRs are **solid** archives —
pages are compressed as one interdependent stream, so page 5 cannot
be addressed without everything before it regardless of transport.
Server-side extraction was rejected: Vercel functions cap execution
(60 s) and memory far below what decompressing hundreds of MB per
request needs, and it would re-download the archive per page.
What we *do* optimize: the download itself is browser-direct parallel
chunks (no 60 s function cap), the book shell + progress show during
it, extraction after it is strictly per-page and lazy, and the
validated copy is device-cached so reopening is instant.

### PDF.js settings rationale

- `disableAutoFetch: true` — the big one: without it PDF.js eagerly
  downloads the whole document after metadata. With it, pages fetch
  on demand.
- `disableRange: false` — use 206s when the source supports them
  (direct Google answers them for this endpoint; `/api/drive`
  passes 206s through, or slices server-side when upstream ignores
  Range — gated by the client's range probe so we never quadratic-
  download through the proxy).
- `disableStream: false` — when ranges *aren't* honored, a streamed
  200 still renders pages progressively as bytes arrive (notably
  linearized PDFs) instead of waiting for EOF.
- `rangeChunkSize: 256 KB` — PDF.js default is 64 KB; comic pages are
  image-heavy, so larger chunks mean far fewer requests per page.

## Delivery layer (`api/drive.js`)

Same-origin fallback when browser-direct fails (CORS/network):
validates the file id, probes upstream range support in `?meta=1`
(returns size + `rangeSupported` + `modifiedTime` when an API key is
configured), passes 206s through with correct `Content-Range` /
`Content-Length`, sets `Accept-Ranges`, `ETag`, and
`Cache-Control: private, max-age=3600` on file responses. No
credentials in the browser; an optional server-side
`DRIVE_API_KEY` switches fetches to the Drive v3 API
(`alt=media`), which also avoids confirmation interstitials.

Client side: metadata is cached in-session for 5 minutes
(`fetchDriveMeta`), so repeat opens/checks don't re-probe Google.

## Priority rendering (inside the one book engine)

The engine already loads in priority order — `BookCanvas.loadSpread`
ensures visible spread → next spread → previous spread, and
`PageCache.prefetch` warms the same set — now with hard memory bounds:

- `PageCache`: LRU-capped at 20 decoded pages; evicted canvases are
  released (dimensions zeroed). Visible/turning pages are touched
  every frame, so they are never evicted mid-turn.
- PDF + archive document caches: capped at 48 entries (oldest dropped).
- Page failures are never cached — the next request retries; the
  engine shows its decode-error state with the book intact.

Opening experience: `CatalogReader` renders a book-shaped skeleton
(issue cover when available, progress inside the book area) the
instant the issue is known, then hands over to the identical `Reader`
once the document is indexed. Preview == reader: same curl physics,
shadows, RTL, gestures, zoom, fullscreen.

## Background processing on link (Phase 8)

When an admin links a Drive file (Drive tab), the app now queues
processing automatically (no admin waiting): `validating → indexing
(page count recorded on the issue) → generating-thumbnail (page-1
cover generated from the file itself and stored in the `covers`
bucket — only if the issue has no cover yet) → ready`. Failures land
in `failed` with a Retry button in the Linked files list; the file
stays linked and readable throughout — processing never blocks
reading. State persists in `file_assets.processing_status`
(`sql/migration-streaming-processing.sql`; the app probes for the
column and works without it until you run the migration).

For PDF/CBZ this indexing is nearly free (streaming open). For CBR
it downloads the file once in the admin's browser.

## Measured (unit tests, `tools/test-stream.mjs`)

Against a real JSZip-built CBZ (264,592 B: stored + deflated entries)
served through a counting in-memory range fetcher:

- Bytes to index (tail + central directory): **69,877 B total to
  index + first page** — of which ~66 KB is the fixed EOCD search
  window. On a 200 MB comic the same steps are ≈0.05% of the file.
- Stored and deflated entry bytes round-trip exactly; corrupt
  archives (no EOCD) are rejected.
- HTTP fetcher: 206 slices exact with byte accounting; 200-ignoring
  servers are memoized (whole body transferred exactly once).

Not measurable in the sandbox (no egress/browser): live Google
range/CORS behavior, PDF.js first-page latency on a real network,
device memory. Test on Vercel with DevTools → Network: a PDF open
should show a handful of 206s (not one giant download) before page 1
paints; a CBZ open should show small tail/CD requests then one
request per page as you turn.

## Failure handling matrix

| Failure | Behavior |
|---|---|
| Direct Google blocked (CORS) | fall through to `/api/drive`, then blob pipeline chains |
| Google ignores Range | PDF streams progressively; CBZ fetcher memoizes one full body; proxy chunking disabled by probe |
| Confirmation interstitial (big files) | `confirm=t` everywhere; HTML detected and rejected, next strategy runs |
| Truncated transfer | size+magic validation rejects; never cached; next strategy runs |
| Corrupt archive/PDF | open fails → reader error screen with Try again; cache evicted + one automatic refetch |
| Encrypted ZIP entries | streaming open throws → blob fallback (JSZip path, same limitation surfaced) |
| Missing/unshared file | per-stage errors aggregated into one honest message |

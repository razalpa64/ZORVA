# ZORVA Page-Turn Engine — Research & Implementation Report

## 1. Decision summary

We investigated the five candidate engines, then **extended ZORVA's existing
Canvas2D book renderer with a true curl-fold model** instead of adopting an
external library. No new dependencies were added. The geometry lives in a
new pure module (`src/lib/curl.ts`) and is unit-tested in Node; the mesh
renderer (`drawCurlSheet`) sits next to the previous column-bend renderer in
`src/lib/book.ts`, selected by the existing quality setting:

- **Realistic** → corner-curl mesh sheet (this work)
- **Balanced** → previous column-bend turn (kept, lower cost, fallback)
- **Instant** → jump cut (unchanged; also the reduced-motion default)

## 2. Candidate research (inspected source, not screenshots)

| Engine | License | Technique | Reverse side | Drag model | Verdict |
|---|---|---|---|---|---|
| **grabfold** (javocsoft) v0.2.0 | MIT | DOM "clip-and-reflect" fold (two flat faces clipped at the crease) with shading bands; optional WebGL renderer; zero deps | Yes | Grab anywhere; crease from grab point, spine-distance conservation | Excellent technique validation — same model family we implemented. Adopting it wholesale would fight our canvas `PageCache` (it renders DOM faces) and duplicate our spread system. |
| **StPageFlip** (Nodlik) v2.0.7 | MIT | Canvas2D (or HTML) "soft page" bend: column strips + gradient shading, mature | Yes | Corner/edge drag with state machine | Strong library, but it owns the book: page registry (image URLs/HTML blocks), cover model, internal index. Syncing ZORVA's spread model, themes, prefetch and progress would mean fighting it. Its bend is the same family as our previous renderer. |
| **react-flipbook** (hdn-james) v1.1.12 | MIT | Three.js/WebGL rigid-ish flip, its own PDF loader | Yes | Programmatic + drag | Replaces the whole pipeline (own `usePdfLoader`) — incompatible with CBZ/CBR support and our `PageCache`; adds a heavy `three` dependency. No. |
| **turngl** (oguzhanT) v0.2.0 | MIT | Three.js/WebGL subdivided plane, progress-driven cylindrical bend (`z = d·sin a`, lagged edge) | Yes | Drag maps to 0..1 progress | Good math reference (its projected width `d·cos a` is the 3D version of our 2D compression factor). WebGL + PDF.js-only pipeline mismatch for production use here. |
| **turn.js** (blasten) | **Non-commercial only** ("solely for personal benefit… not for any commercial purpose") | CSS 3D transforms of page halves + gradients; no mesh deformation | Yes (as separate element) | Corner drag | **Excluded on license**, regardless of technique. Also the "rotating rectangle" class of effect this project explicitly rejects. |

All five were cloned and read locally (README, LICENSE, source). Only MIT
candidates were considered further; none fit ZORVA's architecture better
than extending the existing engine, per the brief ("do not replace the
entire reader simply because a different library looks attractive").

## 3. Chosen model: clip-and-reflect curl with out-of-plane compression

Implemented in `src/lib/curl.ts` (pure math, no DOM):

- **Crease**: perpendicular bisector of anchor-corner → drag-point. The
  sheet region on the corner side reflects across the crease (the lifted
  flap, showing the reverse face); the spine side stays flat.
- **Out-of-plane compression**: reflected points are pulled toward the
  crease by `comp = 0.12 + 0.88·|1 − 2f|` where `f` is travel fraction
  corner→landing. Flat at both ends, near edge-on mid-turn — the 2D
  projection of turngl's `cos` foreshortening, so the sheet *stands up*
  instead of folding flat across itself.
- **Spine-distance conservation**: drag points are clamped to the circles
  around both spine ends defined by the anchor corner (grabfold's insight).
  The crease can never cross the spine, however wild the drag; the landing
  point (mirror across the spine) lies exactly on both circles.
- **Texture orientation**: `textureFrac` mirrors the back face horizontally
  so artwork lands reading correctly (unit-tested invariants for all four
  side/face combinations). No mirrored-text bugs at rest states.

Rendering (`drawCurlSheet` in `src/lib/book.ts`):

- The turning sheet renders as **exactly two clipped draws** (the
  mesh version proved too slow — see §5): the flat region is one clipped
  front-texture draw; the flap is one clipped back-texture draw under a
  single affine matrix (`flapAffine` in `curl.ts` — reflection composed
  with compression is affine, so no per-triangle work is needed).
- Shading: gradient band at the crease on both faces, slight tint on the
  lifted flap, soft cast shadow (layered silhouette fills) beneath the
  sheet, paper-coloured base for margins/blank faces. The static book
  body (under-pages, spine, stacks) is cached to an offscreen canvas
  keyed by spread/size/theme and blitted per frame.
- **Book construction**: spine groove (existing), plus page-stack
  thickness lines at the outer/bottom edges that grow/shrink with pages
  remaining on each side (`FrameState.stacks`, computed from spread index).

## 4. Interaction (`BookCanvas`)

- **Grab anywhere** on a page: nearest outer corner anchors the fold and
  rides at a fixed offset from the pointer, so the sheet peels from where
  you took hold. Dragging outward does nothing (crease retreats) — like
  real paper tension.
- **Release**: travel fraction > 0.35, or flick velocity > 1.2 fraction/s
  past 0.08, completes the turn *from the current drag point* (ease-out,
  duration scaled to remaining travel). Below threshold, the sheet
  settles back to flat smoothly. Pointer-cancel settles back.
- **Buttons / keys / wheel / tap zones**: in Realistic mode these drive a
  synthetic drag point along an arc to the landing point (~1s ease-in-out);
  in Balanced they use the previous column-bend animation; Instant jumps.
- **Touch**: unified Pointer Events + `touch-action: none` (existing);
  phones now **default to single-page mode** (< 640px) instead of a forced
  spread, and **reduced-motion defaults to Instant** turns.
- **RTL fixed**: `turnPages` previously paired RTL sheets with wrong
  artwork. The mirrored pairing (including cover special cases) is now
  derived per-sheet-sequence and covered by tests.

## 5. Performance

- No GL resources to leak; sheet draws directly from the existing
  decoded page canvases. Page loading/prefetch/eviction unchanged
  (`PageCache`), so a 300-page comic still only holds a few decoded pages.
- Per-frame cost while turning: ~4 image draws (cached body blit, flat
  face, flap face, shadows) + gradients. (An earlier 1,800-triangle mesh
  version was far too slow on large screens and was replaced by the
  two-piece affine renderer — the same reason grabfold/StPageFlip avoid
  per-triangle texturing.) Drag renders are throttled to one per rAF.
- DPR handling and resize behaviour unchanged; the body cache key
  includes size/DPR/theme/spread, and never caches undecoded pages.

## 6. Testing performed (honest scope)

The sandbox has **no browser**, so Playwright/screenshot verification was
not possible here and no visual results are claimed. What *is* verified:

- `tools/test-curl.mjs` — **62 assertions**: reflection/landing correctness,
  spine invariance under wild drags, distance conservation, compression
  profile, crease clipping, texture-orientation invariants for all
  side/face combinations, NaN-freedom sweep, and RTL sheet pairing.
- `tools/test-spread.mjs` — 16/16 (spread model unchanged for LTR).
- `tools/test-auth-security.mjs` — 28/28; `tsc --noEmit`; `npm run build`.

**Manual QA checklist for a real browser** (preview link / Vercel):
forward/backward turns; grab top corner, bottom corner, mid-edge; slow
drag vs flick; release halfway; drag back out; first/last spread; touch
drag on phone (portrait + landscape + resize); RTL manga; fullscreen
hide-UI; PDF and CBZ sources; reduced-motion OS setting.

## 7. Known limitations

- The fold is two perfectly flat pieces (true for a crease fold); there
  is no rounded curl radius — curvature is conveyed by the compression +
  shading, so an extreme close-up reads flatter than real paper.
- 2D projection, not true 3D: no self-occlusion of the standing sheet
  beyond compression + shading; shadow is a blurred silhouette, not a
  computed projection.
- No pinch-zoom inside book mode (pre-existing; single/scroll modes
  unchanged). Page stack is lines, not individual sheet geometry.
- Mesh cost scales with megapixels on very large screens; Balanced mode
  is the escape hatch.

## 8. Maintenance

- Tune feel in one place: `FULL_TURN_MS` and drag thresholds in
  `BookCanvas.tsx`; mesh density + shading constants in `drawCurlSheet`
  (`src/lib/book.ts`); geometry constants in `src/lib/curl.ts`.
- `curl.ts` is renderer-agnostic (crease + signed distance + reflection):
  a future WebGL renderer can consume `signedDist`/`creaseSegment`
  directly and lift the compression step into real Z.
- If a candidate library matures into a drop-in fit (grabfold's WebGL
  path is the one to watch), the geometry tests in `tools/test-curl.mjs`
  double as the acceptance spec for swapping renderers.

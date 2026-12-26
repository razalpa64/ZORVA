/**
 * Page-curl geometry — pure math, no canvas/DOM.
 *
 * Model ("clip-and-reflect" fold, the family used by classic page-curl
 * engines): the reader grabs a point of the turning sheet and pulls it to
 * the drag point P. The crease is the perpendicular bisector of the segment
 * from the anchor corner O to P. The part of the sheet on the corner's side
 * of the crease is reflected across the crease line — that reflected region
 * is the lifted flap, showing the sheet's reverse face. To sell the
 * out-of-plane lift in a 2D projection, reflected points are compressed
 * toward the crease by a factor that falls to ~0 mid-turn (sheet standing
 * edge-on) and returns to 1 at both ends (sheet flat). Shading in the
 * renderer does the rest (dark band at the crease, cast shadow).
 *
 * This module is deliberately dependency-free so the geometry can be unit
 * tested in Node (tools/test-curl.mjs) without a browser.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Resting rectangle of the turning sheet, in canvas CSS px. */
export interface PageRect {
  x: number;
  y: number;
  w: number;
  h: number;
  spineX: number;
  side: "left" | "right";
}

export interface CurlGeom {
  /** False when the drag point is (still) essentially at the anchor corner. */
  active: boolean;
  /** Anchor corner O on the resting sheet. */
  corner: Pt;
  /** Current drag point P (already constrained). */
  drag: Pt;
  /** Landing point P' — mirror of O across the spine line. */
  target: Pt;
  /** Midpoint of O..P; lies on the crease. */
  mid: Pt;
  /** Unit vector O -> P. */
  normal: Pt;
  /** Out-of-plane compression applied to reflected points (0..1). */
  comp: number;
  /** 0 at both ends, 1 mid-turn. Drives shadow/shading strength. */
  lift: number;
  /** Travel fraction |O->P| / |O->P'| clamped 0..1. */
  frac: number;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Mirror of a point across the vertical spine line. */
export function mirrorAcrossSpine(rect: PageRect, p: Pt): Pt {
  return { x: 2 * rect.spineX - p.x, y: p.y };
}

/**
 * Constrain a drag point so the crease can never cross the spine.
 *
 * Paper bound at the spine conserves distance: the grabbed corner can
 * never be further from either end of the spine than it started. Clamping
 * to those two circles (iteratively) keeps the fold physically plausible
 * for any pointer position, however wild the drag. The landing point
 * (mirror across the spine) lies exactly on both circles, so completion
 * is never fought by the clamp.
 */
export function clampDragPoint(rect: PageRect, corner: Pt, p: Pt): Pt {
  const top: Pt = { x: rect.spineX, y: rect.y };
  const bot: Pt = { x: rect.spineX, y: rect.y + rect.h };
  const rTop = dist(corner, top);
  const rBot = dist(corner, bot);
  const out: Pt = { ...p };
  for (let pass = 0; pass < 2; pass++) {
    const dTop = dist(out, top);
    if (dTop > rTop && dTop > 0) {
      const s = rTop / dTop;
      out.x = top.x + (out.x - top.x) * s;
      out.y = top.y + (out.y - top.y) * s;
    }
    const dBot = dist(out, bot);
    if (dBot > rBot && dBot > 0) {
      const s = rBot / dBot;
      out.x = bot.x + (out.x - bot.x) * s;
      out.y = bot.y + (out.y - bot.y) * s;
    }
  }
  // Generous bounds: the mirror page span horizontally, a little slack
  // vertically so corners can be pulled up/away naturally.
  out.x = clamp(out.x, rect.spineX - rect.w - 1, rect.spineX + rect.w + 1);
  out.y = clamp(out.y, rect.y - rect.h * 0.4, rect.y + rect.h * 1.4);
  return out;
}

/** Build the curl geometry for anchor corner O pulled to raw point P. */
export function computeCurl(rect: PageRect, corner: Pt, rawP: Pt): CurlGeom {
  const drag = clampDragPoint(rect, corner, rawP);
  const target = mirrorAcrossSpine(rect, corner);
  const total = dist(corner, target);
  const travelled = dist(corner, drag);
  const frac = total > 0 ? clamp(travelled / total, 0, 1) : 0;
  const d: Pt = { x: drag.x - corner.x, y: drag.y - corner.y };
  const len = Math.hypot(d.x, d.y);
  const active = len > 0.5;
  const normal: Pt =
    len > 0 ? { x: d.x / len, y: d.y / len } : { x: -1, y: 0 };
  const mid: Pt = {
    x: (corner.x + drag.x) / 2,
    y: (corner.y + drag.y) / 2,
  };
  // Compression: flat at both ends, near-collapse (sheet standing up) at
  // the midpoint. A small floor keeps the sheet visible edge-on.
  const comp = 0.12 + 0.88 * Math.abs(1 - 2 * frac);
  const lift = Math.sin(Math.PI * frac);
  return { active, corner, drag, target, mid, normal, comp, lift, frac };
}

/**
 * Signed distance from the crease along the drag normal.
 * Negative = corner side (the lifting flap), positive = spine side (flat).
 */
export function signedDist(g: CurlGeom, v: Pt): number {
  return (v.x - g.mid.x) * g.normal.x + (v.y - g.mid.y) * g.normal.y;
}

/**
 * Map a resting sheet point to its on-screen position.
 * Spine-side points are untouched; corner-side points reflect across the
 * crease and are compressed toward it by `comp` (the out-of-plane cue).
 */
export function transformPoint(g: CurlGeom, v: Pt): Pt {
  if (!g.active) return { x: v.x, y: v.y };
  const s = signedDist(g, v);
  if (s >= 0) return { x: v.x, y: v.y };
  // Reflect across the crease line.
  const rx = v.x - 2 * s * g.normal.x;
  const ry = v.y - 2 * s * g.normal.y;
  // Compress the perpendicular distance from the crease.
  const relX = rx - g.mid.x;
  const relY = ry - g.mid.y;
  const perp = relX * g.normal.x + relY * g.normal.y;
  const parX = relX - perp * g.normal.x;
  const parY = relY - perp * g.normal.y;
  return {
    x: g.mid.x + parX + perp * g.normal.x * g.comp,
    y: g.mid.y + parY + perp * g.normal.y * g.comp,
  };
}

/** True when the point is on the lifting flap (shows the reverse face). */
export function isLifted(g: CurlGeom, v: Pt): boolean {
  return g.active && signedDist(g, v) < 0;
}

/**
 * Segment where the crease line crosses the page rectangle (for fold
 * shading / shadow anchors). Returns null when the crease misses the page.
 */
export function creaseSegment(g: CurlGeom, rect: PageRect): [Pt, Pt] | null {
  if (!g.active) return null;
  const dir: Pt = { x: -g.normal.y, y: g.normal.x }; // along the crease
  const minX = rect.x;
  const maxX = rect.x + rect.w;
  const minY = rect.y;
  const maxY = rect.y + rect.h;
  let tMin = -Infinity;
  let tMax = Infinity;
  const axis = (origin: number, d: number, lo: number, hi: number) => {
    if (Math.abs(d) < 1e-9) return origin >= lo && origin <= hi;
    let t1 = (lo - origin) / d;
    let t2 = (hi - origin) / d;
    if (t1 > t2) {
      const t = t1;
      t1 = t2;
      t2 = t;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return true;
  };
  if (!axis(g.mid.x, dir.x, minX, maxX)) return null;
  if (!axis(g.mid.y, dir.y, minY, maxY)) return null;
  if (tMax < tMin) return null;
  return [
    { x: g.mid.x + dir.x * tMin, y: g.mid.y + dir.y * tMin },
    { x: g.mid.x + dir.x * tMax, y: g.mid.y + dir.y * tMax },
  ];
}

export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * The flap transform as ONE affine map (rest -> screen).
 *
 * Reflection across the crease composed with perpendicular compression
 * toward the crease is affine: out = m + (I - (1+comp)·nn^T)·(p - m).
 * That means the whole lifted flap can be drawn with a single clipped
 * drawImage under one matrix — no per-triangle mesh required. This is
 * the key performance insight behind smooth implementations.
 */
export function flapAffine(g: CurlGeom): Affine {
  const k = 1 + g.comp;
  const nx = g.normal.x;
  const ny = g.normal.y;
  const a = 1 - k * nx * nx;
  const b = -k * ny * nx;
  const c = -k * nx * ny;
  const d = 1 - k * ny * ny;
  return {
    a,
    b,
    c,
    d,
    e: g.mid.x - (a * g.mid.x + c * g.mid.y),
    f: g.mid.y - (b * g.mid.x + d * g.mid.y),
  };
}

export function applyAffine(m: Affine, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

/** outer ∘ inner (apply inner first). Canvas convention. */
export function composeAffine(outer: Affine, inner: Affine): Affine {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

/**
 * Bulk-transform a regular grid over the page rect into flat arrays:
 * `posOut` receives (x, y) pairs row-major, `sdOut` the signed crease
 * distance per vertex. Identical math to transformPoint/signedDist, but
 * allocation-free for the renderer's hot loop.
 */
export function transformGrid(
  g: CurlGeom,
  rect: PageRect,
  cols: number,
  rows: number,
  posOut: Float32Array,
  sdOut: Float32Array
): void {
  const { mid, normal, comp, active } = g;
  const nx = normal.x;
  const ny = normal.y;
  let p = 0;
  let q = 0;
  for (let j = 0; j <= rows; j++) {
    const y = rect.y + (rect.h * j) / rows;
    for (let i = 0; i <= cols; i++) {
      const x = rect.x + (rect.w * i) / cols;
      const s = (x - mid.x) * nx + (y - mid.y) * ny;
      sdOut[q++] = s;
      if (!active || s >= 0) {
        posOut[p++] = x;
        posOut[p++] = y;
        continue;
      }
      const rx = x - 2 * s * nx;
      const ry = y - 2 * s * ny;
      const relX = rx - mid.x;
      const relY = ry - mid.y;
      const perp = relX * nx + relY * ny;
      const parX = relX - perp * nx;
      const parY = relY - perp * ny;
      posOut[p++] = mid.x + parX + perp * nx * comp;
      posOut[p++] = mid.y + parY + perp * ny * comp;
    }
  }
}

/**
 * Texture fraction (0..1 across the source image) for a sheet point.
 * `u` is measured from the spine (0) to the outer edge (1) on the resting
 * sheet. The reverse face mirrors horizontally so that, once landed, the
 * back artwork reads correctly as the far-side page.
 *
 * Verified invariant (tested): at the landing position a right-side sheet
 * shows its back texture with the spine edge at the texture's right —
 * exactly how a real left page sits against the spine.
 */
export function textureFrac(
  rect: PageRect,
  v: Pt,
  face: "front" | "back"
): number {
  const u =
    rect.side === "right"
      ? (v.x - rect.spineX) / rect.w
      : (rect.spineX - v.x) / rect.w;
  const fromSpine = clamp(u, 0, 1);
  if (face === "front") {
    // Front artwork reads from the spine on both sides.
    return rect.side === "right" ? fromSpine : 1 - fromSpine;
  }
  // Back face: mirrored so it lands reading correctly.
  return rect.side === "right" ? 1 - fromSpine : fromSpine;
}

import { BLANK } from "./book";

export interface Spread {
  L: number; // left visual slot page index (BLANK = inside cover)
  R: number; // right visual slot page index
  cover: boolean;
}

/**
 * Resolve the page indices shown in spread `k`.
 *
 * `k === 0` is always the cover presented alone on the right (a real book:
 * you open it and the front cover is the right-hand page). Subsequent spreads
 * are pairs. In RTL the pairing is swapped so the lower page number sits on
 * the right — i.e. you read right-to-left across the spread, exactly like a
 * physical manga volume. The cover stays on the right in both directions.
 */
export function getSpread(
  k: number,
  pageCount: number,
  dir: "ltr" | "rtl"
): Spread {
  if (k <= 0) return { L: BLANK, R: 0, cover: true };
  let L = 2 * k - 1;
  let R = 2 * k;
  if (dir === "rtl") {
    const t = L;
    L = R;
    R = t;
  }
  const last = pageCount - 1;
  if (L > last) L = BLANK;
  if (R > last) R = BLANK;
  return { L, R, cover: false };
}

export function totalSpreads(pageCount: number): number {
  if (pageCount <= 0) return 0;
  return Math.floor(pageCount / 2) + 1;
}

/** Clamp a spread index into the valid range. */
export function clampSpread(k: number, pageCount: number): number {
  return Math.max(0, Math.min(totalSpreads(pageCount) - 1, k));
}

/**
 * Given the current spread, work out everything the renderer needs to animate
 * a forward (right page lifts) or backward (left page lifts) turn. Using the
 * *destination* spread keeps the landing pages identical to what the static
 * renderer will draw next — no visual pop between animation and rest.
 */
export function turnPages(
  k: number,
  pageCount: number,
  dir: "ltr" | "rtl",
  forward: boolean
) {
  const cur = getSpread(k, pageCount, dir);
  const destK = forward ? k + 1 : k - 1;
  const dest = getSpread(destK, pageCount, dir);
  // RTL books are bound on the opposite side: a forward turn lifts the LEFT
  // sheet (mirroring LTR backward). Branch on the mirrored direction so the
  // turning sheet always carries front = page being left, back = page being
  // revealed on the far side. (Previously RTL used the LTR branch, which
  // paired sheets with the wrong artwork.)
  // Cover special cases: the cover always sits alone on the right, so
  // leaving/returning to it flips that sheet in both reading directions.
  if (forward && k === 0) {
    return {
      side: "right" as const,
      front: cur.R,
      back: dest.L,
      underLeft: cur.L,
      underRight: dest.R,
      destK,
    };
  }
  if (!forward && destK === 0) {
    // Back to the cover: in both directions the sheet that lands on the
    // right showing the cover is lifted from the left (LTR: page 1 sheet;
    // RTL: the sheet whose back is page 2).
    return {
      side: "left" as const,
      front: cur.L,
      back: dest.R,
      underRight: cur.R,
      underLeft: dest.L,
      destK,
    };
  }
  const liftRight = dir === "rtl" ? !forward : forward;
  if (liftRight) {
    return {
      side: "right" as const,
      front: cur.R,
      back: dest.L,
      underLeft: cur.L,
      underRight: dest.R,
      destK,
    };
  }
  return {
    side: "left" as const,
    front: cur.L,
    back: dest.R,
    underRight: cur.R,
    underLeft: dest.L,
    destK,
  };
}

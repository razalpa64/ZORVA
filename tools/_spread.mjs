// src/lib/book.ts
var BLANK = -1;

// src/lib/spread.ts
function getSpread(k, pageCount, dir) {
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
function totalSpreads(pageCount) {
  if (pageCount <= 0) return 0;
  return Math.floor(pageCount / 2) + 1;
}
function clampSpread(k, pageCount) {
  return Math.max(0, Math.min(totalSpreads(pageCount) - 1, k));
}
function turnPages(k, pageCount, dir, forward) {
  const cur = getSpread(k, pageCount, dir);
  const destK = forward ? k + 1 : k - 1;
  const dest = getSpread(destK, pageCount, dir);
  if (forward) {
    return {
      side: "right",
      front: cur.R,
      back: dest.L,
      underLeft: cur.L,
      underRight: dest.R,
      destK
    };
  }
  return {
    side: "left",
    front: cur.L,
    back: dest.R,
    underRight: cur.R,
    underLeft: dest.L,
    destK
  };
}
export {
  clampSpread,
  getSpread,
  totalSpreads,
  turnPages
};

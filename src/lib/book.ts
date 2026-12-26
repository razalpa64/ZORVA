import { DecodedPage } from "./comicSource";
import { CurlGeom, PageRect, Pt, transformGrid } from "./curl";

/** Sentinel for "inside front/back cover" — a paper page, not artwork. */
export const BLANK = -1;

export interface Layout {
  dpr: number;
  cssW: number;
  cssH: number;
  /** CSS px width/height of a single page. */
  pageW: number;
  pageH: number;
  /** CSS px top-left of the book. */
  bookX: number;
  bookY: number;
}

export type PageProvider = (index: number) => DecodedPage | null;

export interface TurnState {
  side: "right" | "left";
  /** 0 = flat on origin side, 1 = flat on destination side. */
  p: number;
  front: number;
  back: number;
  underLeft: number;
  underRight: number;
}

export type Quality = "realistic" | "balanced";

export interface CurlSheetState {
  geom: CurlGeom;
  front: number;
  back: number;
  side: "left" | "right";
  rect: PageRect;
  underLeft: number;
  underRight: number;
}

export interface FrameState {
  layout: Layout;
  leftIndex: number;
  rightIndex: number;
  turn?: TurnState;
  /** Realistic curl sheet (takes precedence over `turn` when present). */
  curlSheet?: CurlSheetState;
  /** Page counts stacked on each side, for visible book thickness. */
  stacks?: { left: number; right: number };
  /** Soft paper tone for blank / loading pages. */
  paper: string;
  quality?: Quality;
}

// NOTE: turn progress `p` arriving here is already eased by the caller
// (BookCanvas). The renderer maps it straight to an angle — easing twice
// made the sheet whip through the middle of the turn.

/* ----------------------------------------------------------------------- */
/* Static page + book body                                                 */
/* ----------------------------------------------------------------------- */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawPaper(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tone: string,
  shade: string
) {
  const g = ctx.createLinearGradient(x, y, x + w, y);
  g.addColorStop(0, tone);
  g.addColorStop(0.5, tone);
  g.addColorStop(1, shade);
  ctx.fillStyle = g;
  roundRectPath(ctx, x, y, w, h, 2);
  ctx.fill();
}

/** Draw a page's artwork into an arbitrary rectangle, contained and centered. */
export function drawPageArt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  page: DecodedPage,
  _paper: string
) {
  roundRectPath(ctx, x, y, w, h, 2);
  ctx.save();
  ctx.clip();
  const ar = page.width / page.height;
  const rectAr = w / h;
  let dw = w;
  let dh = h;
  if (ar > rectAr) dh = w / ar;
  else dw = h * ar;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(page.canvas, dx, dy, dw, dh);
  ctx.restore();
}

/** Draw a page texture (or a blank inside-cover) into a rectangle. */
function drawPage(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  page: DecodedPage | null,
  paper: string
) {
  if (page) {
    roundRectPath(ctx, x, y, w, h, 2);
    ctx.save();
    ctx.clip();
    // contain the artwork inside the page rect, preserving aspect ratio
    const ar = page.width / page.height;
    const rectAr = w / h;
    let dw = w;
    let dh = h;
    if (ar > rectAr) {
      dh = w / ar;
    } else {
      dw = h * ar;
    }
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.drawImage(page.canvas, dx, dy, dw, dh);
    ctx.restore();
  } else {
    drawPaper(ctx, x, y, w, h, paper, shadeTone(paper));
  }
}

function shadeTone(tone: string): string {
  // darken a hex tone slightly for the gradient end
  return tone;
}

/* ----------------------------------------------------------------------- */
/* Spine + ambient shadows                                                  */
/* ----------------------------------------------------------------------- */

function drawBookBody(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  const { layout, paper } = s;
  const { bookX, bookY, pageW, pageH } = layout;
  const spineX = bookX + pageW;

  // Contact shadow beneath the whole book.
  ctx.save();
  const sh = ctx.createRadialGradient(
    bookX + pageW,
    bookY + pageH + 26,
    10,
    bookX + pageW,
    bookY + pageH + 26,
    pageW * 1.4
  );
  sh.addColorStop(0, "rgba(0,0,0,0.55)");
  sh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = sh;
  ctx.fillRect(bookX - pageW * 0.4, bookY - 20, pageW * 2.6, pageH + 80);
  ctx.restore();

  // Page-stack thickness: ruled lines at the outer and bottom edges,
  // growing with the number of pages on each side (capped for sanity).
  if (s.stacks) {
    const drawStackLines = (
      count: number,
      outerX: number,
      dirOut: number,
      pageX: number
    ) => {
      const lines = Math.min(14, Math.round(count / 3));
      if (lines < 2) return;
      const spread = Math.min(18, 2 + count * 0.06);
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.20)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i <= lines; i++) {
        const off = (i / lines) * spread;
        const x = outerX + dirOut * off;
        ctx.moveTo(x, bookY + 3);
        ctx.lineTo(x, bookY + pageH - 3);
        const y = bookY + pageH + i * 1.1;
        ctx.moveTo(pageX, y);
        ctx.lineTo(pageX + pageW, y);
      }
      ctx.stroke();
      ctx.restore();
    };
    drawStackLines(s.stacks.left, bookX, -1, bookX);
    drawStackLines(s.stacks.right, spineX + pageW, 1, spineX);
  }

  // Left + right pages.
  drawPage(ctx, bookX, bookY, pageW, pageH, provider(s.leftIndex), paper);
  drawPage(ctx, spineX, bookY, pageW, pageH, provider(s.rightIndex), paper);

  // Soft outer edge shadows (pages lie on a surface).
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  // left outer edge
  let g = ctx.createLinearGradient(bookX, 0, bookX + 14, 0);
  g.addColorStop(0, "rgba(0,0,0,0.22)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(bookX, bookY, 14, pageH);
  // right outer edge
  g = ctx.createLinearGradient(spineX + pageW, 0, spineX + pageW - 14, 0);
  g.addColorStop(0, "rgba(0,0,0,0.22)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(spineX + pageW - 14, bookY, 14, pageH);
  ctx.restore();

  // Top + bottom subtle shading for paper depth.
  ctx.save();
  let vg = ctx.createLinearGradient(0, bookY, 0, bookY + 16);
  vg.addColorStop(0, "rgba(0,0,0,0.16)");
  vg.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = vg;
  ctx.fillRect(bookX, bookY, pageW * 2, 16);
  vg = ctx.createLinearGradient(0, bookY + pageH, 0, bookY + pageH - 16);
  vg.addColorStop(0, "rgba(0,0,0,0.16)");
  vg.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = vg;
  ctx.fillRect(bookX, bookY + pageH - 16, pageW * 2, 16);
  ctx.restore();

  drawSpine(ctx, spineX, bookY, pageH, pageW);
}

/** The central binding: a curved, lit valley that reads as a real spine. */
function drawSpine(
  ctx: CanvasRenderingContext2D,
  spineX: number,
  y: number,
  h: number,
  pageW: number
) {
  const w = Math.max(10, pageW * 0.022);
  ctx.save();
  // base groove (dark center)
  const g = ctx.createLinearGradient(spineX - w, 0, spineX + w, 0);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(0.42, "rgba(0,0,0,0.30)");
  g.addColorStop(0.5, "rgba(0,0,0,0.5)");
  g.addColorStop(0.58, "rgba(0,0,0,0.30)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(spineX - w, y, w * 2, h);

  // paper catching light just off the spine on each side
  const hl = ctx.createLinearGradient(spineX - w, 0, spineX - w * 2.4, 0);
  hl.addColorStop(0, "rgba(255,255,255,0.10)");
  hl.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = hl;
  ctx.fillRect(spineX - w * 2.4, y, w * 1.4, h);

  const hr = ctx.createLinearGradient(spineX + w, 0, spineX + w * 2.4, 0);
  hr.addColorStop(0, "rgba(255,255,255,0.10)");
  hr.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = hr;
  ctx.fillRect(spineX + w, y, w * 1.4, h);
  ctx.restore();
}

/* ----------------------------------------------------------------------- */
/* The turning page — the signature animation                               */
/* ----------------------------------------------------------------------- */

function drawTurn(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  const turn = s.turn!;
  const { layout, paper } = s;
  const { bookX, bookY, pageW, pageH } = layout;
  const spineX = bookX + pageW;
  const p = Math.max(0, Math.min(1, turn.p)); // already eased by caller
  const quality = s.quality ?? "realistic";

  const N = quality === "realistic" ? 120 : 72;
  const curl = quality === "realistic" ? 0.16 : 0.1;

  const frontPage = provider(turn.front);
  const backPage = provider(turn.back);

  // Per-column angle. The bend is anchored at both ends (spine hinge and
  // outer edge follow the rigid angle exactly — a grabbed corner still
  // tracks the cursor), while the middle of the sheet trails behind,
  // which is what makes it read as flexing paper instead of cardboard.
  const bend = curl * Math.sin(p * Math.PI);
  const xs = new Array<number>(N);
  const pus = new Array<number>(N);
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1); // 0 at spine .. 1 at outer edge
    const pu = Math.max(0, Math.min(1, p - Math.sin(Math.PI * u) * bend));
    pus[i] = pu;
    xs[i] = spineX - u * pageW * Math.cos(pu * Math.PI);
  }
  let flapMin = spineX;
  let flapMax = spineX;
  for (const x of xs) {
    if (x < flapMin) flapMin = x;
    if (x > flapMax) flapMax = x;
  }
  const lift = Math.sin(p * Math.PI); // 0 flat .. 1 mid-turn
  const farX =
    Math.abs(flapMin - spineX) > Math.abs(flapMax - spineX) ? flapMin : flapMax;

  // ---- Cast shadow on the under-page (drawn beneath the flap) ----
  ctx.save();
  if (Math.abs(farX - spineX) > 2) {
    const cg = ctx.createLinearGradient(spineX, 0, farX, 0);
    cg.addColorStop(0, `rgba(0,0,0,${0.26 * lift})`);
    cg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cg;
    ctx.fillRect(flapMin, bookY + pageH * 0.03, flapMax - flapMin, pageH * 0.94);
  }
  ctx.restore();

  // ---- The sheet, column by column ----
  const bowAmt = quality === "realistic" ? 0.02 : 0.012;
  const shrink = quality === "realistic" ? 0.02 : 0.012;
  const isRight = turn.side === "right";
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1);
    const pu = pus[i];
    const showBack = pu > 0.5;
    const page = showBack ? backPage : frontPage;

    // Column width from actual neighbour spacing (handles the bend,
    // where columns bunch up or stretch) — no gaps, no hard steps.
    const leftX = xs[Math.max(0, i - 1)];
    const rightX = xs[Math.min(N - 1, i + 1)];
    const dw = Math.max(
      0.6,
      Math.abs(rightX - leftX) / (i === 0 || i === N - 1 ? 1 : 2)
    );
    const dx = xs[i] - dw / 2;

    const liftU = Math.sin(pu * Math.PI);
    const bow = Math.sin(Math.PI * u) * liftU * pageH * bowAmt;
    const dh = pageH * (1 - Math.sin(Math.PI * u) * liftU * shrink);
    const dy = bookY + (pageH - dh) / 2 + bow;

    if (page) {
      const srcW = page.width;
      // +1 overlap hides sampling seams between slices
      const slice = Math.min(srcW, Math.ceil(srcW / N) + 1);
      let frac: number;
      if (isRight) frac = showBack ? 1 - u : u;
      else frac = showBack ? u : 1 - u;
      const sx = Math.max(0, Math.min(srcW - 1, frac * srcW));
      ctx.drawImage(page.canvas, sx, 0, slice, page.height, dx, dy, dw, dh);
    } else {
      drawPaper(ctx, dx, dy, dw, dh, paper, shadeTone(paper));
    }
  }

  // ---- Soft fold shading riding the sheet (dark at spine, sheen out) ----
  ctx.save();
  if (Math.abs(flapMax - flapMin) > 2) {
    const fg = ctx.createLinearGradient(spineX, 0, farX, 0);
    const foldA = 0.16 * (0.35 + 0.65 * lift);
    fg.addColorStop(0, `rgba(0,0,0,${foldA})`);
    fg.addColorStop(0.45, "rgba(0,0,0,0.03)");
    fg.addColorStop(1, `rgba(255,255,255,${0.05 * lift})`);
    ctx.fillStyle = fg;
    ctx.fillRect(flapMin, bookY, flapMax - flapMin, pageH);
  }
  ctx.restore();
}

/* ----------------------------------------------------------------------- */
/* The curling sheet — mesh-warped artwork over the true fold geometry     */
/* ----------------------------------------------------------------------- */

function fitRectInRect(srcW: number, srcH: number, rect: PageRect) {
  const ar = srcW / srcH;
  const rar = rect.w / rect.h;
  let iw = rect.w;
  let ih = rect.h;
  if (ar > rar) ih = rect.w / ar;
  else iw = rect.h * ar;
  return {
    x: rect.x + (rect.w - iw) / 2,
    y: rect.y + (rect.h - ih) / 2,
    w: iw,
    h: ih,
  };
}

interface GridCache {
  key: string;
  cols: number;
  rows: number;
  pos: Float32Array;
  sd: Float32Array;
}
let gridCache: GridCache | null = null;

function getGrid(cols: number, rows: number): GridCache {
  const key = `${cols}x${rows}`;
  if (!gridCache || gridCache.key !== key) {
    gridCache = {
      key,
      cols,
      rows,
      pos: new Float32Array((cols + 1) * (rows + 1) * 2),
      sd: new Float32Array((cols + 1) * (rows + 1)),
    };
  }
  return gridCache;
}

/** Page rect clipped to the spine side of the crease (the flat region). */
function clipHalfPlaneRect(rect: PageRect, g: CurlGeom): Pt[] {
  const corners: Pt[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
    { x: rect.x, y: rect.y + rect.h },
  ];
  const sOf = (pt: Pt) =>
    (pt.x - g.mid.x) * g.normal.x + (pt.y - g.mid.y) * g.normal.y;
  const out: Pt[] = [];
  for (let i = 0; i < corners.length; i++) {
    const cur = corners[i];
    const prev = corners[(i + corners.length - 1) % corners.length];
    const sc = sOf(cur);
    const sprev = sOf(prev);
    const curIn = sc >= 0;
    const prevIn = sprev >= 0;
    if (curIn !== prevIn) {
      const t = sprev / (sprev - sc);
      out.push({
        x: prev.x + (cur.x - prev.x) * t,
        y: prev.y + (cur.y - prev.y) * t,
      });
    }
    if (curIn) out.push(cur);
  }
  return out;
}

function traceOutline(
  ctx: CanvasRenderingContext2D,
  pos: Float32Array,
  cols: number,
  rows: number
) {
  const W = cols + 1;
  ctx.beginPath();
  let first = true;
  const line = (i: number, j: number) => {
    const idx = (j * W + i) * 2;
    if (first) {
      ctx.moveTo(pos[idx], pos[idx + 1]);
      first = false;
    } else {
      ctx.lineTo(pos[idx], pos[idx + 1]);
    }
  };
  for (let i = 0; i <= cols; i++) line(i, 0);
  for (let j = 1; j <= rows; j++) line(cols, j);
  for (let i = cols - 1; i >= 0; i--) line(i, rows);
  for (let j = rows - 1; j >= 1; j--) line(j, 0);
  ctx.closePath();
}

function drawCurlSheet(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  const sheet = s.curlSheet!;
  const geom = sheet.geom;
  const rect = sheet.rect;
  const quality = s.quality ?? "realistic";
  const COLS = quality === "realistic" ? 24 : 16;
  const ROWS = quality === "realistic" ? 32 : 22;
  const W = COLS + 1;
  const frontPage = provider(sheet.front);
  const backPage = provider(sheet.back);
  const grid = getGrid(COLS, ROWS);
  transformGrid(geom, rect, COLS, ROWS, grid.pos, grid.sd);
  const pos = grid.pos;
  const sd = grid.sd;
  const lift = geom.lift;

  // Cast shadow: layered soft silhouettes. (shadowBlur is orders of
  // magnitude slower — three cheap fills give a comparable soft edge.)
  for (let k = 0; k < 3; k++) {
    ctx.save();
    ctx.translate(0, lift * (rect.h * 0.03 + k * 4));
    traceOutline(ctx, pos, COLS, ROWS);
    ctx.fillStyle = `rgba(0,0,0,${0.055 * lift})`;
    ctx.fill();
    ctx.restore();
  }

  // Paper base (letterbox margins + blank faces such as inside covers).
  ctx.save();
  traceOutline(ctx, pos, COLS, ROWS);
  ctx.fillStyle = s.paper;
  ctx.fill();
  ctx.restore();

  // Flat region: a single clipped draw of the front face, plus the dark
  // band that rolls over the crease. This is the hot-path saver — the
  // previous version mesh-warped every triangle of the sheet.
  const flatPoly = clipHalfPlaneRect(rect, geom);
  if (flatPoly.length >= 3) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(flatPoly[0].x, flatPoly[0].y);
    for (let i = 1; i < flatPoly.length; i++)
      ctx.lineTo(flatPoly[i].x, flatPoly[i].y);
    ctx.closePath();
    ctx.clip();
    if (frontPage) {
      const fit = fitRectInRect(frontPage.width, frontPage.height, rect);
      ctx.drawImage(frontPage.canvas, fit.x, fit.y, fit.w, fit.h);
    }
    if (geom.active && lift > 0.01) {
      const bw = rect.w * 0.38;
      const gr = ctx.createLinearGradient(
        geom.mid.x,
        geom.mid.y,
        geom.mid.x + geom.normal.x * bw,
        geom.mid.y + geom.normal.y * bw
      );
      gr.addColorStop(0, `rgba(0,0,0,${0.3 * lift})`);
      gr.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gr;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
    ctx.restore();
  }

  // Lifted flap: mesh triangles only where the sheet has folded over,
  // each sampling just its own sub-rectangle of the back-face texture.
  if (backPage) {
    const fit = fitRectInRect(backPage.width, backPage.height, rect);
    const isRight = rect.side === "right";
    const dpr = s.layout.dpr;
    const srcX = (restX: number) => {
      const u = isRight
        ? (restX - rect.spineX) / rect.w
        : (rect.spineX - restX) / rect.w;
      const uu = Math.max(0, Math.min(1, u));
      const frac = isRight ? 1 - uu : uu; // back face, cf. curl.textureFrac
      const px = rect.x + frac * rect.w;
      return Math.max(
        0,
        Math.min(backPage.width, ((px - fit.x) / fit.w) * backPage.width)
      );
    };
    const srcY = (restY: number) =>
      Math.max(
        0,
        Math.min(backPage.height, ((restY - fit.y) / fit.h) * backPage.height)
      );
    const drawFlapTri = (
      x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
      rx0: number, ry0: number, rx1: number, ry1: number, rx2: number, ry2: number,
      shade: number
    ) => {
      const sx0 = srcX(rx0), sy0 = srcY(ry0);
      const sx1 = srcX(rx1), sy1 = srcY(ry1);
      const sx2 = srcX(rx2), sy2 = srcY(ry2);
      const ux = sx1 - sx0, uy = sy1 - sy0;
      const vx = sx2 - sx0, vy = sy2 - sy0;
      const det = ux * vy - uy * vx;
      if (Math.abs(det) < 1e-6) return;
      const Ux = x1 - x0, Uy = y1 - y0;
      const Vx = x2 - x0, Vy = y2 - y0;
      const a = (Ux * vy - Vx * uy) / det;
      const b = (Uy * vy - Vy * uy) / det;
      const c = (ux * Vx - vx * Ux) / det;
      const d = (ux * Vy - vx * Uy) / det;
      const e = x0 - (a * sx0 + c * sy0);
      const f = y0 - (b * sx0 + d * sy0);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.clip();
      ctx.transform(a, b, c, d, e, f);
      const bx = Math.min(sx0, sx1, sx2);
      const by = Math.min(sy0, sy1, sy2);
      const bw = Math.max(1, Math.max(sx0, sx1, sx2) - bx);
      const bh = Math.max(1, Math.max(sy0, sy1, sy2) - by);
      ctx.drawImage(backPage.canvas, bx, by, bw, bh, bx, by, bw, bh);
      if (shade > 0.01) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = `rgba(0,0,0,${Math.min(0.5, shade)})`;
        ctx.fill();
      }
      ctx.restore();
    };
    const bandAt = (sAvg: number) =>
      0.34 * lift * Math.exp(-Math.abs(sAvg) / (rect.w * 0.16)) + 0.08 * lift;
    for (let j = 0; j < ROWS; j++) {
      const ry0 = rect.y + (rect.h * j) / ROWS;
      const ry1 = rect.y + (rect.h * (j + 1)) / ROWS;
      for (let i = 0; i < COLS; i++) {
        const a = j * W + i;
        const b = a + 1;
        const c = a + W;
        const d = c + 1;
        const rx0 = rect.x + (rect.w * i) / COLS;
        const rx1 = rect.x + (rect.w * (i + 1)) / COLS;
        const s1 = (sd[a] + sd[b] + sd[c]) / 3;
        if (s1 < 0) {
          drawFlapTri(
            pos[a * 2], pos[a * 2 + 1], pos[b * 2], pos[b * 2 + 1], pos[c * 2], pos[c * 2 + 1],
            rx0, ry0, rx1, ry0, rx0, ry1,
            bandAt(s1)
          );
        }
        const s2 = (sd[b] + sd[d] + sd[c]) / 3;
        if (s2 < 0) {
          drawFlapTri(
            pos[b * 2], pos[b * 2 + 1], pos[d * 2], pos[d * 2 + 1], pos[c * 2], pos[c * 2 + 1],
            rx1, ry0, rx1, ry1, rx0, ry1,
            bandAt(s2)
          );
        }
      }
    }
  }

  // Sheet edge definition.
  ctx.save();
  traceOutline(ctx, pos, COLS, ROWS);
  ctx.strokeStyle = "rgba(0,0,0,0.16)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

export function drawBookFrame(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  ctx.clearRect(0, 0, s.layout.cssW * s.layout.dpr, s.layout.cssH * s.layout.dpr);
  drawBookBody(ctx, s, provider);
  if (s.curlSheet) drawCurlSheet(ctx, s, provider);
  else if (s.turn) drawTurn(ctx, s, provider);
}

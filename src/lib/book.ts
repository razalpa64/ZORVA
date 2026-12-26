import { DecodedPage } from "./comicSource";
import {
  CurlGeom,
  PageRect,
  Pt,
  signedDist,
  textureFrac,
  transformPoint,
} from "./curl";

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

function outlinePath(ctx: CanvasRenderingContext2D, pos: Pt[][], cols: number, rows: number) {
  ctx.beginPath();
  ctx.moveTo(pos[0][0].x, pos[0][0].y);
  for (let i = 1; i <= cols; i++) ctx.lineTo(pos[0][i].x, pos[0][i].y);
  for (let j = 1; j <= rows; j++) ctx.lineTo(pos[j][cols].x, pos[j][cols].y);
  for (let i = cols - 1; i >= 0; i--) ctx.lineTo(pos[rows][i].x, pos[rows][i].y);
  for (let j = rows - 1; j >= 1; j--) ctx.lineTo(pos[j][0].x, pos[j][0].y);
  ctx.closePath();
}

function drawCurlSheet(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  const sheet = s.curlSheet!;
  const { geom, rect, paper } = { geom: sheet.geom, rect: sheet.rect, paper: s.paper };
  const { layout } = s;
  const quality = s.quality ?? "realistic";
  const COLS = quality === "realistic" ? 26 : 18;
  const ROWS = quality === "realistic" ? 34 : 24;
  const frontPage = provider(sheet.front);
  const backPage = provider(sheet.back);
  const fits = {
    front: frontPage ? fitRectInRect(frontPage.width, frontPage.height, rect) : null,
    back: backPage ? fitRectInRect(backPage.width, backPage.height, rect) : null,
  };

  // Vertex grid: rest position -> curl-transformed position.
  const rest: Pt[][] = [];
  const pos: Pt[][] = [];
  const sd: number[][] = [];
  for (let j = 0; j <= ROWS; j++) {
    const y = rect.y + (rect.h * j) / ROWS;
    const restRow: Pt[] = [];
    const posRow: Pt[] = [];
    const sdRow: number[] = [];
    for (let i = 0; i <= COLS; i++) {
      const v: Pt = { x: rect.x + (rect.w * i) / COLS, y };
      restRow.push(v);
      posRow.push(transformPoint(geom, v));
      sdRow.push(signedDist(geom, v));
    }
    rest.push(restRow);
    pos.push(posRow);
    sd.push(sdRow);
  }

  const lift = geom.lift;

  // Cast shadow: the lifted sheet's silhouette thrown softly below.
  ctx.save();
  ctx.translate(0, lift * rect.h * 0.04 + 2);
  outlinePath(ctx, pos, COLS, ROWS);
  ctx.fillStyle = `rgba(0,0,0,${0.16 * lift})`;
  ctx.shadowColor = `rgba(0,0,0,${0.28 * lift})`;
  ctx.shadowBlur = 20 * lift;
  ctx.fill();
  ctx.restore();

  // Paper base (letterbox margins + blank faces such as inside covers).
  ctx.save();
  outlinePath(ctx, pos, COLS, ROWS);
  ctx.fillStyle = paper;
  ctx.fill();
  ctx.restore();

  const srcPt = (v: Pt, face: "front" | "back", page: DecodedPage) => {
    const fit = fits[face]!;
    const fx = textureFrac(rect, v, face);
    const px = rect.x + fx * rect.w;
    const sx = ((px - fit.x) / fit.w) * page.width;
    const sy = ((v.y - fit.y) / fit.h) * page.height;
    return {
      x: Math.max(0, Math.min(page.width, sx)),
      y: Math.max(0, Math.min(page.height, sy)),
    };
  };

  const drawTri = (
    dst: [Pt, Pt, Pt],
    src: [Pt, Pt, Pt],
    page: DecodedPage,
    shade: number
  ) => {
    const [s0, s1, s2] = src;
    const [d0, d1, d2] = dst;
    const ux = s1.x - s0.x, uy = s1.y - s0.y;
    const vx = s2.x - s0.x, vy = s2.y - s0.y;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-6) return;
    const Ux = d1.x - d0.x, Uy = d1.y - d0.y;
    const Vx = d2.x - d0.x, Vy = d2.y - d0.y;
    const a = (Ux * vy - Vx * uy) / det;
    const b = (Uy * vy - Vy * uy) / det;
    const c = (ux * Vx - vx * Ux) / det;
    const d = (ux * Vy - vx * Uy) / det;
    const e = d0.x - (a * s0.x + c * s0.y);
    const f = d0.y - (b * s0.x + d * s0.y);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(d0.x, d0.y);
    ctx.lineTo(d1.x, d1.y);
    ctx.lineTo(d2.x, d2.y);
    ctx.closePath();
    ctx.clip();
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(page.canvas, 0, 0);
    if (shade > 0.008) {
      ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
      ctx.fillStyle = `rgba(0,0,0,${Math.min(0.5, shade)})`;
      ctx.fill();
    }
    ctx.restore();
  };

  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const r00 = rest[j][i], r10 = rest[j][i + 1];
      const r01 = rest[j + 1][i], r11 = rest[j + 1][i + 1];
      const p00 = pos[j][i], p10 = pos[j][i + 1];
      const p01 = pos[j + 1][i], p11 = pos[j + 1][i + 1];
      const s00 = sd[j][i], s10 = sd[j][i + 1];
      const s01 = sd[j + 1][i], s11 = sd[j + 1][i + 1];
      const tris: Array<{
        dst: [Pt, Pt, Pt];
        restTri: [Pt, Pt, Pt];
        sdAvg: number;
      }> = [
        { dst: [p00, p10, p01], restTri: [r00, r10, r01], sdAvg: (s00 + s10 + s01) / 3 },
        { dst: [p10, p11, p01], restTri: [r10, r11, r01], sdAvg: (s10 + s11 + s01) / 3 },
      ];
      for (const tri of tris) {
        const face = tri.sdAvg < 0 ? "back" : "front";
        const page = face === "back" ? backPage : frontPage;
        if (!page) continue;
        const band =
          0.34 * lift * Math.exp(-Math.abs(tri.sdAvg) / (rect.w * 0.16));
        const shade = band + (face === "back" ? 0.08 * lift : 0.02 * lift);
        drawTri(
          tri.dst,
          [
            srcPt(tri.restTri[0], face, page),
            srcPt(tri.restTri[1], face, page),
            srcPt(tri.restTri[2], face, page),
          ],
          page,
          shade
        );
      }
    }
  }

  // Sheet edge definition.
  ctx.save();
  outlinePath(ctx, pos, COLS, ROWS);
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

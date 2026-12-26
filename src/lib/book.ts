import { DecodedPage } from "./comicSource";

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

export interface FrameState {
  layout: Layout;
  leftIndex: number;
  rightIndex: number;
  turn?: TurnState;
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

export function drawBookFrame(
  ctx: CanvasRenderingContext2D,
  s: FrameState,
  provider: PageProvider
) {
  ctx.clearRect(0, 0, s.layout.cssW * s.layout.dpr, s.layout.cssH * s.layout.dpr);
  drawBookBody(ctx, s, provider);
  if (s.turn) drawTurn(ctx, s, provider);
}

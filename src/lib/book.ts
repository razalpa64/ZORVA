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

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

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
  const p = easeInOutCubic(Math.max(0, Math.min(1, turn.p)));
  const theta = p * Math.PI;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const isRight = turn.side === "right";
  const quality = s.quality ?? "realistic";

  const N = quality === "realistic" ? 90 : 54;

  for (let i = 0; i < N; i++) {
    const u = i / (N - 1); // 0 at spine .. 1 at outer edge
    const d = u * pageW;
    const worldX = spineX - d * cos; // universal hinge formula
    const depth = d * sin; // toward viewer

    // which face are we showing?
    const showBack = theta > Math.PI / 2;
    const srcIndex = showBack ? turn.back : turn.front;
    const page = provider(srcIndex);
    const srcW = page ? page.width : 1400;
    // each column covers 1/N of the source width so the whole page is sampled
    const slice = Math.max(1, Math.round(srcW / N));
    // sample mapping (see engine notes): front/back mirrored per side
    let sx: number;
    if (isRight) sx = showBack ? (1 - u) * srcW : u * srcW;
    else sx = showBack ? u * srcW : (1 - u) * srcW;
    sx = Math.max(0, Math.min(srcW - 1, sx));

    // foreshortened on-screen width of this column
    const dw = Math.max(0.6, (pageW / (N - 1)) * Math.abs(cos));
    // subtle paper bow: center columns lift a touch, scaled by lift
    const bowAmt = quality === "realistic" ? 0.05 : 0.025;
    const bow = Math.sin(Math.PI * u) * sin * pageH * bowAmt;
    const dh = pageH * (1 - Math.sin(Math.PI * u) * sin * (quality === "realistic" ? 0.03 : 0.015));
    const dy = bookY + (pageH - dh) / 2 + bow;

    ctx.save();
    if (page) {
      ctx.drawImage(page.canvas, sx, 0, slice, page.height, worldX - dw / 2, dy, dw, dh);
    } else {
      drawPaper(ctx, worldX - dw / 2, dy, dw, dh, paper, shadeTone(paper));
    }
    ctx.restore();
  }

  // ---- Shadows that move with the paper ----
  // Horizontal position of the flap's outer edge right now.
  const outerU = 1;
  const outerX = spineX - outerU * pageW * cos;
  const lift = sin; // 0..1 how far the page has lifted

  ctx.save();
  // Cast shadow of the lifted page onto the underlying book surface.
  const shadowAlpha = 0.32 * lift;
  const cg = ctx.createLinearGradient(
    Math.min(outerX, spineX),
    0,
    Math.max(outerX, spineX),
    0
  );
  if (isRight) {
    cg.addColorStop(0, `rgba(0,0,0,${shadowAlpha})`);
    cg.addColorStop(1, "rgba(0,0,0,0)");
  } else {
    cg.addColorStop(0, "rgba(0,0,0,0)");
    cg.addColorStop(1, `rgba(0,0,0,${shadowAlpha})`);
  }
  ctx.fillStyle = cg;
  const sy = bookY + pageH * 0.04;
  const shh = pageH * 0.92;
  if (isRight) ctx.fillRect(outerX, sy, spineX - outerX, shh);
  else ctx.fillRect(spineX, sy, outerX - spineX, shh);
  ctx.restore();

  // Fold shadow riding along the moving paper (darker near the spine).
  ctx.save();
  const fg = ctx.createLinearGradient(spineX, 0, outerX, 0);
  const edge = Math.abs(outerX - spineX);
  const foldA = 0.4 * (0.4 + 0.6 * lift);
  if (isRight) {
    fg.addColorStop(0, `rgba(0,0,0,${foldA})`);
    fg.addColorStop(Math.min(1, 26 / edge), "rgba(0,0,0,0.04)");
    fg.addColorStop(1, `rgba(255,255,255,${0.06 * lift})`);
  } else {
    fg.addColorStop(0, `rgba(255,255,255,${0.06 * lift})`);
    fg.addColorStop(Math.max(0, 1 - 26 / edge), "rgba(0,0,0,0.04)");
    fg.addColorStop(1, `rgba(0,0,0,${foldA})`);
  }
  ctx.fillStyle = fg;
  ctx.fillRect(Math.min(spineX, outerX), bookY, edge, pageH);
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

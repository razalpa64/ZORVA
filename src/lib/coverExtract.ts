/**
 * Cover-page selection for comic files.
 *
 * The first page is *usually* the cover — but scans often open with
 * blank pages, publisher/credits pages, or ads. This module inspects
 * the first few pages of a document and scores each as a cover
 * candidate from measurable signals only:
 *
 *   - coverage:  fraction of the page that is NOT near-white
 *                (blank/credits pages score ~0)
 *   - variance:  luminance standard deviation (real artwork varies;
 *                solid/black/blank pages don't)
 *   - color:     fraction of saturated pixels (full-color covers
 *                score high; B&W pages get a neutral pass)
 *   - aspect:    comic covers are portrait (w/h ≈ 0.6–0.75);
 *                wide/double-page spreads score lower
 *
 * Page 0 at high score → confident. Picking a later page, or a weak
 * best score, returns confidence "review" so the administrator
 * verifies — the system never invents artwork and never silently
 * trusts a guess. The same picker serves bulk import and the
 * single-file Drive processing flow.
 */

import { ComicDocument, DecodedPage, fitWithin } from "./comicSource";

export interface SampledPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type PixelSampler = (
  page: DecodedPage
) => SampledPixels | Promise<SampledPixels>;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Score sampled page pixels as a cover candidate, 0 (blank) … 1 (artwork). */
export function scoreCoverPixels(p: SampledPixels): number {
  const { data, width, height } = p;
  const n = width * height;
  if (!n || data.length < n * 4) return 0;
  let white = 0;
  let saturated = 0;
  let lumSum = 0;
  let lumSq = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += lum;
    lumSq += lum * lum;
    if (r > 242 && g > 242 && b > 242) white++;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx > 90 && mx - mn > 40) saturated++;
  }
  const mean = lumSum / n;
  const std = Math.sqrt(Math.max(0, lumSq / n - mean * mean));
  const coverage = 1 - white / n;
  const varianceScore = clamp01(std / 64);
  const colorScore = clamp01((saturated / n) * 2.2);
  return clamp01(coverage * (0.4 + 0.6 * varianceScore) * (0.6 + 0.4 * colorScore));
}

/** Portrait comic covers score full; spreads/ads in landscape score less. */
export function coverAspectScore(width: number, height: number): number {
  if (!width || !height) return 0.2;
  const ar = width / height;
  if (ar >= 0.45 && ar <= 0.95) return 1;
  if (ar >= 0.35 && ar <= 1.2) return 0.6;
  return 0.2;
}

function sampleCanvas(canvas: HTMLCanvasElement): SampledPixels {
  const w = 48;
  const h = Math.max(16, Math.min(96, Math.round((48 * canvas.height) / Math.max(1, canvas.width))));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data, width: w, height: h };
}

export interface CoverPick {
  pageIndex: number;
  page: DecodedPage;
  /** Combined cover score of the chosen page (0…1). */
  score: number;
  confidence: "high" | "review";
  /** Per-page combined scores for every inspected page. */
  scores: number[];
}

/**
 * Inspect the opening pages of a document and pick the most
 * cover-like one. Page 0 winning clearly → "high" confidence; any
 * other outcome (later page won, weak scores, decode failures) →
 * "review" so a human confirms before publishing.
 */
export async function pickCoverFromDoc(
  doc: ComicDocument,
  opts: { maxInspect?: number; sampler?: PixelSampler } = {}
): Promise<CoverPick> {
  const maxInspect = Math.max(1, opts.maxInspect ?? 6);
  const count = Math.min(doc.pageCount, maxInspect);
  if (count < 1) throw new Error("Document has no pages to pick a cover from.");
  const sampler = opts.sampler ?? ((page) => sampleCanvas(page.canvas));

  const scores: number[] = [];
  let bestIndex = -1;
  let bestScore = -1;
  let bestPage: DecodedPage | null = null;

  for (let i = 0; i < count; i++) {
    let page: DecodedPage;
    try {
      page = await doc.getPage(i);
    } catch {
      scores.push(-1);
      continue;
    }
    let score = 0;
    try {
      const pixels = await sampler(page);
      score = scoreCoverPixels(pixels) * (0.55 + 0.45 * coverAspectScore(page.width, page.height));
    } catch {
      score = 0;
    }
    scores.push(score);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
      bestPage = page;
    }
  }

  if (!bestPage || bestIndex < 0) {
    throw new Error("Couldn't decode any opening page to use as a cover.");
  }
  const confidence: CoverPick["confidence"] =
    bestIndex === 0 && bestScore >= 0.5 ? "high" : "review";
  return { pageIndex: bestIndex, page: bestPage, score: bestScore, confidence, scores };
}

/** Downscale a page canvas to an optimized JPEG blob for storage. */
export async function canvasToCoverBlob(
  canvas: HTMLCanvasElement,
  maxDim = 900
): Promise<Blob | null> {
  const { w, h } = fitWithin(canvas.width, canvas.height, maxDim);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h);
  return new Promise((resolve) => out.toBlob(resolve, "image/jpeg", 0.82));
}

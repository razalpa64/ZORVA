/**
 * ComicDocument — the single abstraction the reader consumes.
 *
 * A comic is a sequence of pages. Each page can be decoded (lazily) into an
 * offscreen canvas at a resolution suitable for the current display. The book
 * engine samples from those canvases; it never cares whether the source is a
 * PDF, a CBR, or a folder of images.
 */

export interface DecodedPage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export interface ComicDocument {
  readonly pageCount: number;
  /** Decode + cache the page canvas. Safe to call repeatedly. */
  getPage(index: number): Promise<DecodedPage>;
  /** Release heavy resources. */
  dispose(): void;
}

/** Cap a dimension so huge scans don't exhaust GPU memory. */
export function fitWithin(
  w: number,
  h: number,
  max: number
): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
}

/** Draw any source image/canvas into a fresh canvas at the given size. */
export async function rasterizeToCanvas(
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dw: number,
  dh: number
): Promise<HTMLCanvasElement> {
  const c = document.createElement("canvas");
  c.width = dw;
  c.height = dh;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, sw, sh, 0, 0, dw, dh);
  return c;
}

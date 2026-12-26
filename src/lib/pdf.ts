import * as pdfjsLib from "pdfjs-dist";
// Vite resolves this to a served URL for the worker.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ComicDocument,
  DecodedPage,
  fitWithin,
  rasterizeToCanvas,
} from "./comicSource";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PAGE_DIM = 1600;

/**
 * Load a PDF into a ComicDocument.
 * Pages are decoded on demand and cached so we never render the whole file at
 * once — opening a 400-page PDF must feel instant.
 */
export async function openPdf(blob: Blob): Promise<ComicDocument> {
  const buf = await blob.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const cache = new Map<number, Promise<DecodedPage>>();

  const getPage = (index: number): Promise<DecodedPage> => {
    const cached = cache.get(index);
    if (cached) return cached;
    const task = (async () => {
      const page = await pdf.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const { w, h } = fitWithin(base.width, base.height, MAX_PAGE_DIM);
      const scale = w / base.width;
      const viewport = page.getViewport({ scale });
      const tmp = document.createElement("canvas");
      tmp.width = viewport.width;
      tmp.height = viewport.height;
      const ctx = tmp.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, tmp.width, tmp.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const canvas = await rasterizeToCanvas(
        tmp,
        tmp.width,
        tmp.height,
        tmp.width,
        tmp.height
      );
      return { canvas, width: tmp.width, height: tmp.height };
    })();
    const guarded = task.catch((err) => {
      cache.delete(index);
      throw err;
    });
    cache.set(index, guarded);
    return guarded;
  };

  return {
    pageCount: pdf.numPages,
    getPage,
    dispose() {
      cache.clear();
      pdf.destroy();
    },
  };
}

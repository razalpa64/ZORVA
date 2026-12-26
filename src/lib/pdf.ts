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

type PdfDocumentProxy = Awaited<
  ReturnType<typeof pdfjsLib.getDocument>["promise"]
>;

/** Bound per-document page caches so long sessions can't grow without limit. */
const MAX_CACHED_PAGES = 48;
/** Range chunk size for URL streaming: fewer, larger requests suit comics. */
const RANGE_CHUNK_SIZE = 256 * 1024;

function docFromPdf(pdf: PdfDocumentProxy): ComicDocument {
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
    if (cache.size > MAX_CACHED_PAGES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined && oldest !== index) cache.delete(oldest);
    }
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

/**
 * Load a PDF from an in-memory blob (whole file already downloaded —
 * used for local files and as the universal fallback).
 */
export async function openPdf(blob: Blob): Promise<ComicDocument> {
  const buf = await blob.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  return docFromPdf(pdf);
}

/**
 * Stream a PDF from a URL with PDF.js progressive loading:
 *   - HTTP Range requests fetch only the pieces each page needs
 *     (xref/metadata first, then page content on demand).
 *   - disableAutoFetch prevents an eager whole-document download.
 *   - disableStream stays OFF so that, when the server ignores
 *     Range, bytes arriving over one stream still render pages
 *     progressively instead of waiting for EOF.
 * `onProgress` reports stream bytes (loaded/total) when known.
 */
export async function openPdfUrl(
  url: string,
  onProgress?: (loaded: number, total?: number) => void
): Promise<ComicDocument> {
  const task = pdfjsLib.getDocument({
    url,
    disableRange: false,
    disableStream: false,
    disableAutoFetch: true,
    rangeChunkSize: RANGE_CHUNK_SIZE,
  });
  if (onProgress) {
    task.onProgress = (p: { loaded: number; total: number }) =>
      onProgress(p.loaded, p.total || undefined);
  }
  const pdf = await task.promise;
  return docFromPdf(pdf);
}

export interface PdfProbe {
  pageCount: number;
  title: string | null;
  author: string | null;
  creationDate: string | null;
}

/**
 * Cheap streaming probe: document metadata + page count without
 * rendering anything (used by the bulk importer's analysis pass).
 */
export async function probePdfUrl(url: string): Promise<PdfProbe> {
  const task = pdfjsLib.getDocument({
    url,
    disableRange: false,
    disableStream: false,
    disableAutoFetch: true,
    rangeChunkSize: RANGE_CHUNK_SIZE,
  });
  const pdf = await task.promise;
  try {
    const meta = await pdf.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    const str = (v: unknown) =>
      typeof v === "string" && v.trim() ? v.trim() : null;
    return {
      pageCount: pdf.numPages,
      title: str(info.Title),
      author: str(info.Author),
      creationDate: str(info.CreationDate),
    };
  } finally {
    pdf.destroy();
  }
}

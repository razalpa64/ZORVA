/**
 * Streaming open for Drive comics — the fast path into the reader.
 *
 * Instead of downloading the whole file first, each format opens with
 * the cheapest sufficient transfer, then falls back gracefully:
 *
 *   PDF  → PDF.js URL loading (HTTP Range + progressive stream,
 *          disableAutoFetch): metadata + first pages arrive first;
 *          the rest streams in the background as the reader turns.
 *          Falls back to the validated whole-blob pipeline.
 *   CBZ  → range-based ZIP index (tail + central directory), then
 *          per-page entry fetches. The archive is never downloaded
 *          whole when the server honors Range. Falls back to the
 *          blob pipeline (JSZip) otherwise.
 *   CBR  → RAR has no practical browser streaming API (the WASM
 *          extractor needs the full archive; solid blocks cannot be
 *          addressed individually anyway), so the file downloads via
 *          the validated chunked pipeline, then pages extract lazily
 *          one at a time. The book shell + progress show during the
 *          download; reading itself is page-lazy afterwards.
 *   Unknown format → blob pipeline + magic-byte detection.
 *
 * The returned ComicDocument feeds the exact same book engine, page
 * cache, and prefetch logic as local files — there is one reader.
 */

import { ComicDocument } from "./comicSource";
import {
  DriveMeta,
  directDriveUrl,
  fetchDriveFile,
  fetchDriveMeta,
  normalizeDriveRef,
} from "./drive";
import { makeHttpRangeFetcher } from "./rangeFetch";
import { openPdfUrl } from "./pdf";
import { openCbzRange } from "./archive";
import { detectComicKind, openComic } from "./loader";

export type DriveOpenProgress = (loaded: number, total?: number) => void;

export interface DriveOpenOptions {
  onProgress?: DriveOpenProgress;
  /** Display name for error messages when metadata has none. */
  filenameHint?: string;
}

type StreamKind = "pdf" | "cbz" | "cbr";

function kindFromMeta(meta: DriveMeta | null): StreamKind | null {
  const name = (meta?.name || "").toLowerCase();
  const mime = (meta?.mimeType || "").toLowerCase();
  if (name.endsWith(".pdf") || mime.includes("pdf")) return "pdf";
  if (
    name.endsWith(".cbz") ||
    mime.includes("zip") ||
    mime.includes("x-cbz") ||
    mime.includes("comicbook")
  ) {
    return "cbz";
  }
  if (
    name.endsWith(".cbr") ||
    name.endsWith(".rar") ||
    mime.includes("rar") ||
    mime.includes("vnd.comicbook")
  ) {
    return "cbr";
  }
  return null;
}

/**
 * Open a Drive comic for reading. Resolves as soon as the document is
 * indexed (page count known) and the first pages can render — NOT
 * when the whole file has downloaded (except CBR, see header).
 */
export async function openDriveComic(
  ref: string,
  opts: DriveOpenOptions = {}
): Promise<ComicDocument> {
  const id = normalizeDriveRef(ref)?.id || ref;
  const meta = await fetchDriveMeta(id).catch(() => null);
  const kind = kindFromMeta(meta);
  const onProgress = opts.onProgress;

  if (kind === "pdf") {
    try {
      return await openPdfUrl(directDriveUrl(id), onProgress);
    } catch {
      // CORS/network/PDF.js range hiccup — fall through to the blob
      // pipeline below, which chains direct → proxy with validation.
    }
  }

  if (kind === "cbz") {
    try {
      const fetcher = makeHttpRangeFetcher(directDriveUrl(id), meta?.size, onProgress);
      return await openCbzRange(fetcher);
    } catch {
      // Direct ranges unavailable (CORS or server ignores Range):
      // try the same-origin proxy fetcher — but only when the meta
      // probe proved the upstream honors Range, otherwise every
      // entry fetch would make the function re-download the whole
      // archive server-side to slice it.
    }
    if (meta?.rangeSupported === true) {
      try {
        const fetcher = makeHttpRangeFetcher(
          `/api/drive?id=${encodeURIComponent(id)}`,
          meta?.size,
          onProgress
        );
        return await openCbzRange(fetcher);
      } catch {
        /* fall through to blob pipeline */
      }
    }
  }

  // Whole-blob fallback: validated chunked download (direct-first),
  // then the standard local-file openers. Covers CBR always, unknown
  // formats, and every streaming failure above.
  const blob = await fetchDriveFile(
    id,
    opts.filenameHint || meta?.name || "comic",
    onProgress
  );
  const detected = await detectComicKind(blob);
  return openComic(blob, detected);
}

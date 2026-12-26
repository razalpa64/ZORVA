import JSZip from "jszip";
import { createExtractorFromData } from "node-unrar-js";
// Vite serves the wasm binary at this URL; we hand it to the extractor so it
// never has to guess where the file lives.
import wasmUrl from "node-unrar-js/esm/js/unrar.wasm?url";
import {
  ComicDocument,
  DecodedPage,
  fitWithin,
  rasterizeToCanvas,
} from "./comicSource";
import { naturalCompare } from "./naturalSort";
import { openZipRange, type ZipRangeArchive } from "./zipRange";
import type { RangeFetcher } from "./rangeFetch";

const MAX_PAGE_DIM = 1800;

const IMAGE_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

function isImage(name: string): boolean {
  return IMAGE_RE.test(name);
}

/** Detect the real image type from magic bytes (CBZ entries often have the
 *  wrong/no extension, and some browsers refuse to sniff octet-stream). */
export function sniffImageMime(bytes: Uint8Array): string {
  const starts = (...sig: number[]) =>
    sig.every((b, i) => bytes[i] === b);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x42, 0x4d)) return "image/bmp";
  // AVIF/HEIC: ISO-BMFF "ftyp" box
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70)
    return "image/avif";
  return "application/octet-stream";
}

async function decodeViaImageElement(
  blob: Blob
): Promise<{ width: number; height: number; draw: (c: HTMLCanvasElement) => void }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image failed to decode."));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (c) => {
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decode raw bytes into a canvas at a capped resolution. */
export async function decodeToCanvas(
  bytes: Uint8Array
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const blob = new Blob([bytes as BlobPart], { type: sniffImageMime(bytes) });
  try {
    const bitmap = await createImageBitmap(blob);
    const { w, h } = fitWithin(bitmap.width, bitmap.height, MAX_PAGE_DIM);
    const canvas = await rasterizeToCanvas(bitmap, bitmap.width, bitmap.height, w, h);
    bitmap.close?.();
    return { canvas, width: w, height: h };
  } catch {
    // Fallback for browsers / odd files where createImageBitmap balks.
    const decoded = await decodeViaImageElement(blob);
    const { w, h } = fitWithin(decoded.width, decoded.height, MAX_PAGE_DIM);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    decoded.draw(canvas);
    return { canvas, width: w, height: h };
  }
}

/**
 * Lazy document: bytes for a page are fetched only when that page is
 * actually read. Opening a 500 MB archive is instant; nothing
 * decompresses until the reader asks for it (spread ± neighbours).
 */
async function makeDocument(
  pageCount: number,
  getBytes: (index: number) => Promise<Uint8Array>
): Promise<ComicDocument> {
  const cache = new Map<number, Promise<DecodedPage>>();
  const getPage = (index: number): Promise<DecodedPage> => {
    const cached = cache.get(index);
    if (cached) return cached;
    const task = (async () => {
      const bytes = await getBytes(index);
      const d = await decodeToCanvas(bytes);
      return {
        canvas: d.canvas,
        width: d.width,
        height: d.height,
      };
    })().catch((err) => {
      cache.delete(index); // allow a later retry instead of caching failure
      throw err;
    });
    cache.set(index, task);
    // Bound the decoded-page cache: drop the oldest entry so a long
    // reading session cannot grow canvas memory without limit. The
    // PageCache above us keeps the visible/turning pages MRU-safe.
    if (cache.size > 48) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined && oldest !== index) cache.delete(oldest);
    }
    return task;
  };
  return {
    pageCount,
    getPage,
    dispose() {
      cache.clear();
    },
  };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function openCbz(blob: Blob): Promise<ComicDocument> {
  // JSZip.loadAsync reads the central directory; each entry's bytes are
  // decompressed only when its page is opened (e.async per page).
  const zip = await JSZip.loadAsync(blob);
  const entries = Object.values(zip.files)
    .filter((f) => !f.dir && isImage(f.name))
    .sort((a, b) => naturalCompare(a.name, b.name));
  if (!entries.length) throw new Error("No images found in archive.");
  return makeDocument(entries.length, (i) => entries[i].async("uint8array"));
}

/**
 * Streaming CBZ over HTTP ranges: fetches the archive tail + central
 * directory to index entries, then fetches/decompresses only the
 * pages actually read. First page costs ~100 KB of transfer instead
 * of the whole archive (when the server honors Range).
 */
/** Build a lazy ComicDocument over an already-indexed range archive. */
export async function docFromZipArchive(archive: ZipRangeArchive): Promise<ComicDocument> {
  const order = archive.entries
    .map((e, i) => i)
    .filter((i) => !archive.entries[i].isDirectory && isImage(archive.entries[i].name))
    .sort(
      (a, b) =>
        naturalCompare(archive.entries[a].name, archive.entries[b].name) || a - b
    );
  if (!order.length) throw new Error("No images found in archive.");
  return makeDocument(order.length, (i) => archive.getEntryBytes(order[i]));
}

export async function openCbzRange(fetcher: RangeFetcher): Promise<ComicDocument> {
  return docFromZipArchive(await openZipRange(fetcher));
}

export async function openCbr(blob: Blob): Promise<ComicDocument> {
  const buf = await blob.arrayBuffer();
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  const extractor = await createExtractorFromData({ data: buf, wasmBinary });

  // Header scan ONLY (lazy generator): no decompression happens here,
  // so even a huge RAR "opens" instantly. Image entries are collected
  // with an occurrence index (duplicate names keep archive order).
  const targets: { name: string; occ: number }[] = [];
  {
    const { fileHeaders } = extractor.getFileList();
    const counts = new Map<string, number>();
    let n = 0;
    for (const fh of fileHeaders) {
      if (!fh.flags.directory && isImage(fh.name)) {
        const occ = counts.get(fh.name) ?? 0;
        counts.set(fh.name, occ + 1);
        targets.push({ name: fh.name, occ });
      }
      // Yield periodically so a many-page archive can't freeze the tab
      // during the header scan.
      if (++n % 32 === 0) await tick();
    }
    targets.sort((a, b) => naturalCompare(a.name, b.name) || a.occ - b.occ);
  }
  if (!targets.length) throw new Error("No images found in RAR archive.");

  // One WASM extractor instance: serialize extractions (concurrent
  // iterations on a single unrar instance are not safe), while image
  // decoding downstream stays parallel. Each call extracts exactly
  // one page (filtered by name + occurrence); unrar skips the rest
  // by seeking, without decompressing them.
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = <T,>(fn: () => Promise<T> | T): Promise<T> => {
    const run = () => fn();
    const p = queue.then(run, run);
    queue = p.then(
      () => undefined,
      () => undefined
    );
    return p;
  };

  // Fallback index, built lazily only if the by-name fast path ever
  // misses (duplicate entry names): one full extraction keyed by
  // name + occurrence, reused for every later page.
  let fullIndex: Map<string, Uint8Array> | null = null;

  const getBytes = (index: number) =>
    serialized(async () => {
      const target = targets[index];
      // Fast path: extract by exact name (unrar seeks past everything
      // else without decompressing it), then pick this occurrence.
      // NOTE: no counting inside a filter predicate — the library may
      // call predicates more than once per header, which silently
      // selects the wrong entry.
      const byName = extractor.extract({ files: [target.name] });
      let n = 0;
      for await (const f of byName.files) {
        if (!f.extraction) continue;
        if (n++ === target.occ) return f.extraction;
      }
      if (!fullIndex) {
        fullIndex = new Map();
        const counts = new Map<string, number>();
        const all = extractor.extract({});
        for await (const f of all.files) {
          if (!f.extraction) continue;
          const occ = counts.get(f.fileHeader.name) ?? 0;
          counts.set(f.fileHeader.name, occ + 1);
          fullIndex.set(`${f.fileHeader.name}${occ}`, f.extraction);
        }
      }
      const hit = fullIndex.get(`${target.name}${target.occ}`);
      if (hit) return hit;
      throw new Error(`Couldn't extract page ${index + 1} from the RAR archive.`);
    });

  return makeDocument(targets.length, getBytes);
}

/** Open a folder of loose image files (drag-and-drop a directory). */
export async function openImageList(files: File[]): Promise<ComicDocument> {
  const images = files
    .filter((f) => isImage(f.name))
    .sort((a, b) => naturalCompare(a.name, b.name));
  if (!images.length) throw new Error("No images found.");
  return makeDocument(images.length, async (i) =>
    new Uint8Array(await images[i].arrayBuffer())
  );
}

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
async function decodeToCanvas(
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

async function makeDocument(ordered: Uint8Array[]): Promise<ComicDocument> {
  // Pre-decode is intentionally avoided: we decode lazily so a large archive
  // opens quickly and memory stays bounded.
  const cache = new Map<number, Promise<DecodedPage>>();
  const getPage = (index: number): Promise<DecodedPage> => {
    const cached = cache.get(index);
    if (cached) return cached;
    const task = decodeToCanvas(ordered[index])
      .then((d) => ({
        canvas: d.canvas,
        width: d.width,
        height: d.height,
      }))
      .catch((err) => {
        cache.delete(index); // allow a later retry instead of caching failure
        throw err;
      });
    cache.set(index, task);
    return task;
  };
  return {
    pageCount: ordered.length,
    getPage,
    dispose() {
      cache.clear();
    },
  };
}

export async function openCbz(blob: Blob): Promise<ComicDocument> {
  const zip = await JSZip.loadAsync(blob);
  const entries = Object.values(zip.files)
    .filter((f) => !f.dir && isImage(f.name))
    .sort((a, b) => naturalCompare(a.name, b.name));
  if (!entries.length) throw new Error("No images found in archive.");
  const ordered: Uint8Array[] = [];
  for (const e of entries) {
    ordered.push(await e.async("uint8array"));
  }
  return makeDocument(ordered);
}

export async function openCbr(blob: Blob): Promise<ComicDocument> {
  const buf = await blob.arrayBuffer();
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  const extractor = await createExtractorFromData({ data: buf, wasmBinary });
  const { files } = extractor.extract();
  const collected: { name: string; data: Uint8Array }[] = [];
  // The generator MUST be fully consumed or the C++ archive handle leaks.
  for (const f of files) {
    if (
      !f.fileHeader.flags.directory &&
      isImage(f.fileHeader.name) &&
      f.extraction
    ) {
      collected.push({ name: f.fileHeader.name, data: f.extraction });
    }
  }
  collected.sort((a, b) => naturalCompare(a.name, b.name));
  if (!collected.length) throw new Error("No images found in RAR archive.");
  return makeDocument(collected.map((c) => c.data));
}

/** Open a folder of loose image files (drag-and-drop a directory). */
export async function openImageList(files: File[]): Promise<ComicDocument> {
  const images = files
    .filter((f) => isImage(f.name))
    .sort((a, b) => naturalCompare(a.name, b.name));
  if (!images.length) throw new Error("No images found.");
  const ordered: Uint8Array[] = [];
  for (const f of images) {
    ordered.push(new Uint8Array(await f.arrayBuffer()));
  }
  return makeDocument(ordered);
}

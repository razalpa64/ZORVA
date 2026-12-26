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

/** Decode raw bytes into a canvas at a capped resolution. */
async function decodeToCanvas(
  bytes: Uint8Array
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const blob = new Blob([bytes as BlobPart], {
    type: "application/octet-stream",
  });
  const bitmap = await createImageBitmap(blob);
  const { w, h } = fitWithin(bitmap.width, bitmap.height, MAX_PAGE_DIM);
  const canvas = await rasterizeToCanvas(bitmap, bitmap.width, bitmap.height, w, h);
  bitmap.close?.();
  return { canvas, width: w, height: h };
}

async function makeDocument(ordered: Uint8Array[]): Promise<ComicDocument> {
  // Pre-decode is intentionally avoided: we decode lazily so a large archive
  // opens quickly and memory stays bounded.
  const cache = new Map<number, Promise<DecodedPage>>();
  const getPage = (index: number): Promise<DecodedPage> => {
    const cached = cache.get(index);
    if (cached) return cached;
    const task = decodeToCanvas(ordered[index]).then((d) => ({
      canvas: d.canvas,
      width: d.width,
      height: d.height,
    }));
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

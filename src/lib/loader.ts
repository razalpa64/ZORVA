import { ComicDocument, DecodedPage } from "./comicSource";
import { openPdf } from "./pdf";
import { openCbr, openCbz, openImageList } from "./archive";
import { ComicKind } from "./storage";

export async function openComic(
  blob: Blob,
  kind: ComicKind,
  images?: File[]
): Promise<ComicDocument> {
  switch (kind) {
    case "pdf":
      return openPdf(blob);
    case "cbr":
      return openCbr(blob);
    case "cbz":
      return openCbz(blob);
    case "images":
      return openImageList(images || []);
  }
}

/** Sniff a comic blob's real format from magic bytes (Drive serves most
 *  files as application/octet-stream, so the MIME type can't be trusted
 *  to pick the parser). Falls back to the declared MIME type. */
export async function detectComicKind(blob: Blob): Promise<ComicKind> {
  try {
    const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    const starts = (...sig: number[]) => sig.every((b, i) => head[i] === b);
    if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf"; // %PDF
    if (starts(0x50, 0x4b, 0x03, 0x04)) return "cbz"; // PK zip
    if (starts(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07)) return "cbr"; // Rar!
  } catch {
    /* fall through to MIME heuristics */
  }
  if (blob.type.includes("pdf")) return "pdf";
  if (blob.type.includes("zip")) return "cbz";
  return "cbr";
}

/** Build a cover thumbnail (data URL) from page 0. */
export async function makeCoverThumb(
  doc: ComicDocument,
  maxW = 340
): Promise<string | null> {
  try {
    const p: DecodedPage = await doc.getPage(0);
    const scale = Math.min(1, maxW / p.width);
    const w = Math.max(1, Math.round(p.width * scale));
    const h = Math.max(1, Math.round(p.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    const ar = p.width / p.height;
    const rectAr = w / h;
    let dw = w;
    let dh = h;
    if (ar > rectAr) dh = w / ar;
    else dw = h * ar;
    ctx.drawImage(p.canvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return c.toDataURL("image/jpeg", 0.72);
  } catch {
    return null;
  }
}

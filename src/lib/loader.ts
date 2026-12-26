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

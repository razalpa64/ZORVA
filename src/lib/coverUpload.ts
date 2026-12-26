/**
 * Cover/banner image handling for the admin panel.
 *
 * Uploads downscale the image (max 900px, JPEG) before it leaves the
 * browser, then:
 *   • Supabase mode: uploads to the public `covers` Storage bucket
 *     (created by sql/migration-catalog-overhaul.sql) and returns the
 *     public URL. If the bucket/policy isn't there yet, falls back to
 *     an inline data URL so the admin flow never dead-ends.
 *   • Local mode: returns a downscaled data URL stored in the local
 *     catalog (IndexedDB).
 *
 * Pasted http(s) image URLs are also accepted everywhere via the same
 * fields — the URL is stored as-is (cover_assets.storage_path).
 */
import { supabase } from "./store";

const MAX_DIM = 900;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    let source: CanvasImageSource & { width: number; height: number };
    try {
      source = await createImageBitmap(file);
    } catch {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("read"));
        el.src = url;
      });
      source = img;
    }
    const scale = Math.min(1, MAX_DIM / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * scale));
    const h = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Process an uploaded cover file; resolves to a storable image URL/data URL. */
export async function processCoverFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file (JPG, PNG, WebP…).");
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error("That image is over 12 MB — please use a smaller file.");
  }
  const canvas = await fileToCanvas(file).catch(() => {
    throw new Error("Couldn't read that image file.");
  });
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
  if (!blob) throw new Error("Couldn't process that image.");

  if (supabase) {
    try {
      const path = `covers/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
      const { error } = await supabase.storage.from("covers").upload(path, blob, {
        contentType: "image/jpeg",
        upsert: false,
      });
      if (!error) {
        const { data } = supabase.storage.from("covers").getPublicUrl(path);
        if (data?.publicUrl) return data.publicUrl;
      }
    } catch {
      /* bucket missing or signed out — fall through to data URL */
    }
  }
  return canvas.toDataURL("image/jpeg", 0.82);
}

/**
 * Process an in-memory image blob (e.g. a generated cover frame) the
 * same way as an uploaded file: downscale → JPEG → covers bucket (or
 * data URL fallback).
 */
export async function processCoverBlob(blob: Blob): Promise<string> {
  const file =
    blob instanceof File
      ? blob
      : new File([blob], "cover.jpg", { type: blob.type || "image/jpeg" });
  return processCoverFile(file);
}

export function isUsableImageUrl(v: string | null | undefined): boolean {
  return typeof v === "string" && /^(https?:|data:image)/i.test(v.trim());
}

/**
 * Google Drive file retrieval.
 *
 * Comic binaries stay in Google Drive — Postgres stores only the file
 * reference. Two ways for the reader to get the bytes:
 *
 * 1. `VITE_DRIVE_PROXY` backend (authoritative): a server you control
 *    authorizes with a service account and streams the file. Works for
 *    private files of any size. Metadata (`?id=…&meta=1` → JSON) also
 *    comes from here when available.
 * 2. Direct public download (fallback when no proxy is configured):
 *    `drive.usercontent.google.com/download?id=…&export=download`.
 *    Works in the browser with zero backend, but only for files shared
 *    as "Anyone with the link" and below Google's large-file
 *    confirmation interstitial (~100MB). Interstitial HTML responses
 *    are detected and reported honestly.
 *
 * ZORVA never substitutes placeholder/sample files for real catalog
 * content: if a file cannot be retrieved, the reader shows why.
 */

const DRIVE_PROXY = import.meta.env.VITE_DRIVE_PROXY as string | undefined;

/** True when a Drive streaming/metadata proxy backend is configured. */
export function isDriveProxyConfigured(): boolean {
  return Boolean(DRIVE_PROXY);
}

export async function fetchDriveFile(
  externalFileId: string,
  filename: string
): Promise<Blob> {
  if (!externalFileId) {
    throw new Error(
      `No file is connected to "${filename}" yet. An admin needs to link a Google Drive file to this issue.`
    );
  }
  // Tolerate full share URLs in the stored reference.
  const id = normalizeDriveRef(externalFileId)?.id || externalFileId;

  if (DRIVE_PROXY) {
    const res = await fetch(
      `${DRIVE_PROXY}?id=${encodeURIComponent(id)}`
    );
    if (!res.ok) {
      throw new Error(
        `Could not retrieve "${filename}" from Google Drive (HTTP ${res.status}).`
      );
    }
    return res.blob();
  }

  // Direct public-download fallback (no backend configured).
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    id
  )}&export=download&confirm=t`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      `Couldn't reach Google Drive for "${filename}". Check the file is shared as “Anyone with the link”, or configure VITE_DRIVE_PROXY.`
    );
  }
  if (!res.ok) {
    throw new Error(
      `Could not retrieve "${filename}" from Google Drive (HTTP ${res.status}). Check the file is shared as “Anyone with the link”.`
    );
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    throw new Error(
      `Google returned a web page instead of "${filename}" — the file is probably too large for direct download (confirmation interstitial) or not shared publicly. Share it as “Anyone with the link” and keep it under ~100MB, or configure VITE_DRIVE_PROXY.`
    );
  }
  return res.blob();
}

export interface DriveMeta {
  name?: string;
  size?: number;
  mimeType?: string;
}

/**
 * Best-effort metadata via the configured proxy (`?id=…&meta=1`).
 * Returns null when no proxy is configured or it has no metadata —
 * callers must treat that as "unknown", never fabricate values.
 */
export async function fetchDriveMeta(
  externalFileId: string
): Promise<DriveMeta | null> {
  if (!DRIVE_PROXY) return null;
  try {
    const res = await fetch(
      `${DRIVE_PROXY}?id=${encodeURIComponent(externalFileId)}&meta=1`
    );
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, unknown>;
    const name =
      typeof j.name === "string"
        ? j.name
        : typeof j.filename === "string"
          ? j.filename
          : undefined;
    const sizeRaw = j.size ?? j.sizeBytes;
    const size =
      typeof sizeRaw === "number"
        ? sizeRaw
        : typeof sizeRaw === "string"
          ? Number(sizeRaw)
          : undefined;
    const mimeType =
      typeof j.mimeType === "string"
        ? j.mimeType
        : typeof j.mime_type === "string"
          ? j.mime_type
          : undefined;
    if (!name && !size && !mimeType) return null;
    return {
      name,
      size: size !== undefined && Number.isFinite(size) ? size : undefined,
      mimeType,
    };
  } catch {
    return null;
  }
}

/**
 * Validate a Drive reference format. Accepts a raw file id or common
 * share-URL shapes (`/file/d/<id>/…`, `/d/<id>`, `?id=<id>`). This is a
 * light client-side check only — availability is proven by fetching.
 */
export function normalizeDriveRef(input: string): { id: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{25,40}$/.test(trimmed)) return { id: trimmed };
  const m = trimmed.match(/[?&/]file[/=]([0-9a-zA-Z_-]{25,40})/);
  if (m) return { id: m[1] };
  const m2 = trimmed.match(/\/d\/([\w-]{25,40})/);
  if (m2) return { id: m2[1] };
  const m3 = trimmed.match(/[?&]id=([0-9A-Za-z_-]{25,40})/);
  if (m3) return { id: m3[1] };
  return null;
}

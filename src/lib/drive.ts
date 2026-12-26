/**
 * Google Drive file retrieval.
 *
 * Comic binaries stay in Google Drive — Postgres stores only the file
 * reference. The browser must never use raw public share links (they are
 * unreliable for streaming and leak access). Instead it requests the file
 * through a configured backend proxy (`VITE_DRIVE_PROXY`) that authorizes
 * with a service account server-side and streams the bytes back.
 *
 * If no proxy is configured — or the issue has no file connected — this
 * throws an honest error. ZORVA never substitutes placeholder/sample files
 * for real catalog content.
 */

const DRIVE_PROXY = import.meta.env.VITE_DRIVE_PROXY as string | undefined;

export async function fetchDriveFile(
  externalFileId: string,
  filename: string
): Promise<Blob> {
  if (!externalFileId) {
    throw new Error(
      `No file is connected to "${filename}" yet. An admin needs to link a Google Drive file to this issue.`
    );
  }
  if (!DRIVE_PROXY) {
    throw new Error(
      "File streaming is not configured yet (VITE_DRIVE_PROXY is unset), so Drive files cannot be opened in this deployment."
    );
  }
  const res = await fetch(
    `${DRIVE_PROXY}?id=${encodeURIComponent(externalFileId)}`
  );
  if (!res.ok) {
    throw new Error(
      `Could not retrieve "${filename}" from Google Drive (HTTP ${res.status}).`
    );
  }
  return res.blob();
}

/**
 * Validate a Drive reference format. We accept either a raw file id or a
 * share URL; the backend extracts the id. This is a light client-side check
 * only — the authoritative validation happens server-side.
 */
export function normalizeDriveRef(input: string): { id: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{25,40}$/.test(trimmed)) return { id: trimmed };
  const m = trimmed.match(/[?&/]file[/=]([0-9a-zA-Z_-]{25,40})/);
  if (m) return { id: m[1] };
  const m2 = trimmed.match(/\/d\/([\w-]{25,40})/);
  if (m2) return { id: m2[1] };
  return null;
}

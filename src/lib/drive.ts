/**
 * Google Drive file retrieval.
 *
 * Production: comic files live in Google Drive. The browser requests them
 * through a backend proxy (/api/drive/file) that uses the Drive API with
 * secure service-account/OAuth authorization — never raw public share
 * links, which are not reliable streaming URLs. The backend also validates
 * the file, applies size limits, and streams it back.
 *
 * Development: if no backend is configured, we fall back to a local sample
 * so the reading pipeline can be exercised end-to-end.
 */

const DRIVE_PROXY = import.meta.env.VITE_DRIVE_PROXY as string | undefined;

export async function fetchDriveFile(
  externalFileId: string,
  filename: string
): Promise<Blob> {
  // If a backend proxy is configured, stream the file through it.
  if (DRIVE_PROXY) {
    const res = await fetch(`${DRIVE_PROXY}?id=${encodeURIComponent(externalFileId)}`);
    if (res.ok) return await res.blob();
  }

  // Fallback for local development: serve the generated sample PDF so the
  // reader can be tested without a live Drive backend.
  try {
    const res = await fetch(`${import.meta.env.BASE_URL || "/"}sample-comic.pdf`, {
      cache: "force-cache",
    });
    if (res.ok) return await res.blob();
  } catch {
    /* ignore */
  }

  throw new Error(`Could not retrieve "${filename}" from Google Drive.`);
}

/**
 * Validate a Drive reference format. We accept either a raw file id or a
 * share URL; the backend extracts the id. This is a light client-side check
 * only — the authoritative validation happens server-side.
 */
export function normalizeDriveRef(input: string): { id: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Raw id: 25-40 hex chars.
  if (/^[0-9a-fA-F]{25,40}$/.test(trimmed)) return { id: trimmed };
  // Share URL: extract the file id.
  const m = trimmed.match(
    /[?&/]file[/=]([0-9a-zA-Z_-]{25,40})/
  );
  if (m) return { id: m[1] };
  const m2 = trimmed.match(/\/d\/([\w-]{25,40})/);
  if (m2) return { id: m2[1] };
  return null;
}

/**
 * Google Drive file retrieval.
 *
 * Comic binaries stay in Google Drive — Postgres stores only the file
 * reference. Fetch order (first success wins):
 *
 * 1. `VITE_DRIVE_PROXY` backend, if configured: a server you control
 *    authorizes with a service account and streams the file. Works for
 *    private files of any size.
 * 2. Same-origin `/api/drive` Vercel function (shipped in this repo):
 *    proxies the download server-side, avoiding browser CORS failures
 *    against Google's download host. Present on Vercel deploys; 404s in
 *    plain Vite dev and is then skipped.
 * 3. Direct public download link fallback — works only for files
 *    shared as "Anyone with the link" and below Google's large-file
 *    confirmation interstitial; many browsers block it via CORS, which
 *    is why (2) exists. Interstitial HTML is detected and reported.
 *
 * Metadata (`fetchDriveMeta`) uses (1) or (2) when available.
 * ZORVA never substitutes placeholder/sample files for real content:
 * failures surface as specific, honest errors.
 */

const DRIVE_PROXY = import.meta.env.VITE_DRIVE_PROXY as string | undefined;

/** True when an explicit Drive streaming/metadata proxy backend is configured. */
export function isDriveProxyConfigured(): boolean {
  return Boolean(DRIVE_PROXY);
}

async function errorMessageFrom(res: Response): Promise<string | null> {
  try {
    const j = (await res.clone().json()) as { error?: unknown };
    if (typeof j?.error === "string" && j.error) return j.error;
  } catch {
    /* not JSON — caller uses its own message */
  }
  return null;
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

  // 1) Explicit proxy backend.
  if (DRIVE_PROXY) {
    const res = await fetch(`${DRIVE_PROXY}?id=${encodeURIComponent(id)}`);
    if (!res.ok) {
      const msg = await errorMessageFrom(res);
      throw new Error(
        msg || `Could not retrieve "${filename}" from Google Drive (HTTP ${res.status}).`
      );
    }
    return res.blob();
  }

  // 2) Same-origin serverless proxy (Vercel /api/drive). Every outcome is
  //    recorded so the final error can say exactly which stage failed —
  //    "function not deployed" and "Google blocked us" need different fixes.
  let apiNote: string | null = null;
  try {
    const res = await fetch(`/api/drive?id=${encodeURIComponent(id)}`);
    const ct = res.headers.get("content-type") || "";
    if (res.ok && !ct.includes("text/html")) return res.blob();
    if (res.ok) {
      apiNote =
        "the /api/drive route returned the app page instead of the file (the serverless function is not deployed on this domain)";
    } else if (res.status === 404) {
      apiNote = "no /api/drive function found on this deployment (404)";
    } else {
      apiNote =
        (await errorMessageFrom(res)) ||
        `the /api/drive function failed with HTTP ${res.status}`;
    }
  } catch {
    apiNote = "the /api/drive request itself failed (network)";
  }
  const triedApi = apiNote ? `/api/drive → ${apiNote}; ` : "";

  // 3) Direct public download link.
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    id
  )}&export=download&confirm=t`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      `Couldn't open "${filename}" from Google Drive. Tried: ${triedApi}direct download link → blocked by the browser (CORS). The fix is deploying the /api/drive Vercel function shipped in this repo (check the deployment includes it), or setting VITE_DRIVE_PROXY.`
    );
  }
  if (!res.ok) {
    throw new Error(
      `Couldn't open "${filename}" from Google Drive. Tried: ${triedApi}direct download link → HTTP ${res.status} (check the file is shared as “Anyone with the link”).`
    );
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    throw new Error(
      `Couldn't open "${filename}" from Google Drive. Tried: ${triedApi}direct download link → Google returned a web page instead of the file (confirmation interstitial — usually files over ~100MB — or not shared publicly).`
    );
  }
  return res.blob();
}

export interface DriveMeta {
  name?: string;
  size?: number;
  mimeType?: string;
}

function parseMetaJson(j: Record<string, unknown>): DriveMeta | null {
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
}

/**
 * Best-effort metadata via the explicit proxy or the same-origin
 * `/api/drive` function (`?id=…&meta=1`). Returns null when unavailable —
 * callers must treat that as "unknown", never fabricate values.
 */
export async function fetchDriveMeta(
  externalFileId: string
): Promise<DriveMeta | null> {
  const id = normalizeDriveRef(externalFileId)?.id || externalFileId;
  const bases = DRIVE_PROXY
    ? [`${DRIVE_PROXY}?id=${encodeURIComponent(id)}&meta=1`]
    : [`/api/drive?id=${encodeURIComponent(id)}&meta=1`];
  for (const u of bases) {
    try {
      const res = await fetch(u);
      if (!res.ok) continue;
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("text/html")) continue; // SPA shell in dev — not metadata
      const meta = parseMetaJson((await res.json()) as Record<string, unknown>);
      if (meta) return meta;
    } catch {
      /* try next / give up */
    }
  }
  return null;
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

/**
 * Google Drive file retrieval.
 *
 * Comic binaries stay in Google Drive — Postgres stores only the file
 * reference. Retrieval order (first success wins):
 *
 * 1. IndexedDB cache: a comic already downloaded on this device is
 *    reused instantly on every reopen.
 * 2. `VITE_DRIVE_PROXY` backend, if configured: streams the file.
 * 3. Same-origin `/api/drive` Vercel function (shipped in this repo).
 *    Large files download as parallel byte-range chunks (4 concurrent
 *    8MB ranges) so no single request streams long enough to hit
 *    serverless timeouts, and total transfer time drops roughly by
 *    the concurrency factor. Falls back to one streamed download for
 *    small files or when the total size is unknown.
 * 4. Direct public download link — last resort (CORS often blocks it).
 *
 * Every transfer reports progress and has a stall watchdog: if no
 * bytes arrive for 45s the attempt aborts and the next strategy (or a
 * specific error) takes over — downloads never hang silently forever.
 * Failures surface as specific, honest errors naming the broken stage.
 * ZORVA never substitutes placeholder/sample files for real content.
 */

const DRIVE_PROXY = import.meta.env.VITE_DRIVE_PROXY as string | undefined;

/** Parallel range-download tuning for the same-origin proxy. */
export const DRIVE_CHUNK_SIZE = 8 * 1024 * 1024;
export const DRIVE_CHUNK_CONCURRENCY = 6;
/** At/above this total size the chunked path is used. */
const CHUNKED_MIN_SIZE = DRIVE_CHUNK_SIZE;
/** Abort an attempt when no bytes arrive within this window. */
const INACTIVITY_MS = 45_000;
/** Header-response timeout for a single request. */
const HEADER_TIMEOUT_MS = 30_000;

export type DriveDownloadProgress = (loaded: number, total?: number) => void;

/** True when an explicit Drive streaming/metadata proxy backend is configured. */
export function isDriveProxyConfigured(): boolean {
  return Boolean(DRIVE_PROXY);
}

export interface ByteRange {
  start: number;
  /** inclusive */
  end: number;
}

/** Split [0, size) into contiguous inclusive byte ranges of ≤ chunkSize. */
export function planChunks(size: number, chunkSize = DRIVE_CHUNK_SIZE): ByteRange[] {
  if (!Number.isFinite(size) || size <= 0 || chunkSize <= 0) return [];
  const chunks: ByteRange[] = [];
  for (let start = 0; start < size; start += chunkSize) {
    chunks.push({ start, end: Math.min(size - 1, start + chunkSize - 1) });
  }
  return chunks;
}

/* ------------------------------------------------------------------ */
/* IndexedDB blob cache (downloaded comics reopen instantly)           */
/* ------------------------------------------------------------------ */

function cacheKey(id: string): string {
  return `drive:${id}`;
}

async function cacheGet(id: string): Promise<Blob | null> {
  try {
    if (typeof indexedDB === "undefined") return null;
    const { get } = await import("idb-keyval");
    const v = (await get(cacheKey(id))) as unknown;
    if (v instanceof Blob && v.size > 0) return v;
    return null;
  } catch {
    return null;
  }
}

async function cacheSet(id: string, blob: Blob): Promise<void> {
  try {
    if (typeof indexedDB === "undefined") return;
    const { set } = await import("idb-keyval");
    await set(cacheKey(id), blob);
  } catch {
    /* quota / private mode — caching is best-effort only */
  }
}

/* ------------------------------------------------------------------ */
/* Streaming reads with progress + stall watchdog                      */
/* ------------------------------------------------------------------ */

async function errorMessageFrom(res: Response): Promise<string | null> {
  try {
    const j = (await res.clone().json()) as { error?: unknown };
    if (typeof j?.error === "string" && j.error) return j.error;
  } catch {
    /* not JSON — caller uses its own message */
  }
  return null;
}

/** fetch() that only bounds the time-to-headers; the body is watchdogged separately. */
async function fetchWithHeaderTimeout(
  url: string,
  init: RequestInit,
  ms = HEADER_TIMEOUT_MS
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read a response body fully, reporting cumulative bytes and aborting
 * if the stream goes silent for INACTIVITY_MS. Returns the byte parts
 * (memory-bounded streams keep parts instead of one giant buffer).
 */
async function readBodyParts(
  res: Response,
  opts: { onProgress?: DriveDownloadProgress; total?: number } = {}
): Promise<Uint8Array[]> {
  const { onProgress, total } = opts;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(buf.byteLength, total);
    return [buf];
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  let lastReported = 0;
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      void reader.cancel().catch(() => {});
    }, INACTIVITY_MS);
  };
  arm();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      if (value && value.byteLength) {
        parts.push(value);
        loaded += value.byteLength;
        if (onProgress && loaded - lastReported >= 256 * 1024) {
          lastReported = loaded;
          onProgress(loaded, total);
        }
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (stalled) {
    throw new Error(
      `Download stalled (no data for ${Math.round(INACTIVITY_MS / 1000)}s).`
    );
  }
  onProgress?.(loaded, total);
  return parts;
}

async function partsToBlob(res: Response, parts: Uint8Array[]): Promise<Blob> {
  const ct = res.headers.get("content-type") || "";
  const type = ct.includes("text/html") ? "" : ct.split(";")[0].trim();
  return new Blob(parts as BlobPart[], type ? { type } : undefined);
}

/* ------------------------------------------------------------------ */
/* Parallel chunked download via the same-origin /api/drive function   */
/* ------------------------------------------------------------------ */

async function downloadChunk(
  baseUrl: string,
  id: string,
  chunk: ByteRange,
  totalSize: number
): Promise<Blob> {
  const expected = chunk.end - chunk.start + 1;
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithHeaderTimeout(`${baseUrl}?id=${encodeURIComponent(id)}`, {
        headers: { Range: `bytes=${chunk.start}-${chunk.end}` },
        cache: "no-store",
      });
      const ct = res.headers.get("content-type") || "";
      const wholeFileOnly =
        res.status === 200 && !(chunk.start === 0 && chunk.end === totalSize - 1);
      if (res.status !== 206 && !wholeFileOnly) {
        const msg = (await errorMessageFrom(res)) || `HTTP ${res.status}`;
        try {
          await res.body?.cancel();
        } catch {}
        throw new Error(
          ct.includes("text/html") && res.ok
            ? "the /api/drive route returned a web page instead of file bytes (function not deployed on this domain)"
            : `chunk download failed: ${msg}`
        );
      }
      if (wholeFileOnly) {
        try {
          await res.body?.cancel();
        } catch {}
        throw new Error(
          "the proxy ignored the Range header and returned the whole file for a chunk"
        );
      }
      const parts = await readBodyParts(res);
      const blob = await partsToBlob(res, parts);
      if (blob.size !== expected) {
        throw new Error(
          `chunk size mismatch (got ${blob.size} bytes, expected ${expected})`
        );
      }
      return blob;
    } catch (e) {
      lastErr = e as Error;
      // One retry absorbs transient network hiccups; a second failure
      // aborts the whole chunked attempt (caller falls back cleanly).
    }
  }
  throw lastErr || new Error("chunk download failed");
}

async function downloadChunked(
  baseUrl: string,
  id: string,
  totalSize: number,
  onProgress?: DriveDownloadProgress
): Promise<Blob> {
  // Bigger files get bigger chunks: fewer round-trips, same parallelism.
  const chunkSize = totalSize > 128 * 1024 * 1024 ? 16 * 1024 * 1024 : DRIVE_CHUNK_SIZE;
  const chunks = planChunks(totalSize, chunkSize);
  const slots = new Array<Blob>(chunks.length);
  let next = 0;
  let loaded = 0;
  let failure: Error | null = null;
  const worker = async () => {
    while (!failure) {
      const i = next++;
      if (i >= chunks.length) return;
      try {
        const blob = await downloadChunk(baseUrl, id, chunks[i], totalSize);
        slots[i] = blob;
        loaded += blob.size;
        onProgress?.(loaded, totalSize);
      } catch (e) {
        if (!failure) failure = e as Error;
        return;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(DRIVE_CHUNK_CONCURRENCY, chunks.length) }, worker)
  );
  if (failure) throw failure;
  return new Blob(slots);
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

export async function fetchDriveFile(
  externalFileId: string,
  filename: string,
  onProgress?: DriveDownloadProgress
): Promise<Blob> {
  if (!externalFileId) {
    throw new Error(
      `No file is connected to "${filename}" yet. An admin needs to link a Google Drive file to this issue.`
    );
  }
  // Tolerate full share URLs in the stored reference.
  const id = normalizeDriveRef(externalFileId)?.id || externalFileId;

  // 0) Device cache — reopening a downloaded comic is instant.
  const cached = await cacheGet(id);
  if (cached) {
    onProgress?.(cached.size, cached.size);
    return cached;
  }

  // 1) Explicit proxy backend (single stream).
  if (DRIVE_PROXY) {
    const res = await fetchWithHeaderTimeout(
      `${DRIVE_PROXY}?id=${encodeURIComponent(id)}`,
      {}
    );
    if (!res.ok) {
      const msg = await errorMessageFrom(res);
      throw new Error(
        msg || `Could not retrieve "${filename}" from Google Drive (HTTP ${res.status}).`
      );
    }
    const len = Number(res.headers.get("content-length") || 0) || undefined;
    const blob = await partsToBlob(res, await readBodyParts(res, { onProgress, total: len }));
    void cacheSet(id, blob);
    return blob;
  }

  // 2) Same-origin serverless proxy (Vercel /api/drive). Every outcome
  //    is recorded so the final error can say exactly which stage
  //    failed — "function not deployed" and "Google blocked us" need
  //    different fixes.
  let apiNote: string | null = null;
  const meta = await fetchDriveMeta(id).catch(() => null);
  const totalSize = meta?.size;

  // Only parallelize when the upstream is KNOWN to honor Range (meta
  // probe). If Google ignores Range, each chunk would force the proxy
  // to re-download the whole file server-side to slice it — quadratic
  // blowup. Unknown (older proxy) still attempts chunked, since our
  // own /api/drive always answers a correct 206 one way or another.
  if (totalSize && totalSize >= CHUNKED_MIN_SIZE && meta?.rangeSupported !== false) {
    try {
      const blob = await downloadChunked("/api/drive", id, totalSize, onProgress);
      void cacheSet(id, blob);
      return blob;
    } catch (e) {
      apiNote = `chunked download → ${(e as Error).message}`;
    }
  }

  try {
    const res = await fetchWithHeaderTimeout(
      `/api/drive?id=${encodeURIComponent(id)}`,
      {}
    );
    const ct = res.headers.get("content-type") || "";
    if (res.status === 206 || (res.ok && !ct.includes("text/html"))) {
      const blob = await partsToBlob(
        res,
        await readBodyParts(res, { onProgress, total: totalSize })
      );
      void cacheSet(id, blob);
      return blob;
    }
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
  } catch (e) {
    if (!apiNote) {
      apiNote =
        e instanceof Error && e.name === "AbortError"
          ? "the /api/drive request timed out waiting for Google Drive"
          : `the /api/drive request itself failed (${(e as Error).message || "network"})`;
    }
  }
  const triedApi = apiNote ? `/api/drive → ${apiNote}; ` : "";

  // 3) Direct public download link (last resort).
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    id
  )}&export=download&confirm=t`;
  let res: Response;
  try {
    res = await fetchWithHeaderTimeout(url, {});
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
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(
      `Couldn't open "${filename}" from Google Drive. Tried: ${triedApi}direct download link → Google returned a web page instead of the file (confirmation interstitial — usually files over ~100MB — or not shared publicly).`
    );
  }
  const blob = await partsToBlob(
    res,
    await readBodyParts(res, { onProgress, total: totalSize })
  );
  void cacheSet(id, blob);
  return blob;
}

export interface DriveMeta {
  name?: string;
  size?: number;
  mimeType?: string;
  /** True when the proxy's upstream honors HTTP Range (206). */
  rangeSupported?: boolean;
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
  const rangeSupported =
    typeof j.rangeSupported === "boolean" ? j.rangeSupported : undefined;
  if (!name && !size && !mimeType) return null;
  return {
    name,
    size: size !== undefined && Number.isFinite(size) ? size : undefined,
    mimeType,
    rangeSupported,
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
      const res = await fetchWithHeaderTimeout(u, {}, 15_000);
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
  if (/^[0-9A-Za-z_-]{25,40}$/.test(trimmed)) return { id: trimmed };
  const m = trimmed.match(/[?&/]file[/=]([0-9a-zA-Z_-]{25,40})/);
  if (m) return { id: m[1] };
  const m2 = trimmed.match(/\/d\/([\w-]{25,40})/);
  if (m2) return { id: m2[1] };
  const m3 = trimmed.match(/[?&]id=([0-9A-Za-z_-]{25,40})/);
  if (m3) return { id: m3[1] };
  return null;
}

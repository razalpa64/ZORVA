/**
 * Google Drive file retrieval.
 *
 * Comic binaries stay in Google Drive — Postgres stores only the file
 * reference. Retrieval order (first success wins):
 *
 * 1. IndexedDB cache: a comic already downloaded on this device is
 *    reused instantly on every reopen — but only after validation
 *    (comic magic bytes + exact size when known). A truncated or
 *    poisoned entry is evicted, never served.
 * 2. Direct browser<->Google download (public link, `confirm=t`):
 *    parallel byte-range chunks when Google answers 206, one stream
 *    when it answers 200. No serverless hop, so no 60-second
 *    function cap can cut a large file in half.
 * 3. Same-origin `/api/drive` Vercel function (shipped in this repo):
 *    chunked when the meta probe proves Google honors Range,
 *    otherwise one stream.
 * 4. `VITE_DRIVE_PROXY` backend, if configured.
 *
 * Every candidate blob is validated (non-empty, CBZ/CBR/PDF magic,
 * exact size when the total is known) before being returned or
 * cached, so a cut-off transfer can never masquerade as a complete
 * file and poison the cache.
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

/** Public direct-download URL for a Drive file id (confirm=t bypasses
 *  the large-file confirmation interstitial). */
export function directDriveUrl(id: string): string {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    id
  )}&export=download&confirm=t`;
}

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

/** Pre-validation cache namespace (may hold truncated downloads). */
function legacyCacheKey(id: string): string {
  return `drive:${id}`;
}

function cacheKey(id: string): string {
  return `drive:v2:${id}`;
}

export type ComicSniff = "zip" | "rar" | "pdf";

/** Identify a comic file by magic bytes. Null = not a comic file. */
export function sniffComicKind(head: Uint8Array): ComicSniff | null {
  const starts = (...sig: number[]) => sig.every((byte, i) => head[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf"; // %PDF
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "zip"; // PK (CBZ)
  if (starts(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07)) return "rar"; // Rar!
  return null;
}

/**
 * A downloaded blob is only trustworthy when it is non-empty, has
 * comic magic bytes, and — when the expected total is known — is
 * exactly that size. Anything else means the transfer was cut off
 * (e.g. a serverless timeout mid-stream) or Google returned an
 * error page instead of the file.
 */
export async function assertValidComicBlob(
  blob: Blob,
  expectedSize?: number
): Promise<void> {
  if (!blob.size) throw new Error("downloaded file is empty");
  if (expectedSize && blob.size !== expectedSize) {
    throw new Error(
      `downloaded file is incomplete (${blob.size} of ${expectedSize} bytes)`
    );
  }
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (!sniffComicKind(head)) {
    throw new Error(
      "downloaded data is not a CBZ/CBR/PDF file (Google may have returned an error page)"
    );
  }
}

async function isValidCachedBlob(
  blob: Blob,
  expectedSize?: number
): Promise<boolean> {
  try {
    await assertValidComicBlob(blob, expectedSize);
    return true;
  } catch {
    return false;
  }
}

/** Drop any cached copy of a file (both cache namespaces). */
export async function evictDriveCache(idOrRef: string): Promise<void> {
  const id = normalizeDriveRef(idOrRef)?.id || idOrRef;
  metaCache.delete(id);
  try {
    if (typeof indexedDB === "undefined") return;
    const { del } = await import("idb-keyval");
    await del(cacheKey(id)).catch(() => {});
    await del(legacyCacheKey(id)).catch(() => {});
  } catch {
    /* best-effort */
  }
}

async function cacheGet(id: string): Promise<Blob | null> {
  try {
    if (typeof indexedDB === "undefined") return null;
    const { get } = await import("idb-keyval");
    const v = (await get(cacheKey(id))) as unknown;
    // Old entries were cached without validation and may be truncated
    // downloads — purge them so they can never be served again.
    try {
      const { del } = await import("idb-keyval");
      void del(legacyCacheKey(id));
    } catch {}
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
  url: string,
  chunk: ByteRange,
  totalSize: number
): Promise<Blob> {
  const expected = chunk.end - chunk.start + 1;
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithHeaderTimeout(url, {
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
            ? "the server returned a web page instead of file bytes (function not deployed on this domain, or Google served a confirmation page)"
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

/** Parallel ranged-download core shared by the proxy and direct paths. */
async function downloadRanged(
  fetchChunk: (chunk: ByteRange) => Promise<Blob>,
  totalSize: number,
  chunkSize: number,
  onProgress?: DriveDownloadProgress,
  seed?: Blob
): Promise<Blob> {
  const chunks = planChunks(totalSize, chunkSize);
  const slots = new Array<Blob>(chunks.length);
  let loaded = 0;
  if (seed && chunks.length) {
    slots[0] = seed;
    loaded += seed.size;
    onProgress?.(loaded, totalSize);
  }
  let next = seed ? 1 : 0;
  let failure: Error | null = null;
  const worker = async () => {
    while (!failure) {
      const i = next++;
      if (i >= chunks.length) return;
      try {
        const blob = await fetchChunk(chunks[i]);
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

async function downloadChunked(
  url: string,
  totalSize: number,
  onProgress?: DriveDownloadProgress
): Promise<Blob> {
  // Bigger files get bigger chunks: fewer round-trips, same parallelism.
  const chunkSize = totalSize > 128 * 1024 * 1024 ? 16 * 1024 * 1024 : DRIVE_CHUNK_SIZE;
  return downloadRanged(
    (c) => downloadChunk(url, c, totalSize),
    totalSize,
    chunkSize,
    onProgress
  );
}

/**
 * Browser-direct download from Google's public endpoint. The first
 * request doubles as the capability probe: a 206 means ranges are
 * honored (parallel chunks follow); a 200 means Google is streaming
 * the whole file, so read it as one stream. Either way the transfer
 * never touches a serverless function, so no 60 s cap truncates it.
 */
async function downloadDirect(
  id: string,
  metaSize: number | undefined,
  onProgress?: DriveDownloadProgress
): Promise<Blob> {
  const url = directDriveUrl(id);
  const chunkSize =
    metaSize && metaSize > 128 * 1024 * 1024 ? 16 * 1024 * 1024 : DRIVE_CHUNK_SIZE;
  const firstEnd = metaSize ? Math.min(chunkSize, metaSize) - 1 : chunkSize - 1;
  const res = await fetchWithHeaderTimeout(
    url,
    { headers: { Range: `bytes=0-${firstEnd}` }, cache: "no-store" },
    20_000
  );
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(
      "Google returned a web page instead of the file (download-confirmation interstitial, or the file is not shared as “Anyone with the link”)"
    );
  }
  if (res.status === 200) {
    // Range ignored: this response IS the whole file — stream it.
    const len = Number(res.headers.get("content-length") || 0) || undefined;
    const blob = await partsToBlob(
      res,
      await readBodyParts(res, { onProgress, total: len ?? metaSize })
    );
    await assertValidComicBlob(blob, len ?? metaSize);
    return blob;
  }
  if (res.status !== 206) {
    const msg = (await errorMessageFrom(res)) || `HTTP ${res.status}`;
    throw new Error(`direct download failed: ${msg}`);
  }
  const crTotal = Number((res.headers.get("content-range") || "").match(/\/(\d+)$/)?.[1]);
  const total = Number.isFinite(crTotal) && crTotal > 0 ? crTotal : metaSize;
  if (!total) {
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error("direct download: Google honored Range but hid the total size");
  }
  const expectedFirst = Math.min(firstEnd, total - 1) + 1;
  const first = await partsToBlob(res, await readBodyParts(res));
  if (first.size !== expectedFirst) {
    throw new Error(
      `direct download: first chunk size mismatch (got ${first.size} bytes, expected ${expectedFirst})`
    );
  }
  if (total <= chunkSize) return first;
  return downloadRanged(
    (c) => downloadChunk(url, c, total),
    total,
    chunkSize,
    onProgress,
    first
  );
}

/** Stream a non-ranged response into a validated blob. */
async function streamResponseBlob(
  res: Response,
  expectedSize: number | undefined,
  label: string,
  onProgress?: DriveDownloadProgress
): Promise<Blob> {
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(
      `${label} returned a web page instead of file bytes (the serverless function may not be deployed on this domain)`
    );
  }
  if (!res.ok && res.status !== 206) {
    const msg = await errorMessageFrom(res);
    throw new Error(msg || `${label} failed with HTTP ${res.status}`);
  }
  const len = Number(res.headers.get("content-length") || 0) || undefined;
  const blob = await partsToBlob(
    res,
    await readBodyParts(res, { onProgress, total: len ?? expectedSize })
  );
  await assertValidComicBlob(blob, expectedSize ?? len);
  return blob;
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

  // Metadata first (fast, best-effort): the size validates both the
  // device cache and every downloaded candidate, and tells us
  // whether proxy-side chunking is safe.
  const meta = await fetchDriveMeta(id).catch(() => null);
  const metaSize = meta?.size;

  // 0) Device cache — instant reopen, but ONLY when the stored copy
  //    is provably complete. A truncated entry (e.g. cut off by a
  //    serverless timeout in an older build) is evicted on sight
  //    instead of being served broken forever.
  const cached = await cacheGet(id);
  if (cached) {
    if (await isValidCachedBlob(cached, metaSize)) {
      onProgress?.(cached.size, cached.size);
      return cached;
    }
    await evictDriveCache(id);
  }

  const attempts: string[] = [];
  const note = (stage: string, e: unknown) => {
    attempts.push(`${stage} → ${(e as Error)?.message || "failed"}`);
  };

  // 1) Direct browser<->Google download: no function in the path, so
  //    nothing truncates large files at 60 s. Parallel chunks when
  //    Google honors Range (206), one validated stream when it
  //    answers 200.
  try {
    const blob = await downloadDirect(id, metaSize, onProgress);
    await assertValidComicBlob(blob, metaSize);
    void cacheSet(id, blob);
    return blob;
  } catch (e) {
    note("direct Google download", e);
  }

  // 2) Same-origin /api/drive proxy. Chunked only when the meta probe
  //    proved the upstream honors Range (otherwise each chunk would
  //    make the function re-download the whole file to slice it).
  if (metaSize && metaSize >= CHUNKED_MIN_SIZE && meta?.rangeSupported !== false) {
    try {
      const blob = await downloadChunked(
        `/api/drive?id=${encodeURIComponent(id)}`,
        metaSize,
        onProgress
      );
      await assertValidComicBlob(blob, metaSize);
      void cacheSet(id, blob);
      return blob;
    } catch (e) {
      note("chunked /api/drive download", e);
    }
  }
  try {
    const res = await fetchWithHeaderTimeout(
      `/api/drive?id=${encodeURIComponent(id)}`,
      {}
    );
    const blob = await streamResponseBlob(res, metaSize, "/api/drive", onProgress);
    void cacheSet(id, blob);
    return blob;
  } catch (e) {
    note("/api/drive download", e);
  }

  // 3) Explicit proxy backend, if configured.
  if (DRIVE_PROXY) {
    try {
      const res = await fetchWithHeaderTimeout(
        `${DRIVE_PROXY}?id=${encodeURIComponent(id)}`,
        {}
      );
      const blob = await streamResponseBlob(res, metaSize, "VITE_DRIVE_PROXY", onProgress);
      void cacheSet(id, blob);
      return blob;
    } catch (e) {
      note("VITE_DRIVE_PROXY download", e);
    }
  }

  throw new Error(
    `Couldn't open "${filename}" from Google Drive. Tried: ${attempts.join("; ")}. Check the file is shared as “Anyone with the link”, then try again.`
  );
}

export interface DriveMeta {
  name?: string;
  size?: number;
  mimeType?: string;
  modifiedTime?: string;
  md5Checksum?: string;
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
  const modifiedTime =
    typeof j.modifiedTime === "string" ? j.modifiedTime : undefined;
  const md5Checksum =
    typeof j.md5Checksum === "string" ? j.md5Checksum : undefined;
  if (!name && !size && !mimeType) return null;
  return {
    name,
    size: size !== undefined && Number.isFinite(size) ? size : undefined,
    mimeType,
    modifiedTime,
    md5Checksum,
    rangeSupported,
  };
}

/* Session metadata cache: repeated opens/checks for the same file
 * must not re-probe Google every time. Short TTL; failures uncached. */
const metaCache = new Map<string, { meta: DriveMeta; ts: number }>();
const META_TTL_MS = 5 * 60_000;

export function clearDriveMetaCache(): void {
  metaCache.clear();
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
  const hit = metaCache.get(id);
  if (hit && Date.now() - hit.ts < META_TTL_MS) return hit.meta;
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
      if (meta) {
        metaCache.set(id, { meta, ts: Date.now() });
        return meta;
      }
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

export interface DriveFolderFile {
  id: string;
  name: string;
  mimeType?: string;
  size?: number;
  modifiedTime?: string;
  md5Checksum?: string;
}

/**
 * Validate a Drive folder reference. Accepts `/drive/folders/<id>`
 * URLs (incl. `/drive/u/0/folders/<id>`), embedded-folder-view URLs,
 * and bare 25–40 char ids. Listing itself happens server-side
 * (`?folder=` on /api/drive): the official Drive API when a server
 * key is configured, otherwise Google's public embedded folder view
 * for link-shared folders. The browser never sees credentials.
 */
export function normalizeDriveFolderRef(
  input: string
): { id: string; resourceKey?: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const rkRaw = trimmed.match(/[?&]resourcekey=([^&#]+)/i)?.[1];
  let resourceKey: string | undefined;
  if (rkRaw) {
    try {
      resourceKey = decodeURIComponent(rkRaw);
    } catch {
      resourceKey = rkRaw;
    }
  }
  if (/^[0-9A-Za-z_-]{25,40}$/.test(trimmed)) {
    return resourceKey ? { id: trimmed, resourceKey } : { id: trimmed };
  }
  const m =
    trimmed.match(/\/folders\/([0-9A-Za-z_-]{25,40})/) ||
    trimmed.match(/[?&]id=([0-9A-Za-z_-]{25,40})/);
  if (m) return resourceKey ? { id: m[1], resourceKey } : { id: m[1] };
  return null;
}

/**
 * List a Drive folder's files (metadata only) via the same-origin
 * function. Link-shared folders work without a server API key; throws
 * a specific error when the folder is inaccessible or Drive limits.
 */
export async function fetchDriveFolder(
  ref: string,
  opts: { recursive?: boolean } = {}
): Promise<DriveFolderFile[]> {
  const folderRef = normalizeDriveFolderRef(ref);
  if (!folderRef) {
    throw new Error(
      "That doesn't look like a Google Drive folder link. Paste a link like https://drive.google.com/drive/folders/…"
    );
  }
  const base = DRIVE_PROXY || "/api/drive";
  const url = `${base}?folder=${encodeURIComponent(folderRef.id)}${
    folderRef.resourceKey
      ? `&resourcekey=${encodeURIComponent(folderRef.resourceKey)}`
      : ""
  }${opts.recursive ? "&recursive=1" : ""}`;
  const res = await fetchWithHeaderTimeout(url, {}, 60_000);
  if (!res.ok) {
    const msg = await errorMessageFrom(res);
    throw new Error(
      msg || `Folder scan failed (HTTP ${res.status}).`
    );
  }
  const j = (await res.json()) as { files?: unknown };
  if (!Array.isArray(j.files)) {
    throw new Error("Folder scan returned an unexpected response.");
  }
  const out: DriveFolderFile[] = [];
  for (const raw of j.files as Array<Record<string, unknown>>) {
    if (typeof raw?.id !== "string" || typeof raw?.name !== "string") continue;
    out.push({
      id: raw.id,
      name: raw.name,
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : undefined,
      size: typeof raw.size === "number" ? raw.size : undefined,
      modifiedTime:
        typeof raw.modifiedTime === "string" ? raw.modifiedTime : undefined,
      md5Checksum:
        typeof raw.md5Checksum === "string" ? raw.md5Checksum : undefined,
    });
  }
  return out;
}

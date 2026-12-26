// Vercel serverless proxy for Google Drive comic files.
//
// Why: browsers fetching drive.usercontent.google.com directly get
// CORS/redirect failures, so "direct" links fail in production even for
// public files. Fetching server-side (this function) avoids CORS.
//
// Routes:
//   GET /api/drive?id=<fileId>        -> streams the file bytes
//   GET /api/drive?id=<fileId>&meta=1 -> JSON { name, size, mimeType }
//   Header `Range: bytes=start-end` on the file route -> 206 partial
//   content for exactly that byte range. If Google ignores the Range
//   header (200 full body), the slice is cut server-side instead, so
//   clients can always rely on receiving precisely the requested bytes.
//
// The reader downloads large files as parallel range chunks: no single
// invocation streams for long (no function-timeout kills mid-download),
// and independent chunks transfer concurrently.
//
// Env (server-side only, never shipped to the browser):
//   DRIVE_API_KEY / GOOGLE_DRIVE_API_KEY — optional Google API key with
//   Drive API access. When set, downloads/metadata use the Drive v3 API
//   (alt=media), which handles large files without interstitials.
//   Without it, the public download link of a file shared as
//   "Anyone with the link" is used.
//
// ESM (.js) because this package is `"type": "module"` — the canonical
// Vercel function format.

import { Readable, Transform } from "node:stream";

export const config = { maxDuration: 60 };

const ID_RE = /^[0-9A-Za-z_-]{10,64}$/;

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
}

function etagFor(id, total) {
  return `W/"${id}${total ? `-${total}` : ""}"`;
}

function apiKey() {
  return process.env.DRIVE_API_KEY || process.env.GOOGLE_DRIVE_API_KEY || "";
}

function filenameFromDisposition(cd) {
  if (!cd) return undefined;
  const m =
    cd.match(/filename\*=(?:UTF-8''|")?([^";]+)/i) ||
    cd.match(/filename="?([^";]+)"?/i);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Parse `bytes=start-end` / `bytes=start-`. Returns null for anything else. */
export function parseRange(header) {
  if (typeof header !== "string") return null;
  const m = header.match(/^bytes=(\d+)-(\d*)$/);
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] === "" ? null : Number(m[2]);
  if (!Number.isSafeInteger(start) || start < 0) return null;
  if (end !== null && (!Number.isSafeInteger(end) || end < start)) return null;
  return { start, end };
}

async function fetchUpstream(id, rangeHeader) {
  const init = rangeHeader ? { headers: { Range: rangeHeader } } : undefined;
  const key = apiKey();
  if (key) {
    return fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        id
      )}?alt=media&key=${encodeURIComponent(key)}`,
      init
    );
  }
  return fetch(
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      id
    )}&export=download&confirm=t`,
    init
  );
}

/**
 * Cut bytes [start, end] (inclusive) out of a stream. Used when the
 * upstream ignores Range and sends the whole file: the slice still
 * goes out as a correct 206, without buffering anything in memory.
 */
function sliceStream(source, start, end) {
  const want = end - start + 1;
  let skipped = 0;
  let taken = 0;
  let finished = false;
  const t = new Transform({
    transform(chunk, _enc, cb) {
      if (finished) return cb();
      let buf = chunk;
      if (skipped < start) {
        const cut = Math.min(start - skipped, buf.length);
        skipped += cut;
        buf = buf.subarray(cut);
      }
      if (buf.length) {
        const allowed = want - taken;
        if (buf.length > allowed) buf = buf.subarray(0, allowed);
        taken += buf.length;
        this.push(buf);
        if (taken >= want) {
          finished = true;
          this.push(null);
          try {
            source.destroy();
          } catch {}
        }
      }
      cb();
    },
  });
  source.pipe(t);
  return t;
}

function pipeToResponse(res, nodeStream) {
  try {
    res.flushHeaders?.();
  } catch {}
  res.on("close", () => {
    try {
      nodeStream.destroy();
    } catch {}
  });
  nodeStream.pipe(res);
}

async function listFolderPage(key, folderId, pageToken) {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    "files(id,name,mimeType,size,modifiedTime,md5Checksum),nextPageToken"
  );
  const url =
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}` +
    `&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}` +
    `&key=${encodeURIComponent(key)}`;
  const r = await fetch(url);
  if (!r.ok) {
    throw new Error(
      r.status === 429
        ? "Drive API rate limit — wait a moment and scan again"
        : `Drive API HTTP ${r.status}`
    );
  }
  return r.json();
}

/**
 * List a folder's files (metadata only — nothing is downloaded).
 * Paginates fully; with `recursive`, breadth-first descends into
 * subfolders (bounded: depth via queue cap, 10k file cap).
 */
async function listDriveFolder(key, rootFolderId, recursive) {
  const out = [];
  const queue = [rootFolderId];
  const seenFolders = new Set();
  let qi = 0;
  while (qi < queue.length && out.length < 10000) {
    const fid = queue[qi++];
    if (seenFolders.has(fid)) continue;
    seenFolders.add(fid);
    let pageToken;
    do {
      const j = await listFolderPage(key, fid, pageToken);
      for (const f of j.files || []) {
        if (f.mimeType === "application/vnd.google-apps.folder") {
          if (recursive && queue.length < 200 && !seenFolders.has(f.id)) {
            queue.push(f.id);
          }
        } else {
          out.push({
            id: f.id,
            name: f.name,
            mimeType: f.mimeType || undefined,
            size: f.size ? Number(f.size) : undefined,
            modifiedTime: f.modifiedTime || undefined,
            md5Checksum: f.md5Checksum || undefined,
          });
        }
      }
      pageToken = j.nextPageToken;
    } while (pageToken);
  }
  return out;
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    const id =
      url.searchParams.get("id") || (req.query && req.query.id) || "";
    const folderId = url.searchParams.get("folder") || "";
    if (folderId) {
      if (!ID_RE.test(String(folderId))) {
        return sendJson(res, 400, { error: "Missing or invalid Drive folder id." });
      }
      const key = apiKey();
      if (!key) {
        return sendJson(res, 501, {
          error:
            "Folder scanning needs a server-side DRIVE_API_KEY (Google Drive API key with Drive API access) in the Vercel environment. Folder listings can't be fetched from the browser without exposing credentials. Set the key, redeploy, and scan again — single-file links keep working without it.",
        });
      }
      try {
        const files = await listDriveFolder(
          key,
          String(folderId),
          url.searchParams.get("recursive") === "1"
        );
        return sendJson(res, 200, { files });
      } catch (e) {
        return sendJson(res, 502, {
          error: `Folder scan failed (${e.message}). Check the folder is shared and the server API key can access Drive.`,
        });
      }
    }
    if (!ID_RE.test(String(id))) {
      return sendJson(res, 400, { error: "Missing or invalid Drive file id." });
    }

    if (url.searchParams.get("meta") === "1") {
      const key = apiKey();
      if (key) {
        const r = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            id
          )}?fields=name,size,mimeType,modifiedTime,md5Checksum&key=${encodeURIComponent(key)}`
        );
        if (!r.ok) {
          return sendJson(res, 502, {
            error: `Drive metadata lookup failed (HTTP ${r.status}).`,
          });
        }
        const j = await r.json();
        // Probe range support cheaply: the Drive API honors ranges, but
        // verify rather than assume (the client only parallelizes when
        // range gets a true 206).
        let rangeSupported = true;
        try {
          const probe = await fetchUpstream(id, "bytes=0-0");
          rangeSupported = probe.status === 206;
          try { await probe.body?.cancel(); } catch {}
        } catch { /* keep optimistic default for the API path */ }
        return sendJson(res, 200, {
          name: j.name,
          size: j.size ? Number(j.size) : undefined,
          mimeType: j.mimeType,
          modifiedTime: j.modifiedTime || undefined,
          md5Checksum: j.md5Checksum || undefined,
          rangeSupported,
        });
      }
      // No key: probe with a 1-byte range request. The response tells us
      // the total size AND whether Google honors Range on this endpoint:
      //   206 + Content-Range .../TOTAL  -> honored (parallel chunks OK)
      //   200 + Content-Length = TOTAL  -> ignored (chunking would make
      //     the proxy re-download the whole file per chunk — the client
      //     must single-stream instead)
      // Either way the body is cancelled immediately: no full download.
      const up = await fetchUpstream(id, "bytes=0-0");
      if (!up.ok && up.status !== 206) {
        return sendJson(res, 502, {
          error: `Drive lookup failed (HTTP ${up.status}).`,
        });
      }
      const ct = up.headers.get("content-type") || "";
      if (ct.includes("text/html")) {
        try {
          await up.body?.cancel();
        } catch {}
        return sendJson(res, 502, {
          error:
            "Drive returned a web page (confirmation interstitial or restricted file).",
        });
      }
      let size;
      let rangeSupported = false;
      if (up.status === 206) {
        rangeSupported = true;
        const m = (up.headers.get("content-range") || "").match(/\/(\d+)$/);
        size = m ? Number(m[1]) : undefined;
      } else {
        const len = up.headers.get("content-length");
        size = len ? Number(len) : undefined;
      }
      const name = filenameFromDisposition(
        up.headers.get("content-disposition")
      );
      try {
        await up.body?.cancel();
      } catch {}
      return sendJson(res, 200, {
        name,
        size,
        mimeType: ct || undefined,
        rangeSupported,
      });
    }

    const range = parseRange(req.headers?.range);
    const up = await fetchUpstream(
      id,
      range ? `bytes=${range.start}-${range.end ?? ""}` : undefined
    );
    if (!up.ok && up.status !== 206) {
      return sendJson(res, 502, {
        error: `Drive download failed (HTTP ${up.status}). Check the file is shared as "Anyone with the link".`,
      });
    }
    const ct = up.headers.get("content-type") || "";
    if (ct.includes("text/html")) {
      try {
        await up.body?.cancel();
      } catch {}
      return sendJson(res, 502, {
        error:
          "Google returned a web page instead of the file (download-confirmation interstitial, common for large files). Set DRIVE_API_KEY in the server environment to fetch large files reliably.",
      });
    }

    const nodeStream = up.body ? Readable.fromWeb(up.body) : null;

    // Bounded range request.
    if (range && range.end !== null) {
      if (up.status === 206) {
        // Upstream honored Range: pass its exact framing through.
        res.statusCode = 206;
        res.setHeader("content-type", ct || "application/octet-stream");
        const cr = up.headers.get("content-range");
        if (cr) res.setHeader("content-range", cr);
        const len206 = up.headers.get("content-length");
        if (len206) res.setHeader("content-length", len206);
        res.setHeader("accept-ranges", "bytes");
        res.setHeader("cache-control", "private, max-age=3600");
        const crTotal = (cr || "").match(/\/(\d+)$/)?.[1];
        res.setHeader("etag", etagFor(id, crTotal || len206));
        if (nodeStream) return pipeToResponse(res, nodeStream);
        return res.end(Buffer.from(await up.arrayBuffer()));
      }
      // Upstream ignored Range (200 full body): slice server-side.
      const totalLen = up.headers.get("content-length");
      const total = totalLen ? Number(totalLen) : NaN;
      const end = Number.isFinite(total)
        ? Math.min(range.end, total - 1)
        : range.end;
      res.statusCode = 206;
      res.setHeader("content-type", ct || "application/octet-stream");
      res.setHeader(
        "content-range",
        `bytes ${range.start}-${end}/${Number.isFinite(total) ? total : "*"}`
      );
      res.setHeader("content-length", String(end - range.start + 1));
      res.setHeader("accept-ranges", "bytes");
      res.setHeader("cache-control", "private, max-age=3600");
      res.setHeader(
        "etag",
        etagFor(id, Number.isFinite(total) ? total : undefined)
      );
      if (nodeStream) return pipeToResponse(res, sliceStream(nodeStream, range.start, end));
      const buf = Buffer.from(await up.arrayBuffer());
      return res.end(buf.subarray(range.start, end + 1));
    }

    // Full download. Deliberately do NOT forward the upstream
    // content-length: if the fetch layer decompresses the stream, the
    // forwarded length can disagree with the actual bytes and the
    // browser stalls forever waiting for more. Chunked framing is
    // always consistent. (Range passthrough above keeps lengths
    // because a 206 chunk is identity-framed by the upstream.)
    res.statusCode = up.status === 206 ? 206 : 200;
    res.setHeader("content-type", ct || "application/octet-stream");
    if (up.status === 206) {
      const cr = up.headers.get("content-range");
      if (cr) res.setHeader("content-range", cr);
      res.setHeader("accept-ranges", "bytes");
    }
    res.setHeader("accept-ranges", "bytes");
    const fullLen = up.headers.get("content-length");
    if (fullLen) res.setHeader("etag", etagFor(id, fullLen));
    res.setHeader("cache-control", "private, max-age=3600");
    if (nodeStream) return pipeToResponse(res, nodeStream);
    return res.end(Buffer.from(await up.arrayBuffer()));
  } catch {
    if (!res.headersSent) {
      sendJson(res, 502, { error: "Drive proxy failed to reach Google Drive." });
    } else {
      try {
        res.end();
      } catch {}
    }
  }
}

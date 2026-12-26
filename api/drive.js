// Vercel serverless proxy for Google Drive comic files.
//
// Why: browsers fetching drive.usercontent.google.com directly get
// CORS/redirect failures, so "direct" links fail in production even for
// public files. Fetching server-side (this function) avoids CORS and the
// download-confirmation interstitial in most cases.
//
// Routes:
//   GET /api/drive?id=<fileId>        -> streams the file bytes
//   GET /api/drive?id=<fileId>&meta=1 -> JSON { name, size, mimeType }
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

import { Readable } from "node:stream";

export const config = { maxDuration: 60 };

const ID_RE = /^[0-9A-Za-z_-]{10,64}$/;

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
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

async function fetchUpstream(id) {
  const key = apiKey();
  if (key) {
    return fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        id
      )}?alt=media&key=${encodeURIComponent(key)}`
    );
  }
  return fetch(
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      id
    )}&export=download&confirm=t`
  );
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    const id =
      url.searchParams.get("id") || (req.query && req.query.id) || "";
    if (!ID_RE.test(String(id))) {
      return sendJson(res, 400, { error: "Missing or invalid Drive file id." });
    }

    if (url.searchParams.get("meta") === "1") {
      const key = apiKey();
      if (key) {
        const r = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            id
          )}?fields=name,size,mimeType&key=${encodeURIComponent(key)}`
        );
        if (!r.ok) {
          return sendJson(res, 502, {
            error: `Drive metadata lookup failed (HTTP ${r.status}).`,
          });
        }
        const j = await r.json();
        return sendJson(res, 200, {
          name: j.name,
          size: j.size ? Number(j.size) : undefined,
          mimeType: j.mimeType,
        });
      }
      // No key: derive metadata from the download response headers and
      // abort the body — no full download needed.
      const up = await fetchUpstream(id);
      if (!up.ok) {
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
      const len = up.headers.get("content-length");
      const name = filenameFromDisposition(
        up.headers.get("content-disposition")
      );
      try {
        await up.body?.cancel();
      } catch {}
      return sendJson(res, 200, {
        name,
        size: len ? Number(len) : undefined,
        mimeType: ct || undefined,
      });
    }

    const up = await fetchUpstream(id);
    if (!up.ok) {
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
    res.statusCode = 200;
    res.setHeader("content-type", ct || "application/octet-stream");
    const len = up.headers.get("content-length");
    if (len) res.setHeader("content-length", len);
    res.setHeader(
      "cache-control",
      "public, max-age=3600, stale-while-revalidate=86400"
    );
    if (up.body) {
      Readable.fromWeb(up.body).pipe(res);
    } else {
      res.end(Buffer.from(await up.arrayBuffer()));
    }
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


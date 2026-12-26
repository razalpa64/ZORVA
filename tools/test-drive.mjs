import { build } from "esbuild";
import { rmSync } from "fs";
import { Writable } from "node:stream";

// Bundle the client drive module (browser code) for Node-side testing.
rmSync("tools/_drivetest", { recursive: true, force: true });
await build({
  entryPoints: ["src/lib/drive.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: "tools/_drivetest",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  loader: { ".ts": "ts" },
  define: { "import.meta.env": "{}" },
});
const drive = await import("./_drivetest/drive.mjs");
const { planChunks, normalizeDriveRef, fetchDriveFile, DRIVE_CHUNK_SIZE, sniffComicKind, clearDriveMetaCache, normalizeDriveFolderRef, fetchDriveFolder } = drive;

const handlerMod = await import("../api/drive.js");
const handler = handlerMod.default;
const parseRange = handlerMod.parseRange;

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : extra);
  cond ? pass++ : fail++;
};

/* ------------------------------------------------ planChunks */
ok("planChunks(0) empty", planChunks(0).length === 0);
ok("planChunks tiny", JSON.stringify(planChunks(5)) === JSON.stringify([{ start: 0, end: 4 }]));
ok(
  "planChunks exact multiple",
  planChunks(DRIVE_CHUNK_SIZE).length === 1 &&
    planChunks(DRIVE_CHUNK_SIZE)[0].end === DRIVE_CHUNK_SIZE - 1
);
ok(
  "planChunks +1 spill",
  planChunks(DRIVE_CHUNK_SIZE + 1).length === 2 &&
    planChunks(DRIVE_CHUNK_SIZE + 1)[1].end === DRIVE_CHUNK_SIZE
);
{
  const size = 25 * 1024 * 1024 + 123;
  const cs = planChunks(size);
  let contiguous = cs[0].start === 0 && cs[cs.length - 1].end === size - 1;
  let covered = 0;
  for (let i = 0; i < cs.length; i++) {
    covered += cs[i].end - cs[i].start + 1;
    if (i > 0) contiguous = contiguous && cs[i].start === cs[i - 1].end + 1;
    if (cs[i].end - cs[i].start + 1 > DRIVE_CHUNK_SIZE) contiguous = false;
  }
  ok("planChunks 25MB contiguous coverage", contiguous && covered === size);
  ok("planChunks negative/NaN", planChunks(-1).length === 0 && planChunks(NaN).length === 0);
}

/* ------------------------------------------------ normalizeDriveRef */
const ID28 = "1PaH6Qq20VgTKqCADr-9X-Bjht0x7qWNu";
ok("normalize raw id", normalizeDriveRef(ID28)?.id === ID28);
ok(
  "normalize /file/d/ url",
  normalizeDriveRef(`https://drive.google.com/file/d/${ID28}/view?usp=sharing`)?.id === ID28
);
ok(
  "normalize ?id= url",
  normalizeDriveRef(`https://drive.google.com/uc?id=${ID28}&export=download`)?.id === ID28
);
ok("normalize garbage", normalizeDriveRef("not a drive link") === null);
ok("normalize empty", normalizeDriveRef("   ") === null);

/* ------------------------------------------------ parseRange (server) */
ok("parseRange bounded", JSON.stringify(parseRange("bytes=100-199")) === JSON.stringify({ start: 100, end: 199 }));
ok("parseRange open", JSON.stringify(parseRange("bytes=100-")) === JSON.stringify({ start: 100, end: null }));
ok("parseRange junk", parseRange("items=0-10") === null && parseRange(undefined) === null && parseRange("bytes=9-2") === null);

/* ------------------------------------------------ sniffComicKind */
ok("sniff zip", sniffComicKind(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])) === "zip");
ok("sniff rar", sniffComicKind(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) === "rar");
ok("sniff pdf", sniffComicKind(new Uint8Array([0x25, 0x50, 0x44, 0x46])) === "pdf");
ok("sniff html rejected", sniffComicKind(new Uint8Array([0x3c, 0x68, 0x74, 0x6d])) === null);
ok("sniff empty rejected", sniffComicKind(new Uint8Array([])) === null);

/* ------------------------------------------------ handler tests */
class MockRes extends Writable {
  constructor() {
    super();
    this.chunks = [];
    this.headersMap = new Map();
    this.statusCode = 200;
  }
  setHeader(k, v) { this.headersMap.set(String(k).toLowerCase(), String(v)); }
  getHeader(k) { return this.headersMap.get(String(k).toLowerCase()); }
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  bodyBytes() { return Buffer.concat(this.chunks); }
  bodyText() { return this.bodyBytes().toString("utf8"); }
}

const PATTERN = new Uint8Array(1000);
for (let i = 0; i < PATTERN.length; i++) PATTERN[i] = i % 256;

function upstream(mode) {
  // mode: "honor" (206 slices) | "ignore" (always 200 full body)
  return async (url, init) => {
    const rangeH = init?.headers?.Range;
    const headers = {
      "content-type": "application/octet-stream",
      "content-length": String(PATTERN.length),
      "content-disposition": 'attachment; filename="test.cbr"',
    };
    if (mode === "honor" && rangeH) {
      const m = rangeH.match(/bytes=(\d+)-(\d*)/);
      const s = Number(m[1]);
      const e = m[2] === "" ? PATTERN.length - 1 : Number(m[2]);
      return new Response(PATTERN.subarray(s, e + 1), {
        status: 206,
        headers: {
          ...headers,
          "content-range": `bytes ${s}-${e}/${PATTERN.length}`,
          "content-length": String(e - s + 1),
        },
      });
    }
    return new Response(PATTERN, { status: 200, headers });
  };
}

async function callHandler(url, headers = {}) {
  const res = new MockRes();
  const finished = new Promise((r) => res.on("finish", r));
  await handler({ url, headers, query: {} }, res);
  await Promise.race([
    finished,
    new Promise((r) => setTimeout(r, 3000)),
  ]);
  return res;
}

const realFetch = globalThis.fetch;

// Bad id -> 400 JSON, no upstream call needed.
globalThis.fetch = upstream("ignore");
{
  const res = await callHandler("/api/drive?id=bad!");
  ok("handler bad id 400", res.statusCode === 400 && res.bodyText().includes("Missing or invalid"));
}

// Full download: body intact AND no forwarded content-length (stall regression guard).
{
  const res = await callHandler(`/api/drive?id=${ID28}`);
  const body = res.bodyBytes();
  let same = body.length === PATTERN.length;
  for (let i = 0; i < PATTERN.length && same; i++) same = body[i] === PATTERN[i];
  ok("handler full download bytes", res.statusCode === 200 && same);
  ok("handler full download omits content-length", res.getHeader("content-length") === undefined);
}

// Range honored upstream -> passthrough 206.
globalThis.fetch = upstream("honor");
{
  const res = await callHandler(`/api/drive?id=${ID28}`, { range: "bytes=100-199" });
  const body = res.bodyBytes();
  let same = body.length === 100;
  for (let i = 0; i < 100 && same; i++) same = body[i] === PATTERN[100 + i];
  ok("handler range passthrough", res.statusCode === 206 && same);
  ok("handler range passthrough content-range", res.getHeader("content-range") === "bytes 100-199/1000");
}

// Range IGNORED upstream -> server slices it out of the 200 stream.
globalThis.fetch = upstream("ignore");
{
  const res = await callHandler(`/api/drive?id=${ID28}`, { range: "bytes=950-999" });
  const body = res.bodyBytes();
  let same = body.length === 50;
  for (let i = 0; i < 50 && same; i++) same = body[i] === PATTERN[950 + i];
  ok("handler range server-sliced", res.statusCode === 206 && same);
  ok(
    "handler sliced headers",
    res.getHeader("content-range") === "bytes 950-999/1000" &&
      res.getHeader("content-length") === "50"
  );
}

// Meta (range ignored upstream): size from Content-Length, rangeSupported=false.
{
  const res = await callHandler(`/api/drive?id=${ID28}&meta=1`);
  let j = null;
  try { j = JSON.parse(res.bodyText()); } catch {}
  ok("handler meta size", res.statusCode === 200 && j?.size === 1000 && j?.name === "test.cbr");
  ok("handler meta range unsupported", j?.rangeSupported === false, JSON.stringify(j));
}

// Meta (range honored upstream): size from Content-Range total, rangeSupported=true.
globalThis.fetch = upstream("honor");
{
  const res = await callHandler(`/api/drive?id=${ID28}&meta=1`);
  let j = null;
  try { j = JSON.parse(res.bodyText()); } catch {}
  ok("handler meta range honored", res.statusCode === 200 && j?.rangeSupported === true && j?.size === 1000, JSON.stringify(j));
}

/* ------------------------------------------------ folder listing (server) */
{
  const FOLDER1 = "folderAAAAAAAAAAAAAAAAAAAA";
  const FOLDER2 = "folderBBBBBBBBBBBBBBBB";
  const file = (id, name, mimeType, extra = {}) => ({
    id, name, mimeType, size: "12345", modifiedTime: "2026-01-01T00:00:00.000Z", md5Checksum: "abc123", ...extra,
  });
  const apiFetch = async (url) => {
    const u = new URL(String(url));
    const q = u.searchParams.get("q") || "";
    const token = u.searchParams.get("pageToken");
    if (q.includes(FOLDER2)) {
      return Response.json({ files: [file("fileC000000000000000000001", "Secret Wars 003.cbz", "application/x-cbz")] });
    }
    if (q.includes(FOLDER1)) {
      if (!token) {
        return Response.json({
          files: [
            file("fileA000000000000000000001", "Secret Wars 001.cbz", "application/x-cbz"),
            file(FOLDER2, "Subfolder", "application/vnd.google-apps.folder"),
          ],
          nextPageToken: "tok2",
        });
      }
      return Response.json({ files: [file("fileB000000000000000000001", "Secret Wars 002.pdf", "application/pdf")] });
    }
    return Response.json({ files: [] });
  };

  // Without a server key: public embedded-folder-view fallback.
  delete process.env.DRIVE_API_KEY;
  {
    const PUB_A = "fileA000000000000000000001";
    const PUB_C = "fileC000000000000000000001";
    const entryFile = (id, title, mime, subtitle) => `<div class="flip-entry" id="entry-${id}"><a href="https://drive.google.com/file/d/${id}/view?usp=sharing"><img src="https://drive-thirdparty.googleusercontent.com/16/type/${mime}"><div class="flip-entry-title">${title}</div><div class="flip-entry-subtitle">${subtitle}</div></a></div>`;
    const entryFolder = (id, title) => `<div class="flip-entry" id="entry-${id}"><a href="https://drive.google.com/drive/folders/${id}"><img src="https://drive-thirdparty.googleusercontent.com/16/type/application%2Fvnd.google-apps.folder"><div class="flip-entry-title">${title}</div></a></div>`;
    globalThis.fetch = async (url) => {
      const u = new URL(String(url));
      if (u.hostname === "drive.google.com" && u.pathname === "/embeddedfolderview") {
        const id = u.searchParams.get("id");
        if (id === FOLDER1) {
          return new Response(entryFile(PUB_A, "Secret Wars &amp; Beyond 002.pdf", "application%2Fpdf", "1.5 MB") + entryFolder(FOLDER2, "Subfolder"), { status: 200, headers: { "content-type": "text/html" } });
        }
        if (id === FOLDER2) {
          return new Response(entryFile(PUB_C, "Secret Wars 003.cbz", "application%2Fx-cbz", "12 KB"), { status: 200, headers: { "content-type": "text/html" } });
        }
      }
      return new Response("nope", { status: 404 });
    };
    const res = await callHandler(`/api/drive?folder=${FOLDER1}`);
    let j = null;
    try { j = JSON.parse(res.bodyText()); } catch {}
    ok(
      "folder no-key public view parses",
      res.statusCode === 200 && j?.source === "public-folder-view" && j?.files?.length === 1 && j.files[0].name === "Secret Wars & Beyond 002.pdf" && j.files[0].mimeType === "application/pdf" && j.files[0].size === 1572864,
      `${res.statusCode} ${JSON.stringify(j)}`
    );
    const resR = await callHandler(`/api/drive?folder=${FOLDER1}&recursive=1`);
    let jr = null;
    try { jr = JSON.parse(resR.bodyText()); } catch {}
    ok(
      "folder no-key recursive public view",
      resR.statusCode === 200 && jr?.files?.length === 2 && jr.files.some((f) => f.name === "Secret Wars 003.cbz" && f.mimeType === "application/x-cbz" && f.size === 12288),
      `${resR.statusCode} ${JSON.stringify(jr)}`
    );
  }

  globalThis.fetch = apiFetch;
  process.env.DRIVE_API_KEY = "test-key";
  {
    const res = await callHandler(`/api/drive?folder=${FOLDER1}`);
    let j = null;
    try { j = JSON.parse(res.bodyText()); } catch {}
    ok(
      "folder list paginates, folders excluded",
      res.statusCode === 200 && j?.files?.length === 2 && j.files[0].name === "Secret Wars 001.cbz" && j.files[1].name === "Secret Wars 002.pdf" && j.files[0].md5Checksum === "abc123",
      JSON.stringify(j)
    );
  }
  {
    const res = await callHandler(`/api/drive?folder=${FOLDER1}&recursive=1`);
    let j = null;
    try { j = JSON.parse(res.bodyText()); } catch {}
    ok("folder recursive includes subfolder", res.statusCode === 200 && j?.files?.length === 3 && j.files.some((f) => f.name.includes("003")), JSON.stringify(j));
  }
  {
    const res = await callHandler(`/api/drive?folder=bad!`);
    ok("folder bad id 400", res.statusCode === 400);
  }
  delete process.env.DRIVE_API_KEY;
}

/* ------------------------------------------------ client chunked download (integration) */
{
  const TOTAL = 25 * 1024 * 1024 + 777;
  const BIG = new Uint8Array(TOTAL);
  for (let i = 0; i < TOTAL; i++) BIG[i] = (i * 7) % 251;
  // Real comic magic: downloads are validated before caching now.
  BIG[0] = 0x50; BIG[1] = 0x4b; BIG[2] = 3; BIG[3] = 4;
  let fetchCalls = 0;
  globalThis.fetch = async (url, init) => {
    fetchCalls++;
    const u = String(url);
    if (u.includes("meta=1")) {
      return new Response(JSON.stringify({ size: TOTAL, name: "big.cbr" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const rangeH = init?.headers?.Range;
    const m = String(rangeH).match(/bytes=(\d+)-(\d+)/);
    const s = Number(m[1]), e = Number(m[2]);
    return new Response(BIG.subarray(s, e + 1), {
      status: 206,
      headers: {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${s}-${e}/${TOTAL}`,
        "content-length": String(e - s + 1),
      },
    });
  };
  let lastLoaded = 0, lastTotal = 0, progressCalls = 0;
  clearDriveMetaCache();
  const blob = await fetchDriveFile("testfileid1234567890abcde", "big.cbr", (loaded, total) => {
    progressCalls++;
    lastLoaded = loaded;
    lastTotal = total || 0;
  });
  ok("client chunked size", blob.size === TOTAL, `got ${blob.size}`);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bytesOk = buf.length === TOTAL;
  // Spot-check chunk boundaries + ends (full compare would be slow-ish but fine to sample densely)
  const probes = [4, 5, DRIVE_CHUNK_SIZE - 1, DRIVE_CHUNK_SIZE, DRIVE_CHUNK_SIZE * 2 + 5, TOTAL - 2, TOTAL - 1];
  for (const p of probes) bytesOk = bytesOk && buf[p] === (p * 7) % 251;
  ok("client chunked boundary bytes", bytesOk);
  ok("client chunked requests", fetchCalls === 1 + planChunks(TOTAL).length, `calls=${fetchCalls}`);
  ok("client chunked progress complete", lastLoaded === TOTAL && lastTotal === TOTAL && progressCalls >= 2);
}

/* ------------------------------------------------ direct-first download paths */
function comicBytes(n) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 7) % 251;
  b[0] = 0x50; b[1] = 0x4b; b[2] = 3; b[3] = 4; // PK zip magic
  return b;
}
async function blobMatches(blob, src, probes) {
  if (blob.size !== src.length) return false;
  const buf = new Uint8Array(await blob.arrayBuffer());
  return probes.every((idx) => buf[idx] === src[idx]);
}
const IDX = "directtestid1234567890abcde";

// Direct: Google ignores Range (200 full body) -> streamed whole, validated.
{
  const TOTAL = 3 * 1024 * 1024 + 321;
  const DATA = comicBytes(TOTAL);
  globalThis.fetch = async (url) => {
    if (String(url).includes("meta=1"))
      return new Response(JSON.stringify({ size: TOTAL, rangeSupported: false }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    return new Response(DATA, {
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-length": String(TOTAL) },
    });
  };
  clearDriveMetaCache();
  const blob = await fetchDriveFile(IDX, "stream.cbr");
  ok("direct 200-stream size+bytes", await blobMatches(blob, DATA, [4, 1000, TOTAL - 1]));
}

// Direct: HTML interstitial -> falls back to chunked /api/drive.
{
  const TOTAL = 9 * 1024 * 1024 + 7;
  const DATA = comicBytes(TOTAL);
  let apiHits = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("meta=1"))
      return new Response(JSON.stringify({ size: TOTAL, rangeSupported: true }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    if (u.includes("drive.usercontent.google.com"))
      return new Response("<html>confirm download</html>", {
        status: 200, headers: { "content-type": "text/html" },
      });
    apiHits++;
    const m = String(init?.headers?.Range || "").match(/bytes=(\d+)-(\d+)/);
    const s0 = Number(m[1]), e0 = Number(m[2]);
    return new Response(DATA.subarray(s0, e0 + 1), {
      status: 206,
      headers: {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${s0}-${e0}/${TOTAL}`,
        "content-length": String(e0 - s0 + 1),
      },
    });
  };
  clearDriveMetaCache();
  const blob = await fetchDriveFile(IDX, "fallback.cbr");
  ok("direct HTML -> proxy chunked bytes", apiHits > 0 && (await blobMatches(blob, DATA, [4, DRIVE_CHUNK_SIZE + 9, TOTAL - 1])));
}

// Direct: truncated stream (declared length > delivered) is rejected,
// never cached/returned — the proxy chunked path rescues the download.
{
  const TOTAL = 9 * 1024 * 1024 + 7;
  const DATA = comicBytes(TOTAL);
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("meta=1"))
      return new Response(JSON.stringify({ size: TOTAL, rangeSupported: true }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    if (u.includes("drive.usercontent.google.com"))
      return new Response(DATA.subarray(0, TOTAL - 5000), {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": String(TOTAL) },
      });
    const m = String(init?.headers?.Range || "").match(/bytes=(\d+)-(\d+)/);
    const s0 = Number(m[1]), e0 = Number(m[2]);
    return new Response(DATA.subarray(s0, e0 + 1), {
      status: 206,
      headers: {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${s0}-${e0}/${TOTAL}`,
        "content-length": String(e0 - s0 + 1),
      },
    });
  };
  clearDriveMetaCache();
  const blob = await fetchDriveFile(IDX, "truncated.cbr");
  ok("truncated direct rejected, proxy rescued", await blobMatches(blob, DATA, [4, TOTAL - 1]));
}

/* ------------------------------------------------ client folder helpers */
ok("folder ref: folders url", normalizeDriveFolderRef(`https://drive.google.com/drive/folders/${ID28}?usp=sharing`)?.id === ID28);
ok("folder ref: u/0 url", normalizeDriveFolderRef(`https://drive.google.com/drive/u/0/folders/${ID28}`)?.id === ID28);
ok("folder ref: bare id", normalizeDriveFolderRef(ID28)?.id === ID28);
ok("folder ref: file url rejected", normalizeDriveFolderRef(`https://drive.google.com/file/d/${ID28}/view`) === null);
ok("folder ref: embedded view + resourcekey", normalizeDriveFolderRef(`https://drive.google.com/embeddedfolderview?id=${ID28}&resourcekey=RK12345678`)?.resourceKey === "RK12345678");
{
  clearDriveMetaCache();
  globalThis.fetch = async (url) => {
    if (String(url).includes("folder=")) {
      return Response.json({
        files: [
          { id: "f1", name: "A 001.cbz", mimeType: "application/x-cbz", size: 111, md5Checksum: "m1" },
          { id: "f2", name: "notes.txt" },
          { bad: true },
        ],
      });
    }
    return new Response("no", { status: 500 });
  };
  const files = await fetchDriveFolder(`https://drive.google.com/drive/folders/${ID28}`, { recursive: true });
  ok("fetchDriveFolder parses + filters shape", files.length === 2 && files[0].size === 111 && files[0].md5Checksum === "m1", JSON.stringify(files));
}

globalThis.fetch = realFetch;
rmSync("tools/_drivetest", { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

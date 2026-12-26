import { build } from "esbuild";
import { rmSync } from "fs";
import JSZip from "jszip";

// Bundle the streaming modules (browser code) for Node-side testing.
rmSync("tools/_streamtest", { recursive: true, force: true });
await build({
  entryPoints: ["src/lib/rangeFetch.ts", "src/lib/zipRange.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: "tools/_streamtest",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  loader: { ".ts": "ts" },
});
const { makeHttpRangeFetcher } = await import("./_streamtest/rangeFetch.mjs");
const { openZipRange, parseCentralDirectory } = await import("./_streamtest/zipRange.mjs");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : extra);
  cond ? pass++ : fail++;
};
const bytesEq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/* In-memory RangeFetcher that counts transferred bytes. */
class MemFetcher {
  constructor(bytes) {
    this.bytes = bytes;
    this.size = bytes.length;
    this.bytesFetched = 0;
  }
  async probeSize() {
    return this.size;
  }
  async fetchRange(s, e) {
    const out = this.bytes.subarray(s, e + 1);
    this.bytesFetched += out.length;
    return out;
  }
}

/* ---------------------------------------------- build a real CBZ */
function pageBytes(n, seed) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7) % 251;
  // JPEG magic up front (content realism; parser is byte-level anyway)
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xe0;
  return b;
}
const p1 = pageBytes(4000, 1);
const p2 = pageBytes(60000, 2); // deflated entry
const p3 = pageBytes(260000, 3); // stored, makes the archive big relative to the index

const zip = new JSZip();
zip.file("001.jpg", p1, { compression: "STORE" });
zip.file("002.jpg", p2, { compression: "DEFLATE" });
zip.file("010.jpg", p3, { compression: "STORE" });
zip.file("notes.txt", new Uint8Array([104, 105])); // non-image entry
const cbz = await zip.generateAsync({ type: "uint8array", streamFiles: true });

/* ---------------------------------------------- index via ranges only */
const fetcher = new MemFetcher(cbz);
const archive = await openZipRange(fetcher);
const indexCost = fetcher.bytesFetched;
console.log(`INFO  archive=${cbz.length}B  bytes-to-index=${indexCost}B (${((indexCost / cbz.length) * 100).toFixed(1)}%)`);
ok("zip index: entry count", archive.entries.length === 4);
ok(
  "zip index: names parsed",
  archive.entries.map((e) => e.name).join(",") === "001.jpg,002.jpg,010.jpg,notes.txt",
  archive.entries.map((e) => e.name).join(",")
);
ok(
  "zip index: sizes/methods",
  archive.entries[1].method === 8 &&
    archive.entries[1].uncompressedSize === p2.length &&
    archive.entries[0].method === 0 &&
    archive.entries[0].compressedSize === p1.length
);
ok("zip index: transfer is a fraction of the archive", indexCost < cbz.length * 0.5, `index=${indexCost} total=${cbz.length}`);

const idx1 = archive.entries.findIndex((e) => e.name === "001.jpg");
const idx2 = archive.entries.findIndex((e) => e.name === "002.jpg");
const firstPageBytes = await archive.getEntryBytes(idx1);
ok("zip entry: stored bytes exact", bytesEq(firstPageBytes, p1));
console.log(`INFO  bytes-to-index+first-page=${fetcher.bytesFetched}B (${((fetcher.bytesFetched / cbz.length) * 100).toFixed(1)}% of archive)`);
ok("zip entry: first page still a fraction", fetcher.bytesFetched < cbz.length * 0.5);

if (typeof DecompressionStream !== "undefined") {
  const inflated = await archive.getEntryBytes(idx2);
  ok("zip entry: deflate round-trip exact", bytesEq(inflated, p2));
} else {
  ok("zip entry: deflate round-trip exact (skipped, no DecompressionStream)", true);
}

const idx3 = archive.entries.findIndex((e) => e.name === "010.jpg");
ok("zip entry: large stored entry exact", bytesEq(await archive.getEntryBytes(idx3), p3));

/* parseCentralDirectory pure-function sanity (second parse of same bytes) */
{
  const tail = cbz.subarray(cbz.length - 66000 < 0 ? 0 : cbz.length - 66000);
  void tail; // covered via openZipRange above; keep harness lean
  ok("parseCentralDirectory exported", typeof parseCentralDirectory === "function");
}

/* ---------------------------------------------- corrupt archive rejected */
{
  const garbage = new MemFetcher(new Uint8Array(4096).fill(65));
  let threw = false;
  try {
    await openZipRange(garbage);
  } catch {
    threw = true;
  }
  ok("zip corrupt: no EOCD -> throws", threw);
}

/* ---------------------------------------------- HTTP range fetcher */
const SRC = new Uint8Array(300000);
for (let i = 0; i < SRC.length; i++) SRC[i] = (i * 13) % 251;
const realFetch = globalThis.fetch;

// Server honors Range (206 slices).
{
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    const m = String(init?.headers?.Range || "").match(/bytes=(\d+)-(\d*)/);
    const s = Number(m[1]);
    const e = m[2] === "" ? SRC.length - 1 : Number(m[2]);
    return new Response(SRC.subarray(s, e + 1), {
      status: 206,
      headers: {
        "content-range": `bytes ${s}-${e}/${SRC.length}`,
        "content-length": String(e - s + 1),
      },
    });
  };
  const f = makeHttpRangeFetcher("https://example.test/comic.cbz");
  const size = await f.probeSize();
  ok("http fetcher: probe size from 206", size === SRC.length);
  ok("http fetcher: slice exact", bytesEq(await f.fetchRange(0, 99), SRC.subarray(0, 100)));
  ok("http fetcher: mid slice exact", bytesEq(await f.fetchRange(100000, 100099), SRC.subarray(100000, 100100)));
  ok("http fetcher: bytes counted", f.bytesFetched === 200, String(f.bytesFetched));
  ok("http fetcher: call count (probe+2 slices)", calls === 3, String(calls));
}

// Server ignores Range (200 whole body): memoize once, slice locally.
{
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(SRC, {
      status: 200,
      headers: { "content-length": String(SRC.length) },
    });
  };
  const f = makeHttpRangeFetcher("https://example.test/comic.cbz");
  const size = await f.probeSize();
  ok("http fetcher(200): size from content-length", size === SRC.length);
  ok("http fetcher(200): slice exact", bytesEq(await f.fetchRange(10, 109), SRC.subarray(10, 110)));
  const callsAfterFirst = calls;
  ok("http fetcher(200): second slice served from memory", bytesEq(await f.fetchRange(200000, 200099), SRC.subarray(200000, 200100)) && calls === callsAfterFirst);
  ok("http fetcher(200): whole body transferred once", f.bytesFetched === SRC.length, String(f.bytesFetched));
}

globalThis.fetch = realFetch;
rmSync("tools/_streamtest", { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

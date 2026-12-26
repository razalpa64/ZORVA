import { build } from "esbuild";
import { rmSync, mkdirSync, writeFileSync } from "fs";

// Stub the browser-heavy modules bulkImport imports for I/O paths; the
// pure parsers/scores under test never call them.
mkdirSync("tools/_bulkstubs", { recursive: true });
writeFileSync("tools/_bulkstubs/pdf.mjs", "export async function probePdfUrl(){ throw new Error('stub'); }\n");
writeFileSync("tools/_bulkstubs/archive.mjs", "export async function decodeToCanvas(){ throw new Error('stub'); }\nexport async function docFromZipArchive(){ throw new Error('stub'); }\n");
writeFileSync("tools/_bulkstubs/driveOpen.mjs", "export async function openDriveComic(){ throw new Error('stub'); }\n");

rmSync("tools/_bulktest", { recursive: true, force: true });
await build({
  entryPoints: ["src/lib/bulkImport.ts", "src/lib/coverExtract.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: "tools/_bulktest",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  loader: { ".ts": "ts" },
  define: { "import.meta.env": "{}" },
  plugins: [
    {
      name: "stubs",
      setup(b) {
        const map = {
          "./pdf": "pdf.mjs",
          "./archive": "archive.mjs",
          "./driveOpen": "driveOpen.mjs",
        };
        b.onResolve({ filter: /^\.\/(pdf|archive|driveOpen)$/ }, (args) => ({
          path: `${process.cwd()}/tools/_bulkstubs/${map[args.path]}`,
        }));
      },
    },
  ],
});
const bulk = await import("./_bulktest/bulkImport.mjs");
const cover = await import("./_bulktest/coverExtract.mjs");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : extra);
  cond ? pass++ : fail++;
};

/* ------------------------------------------------ filename parsing */
const cases = [
  // [filename, issueNumber, checks]
  ["Secret Wars 2015 001.cbz", "1", { year: 2015, cleanTitle: "Secret Wars 2015", confidence: "high" }],
  ["Secret Wars 2015 002.cbz", "2", { year: 2015 }],
  ["Secret Wars 003.pdf", "3", { year: null }],
  ["Secret Wars #001.cbz", "1", { confidence: "high" }],
  ["SW_001.cbz", "1", { cleanTitle: "SW" }],
  ["Secret_Wars_01.cbz", "1", {}],
  ["Secret Wars Vol 1 Issue 1.cbz", "1", { volumeHint: "1", cleanTitle: "Secret Wars" }],
  ["Amazing Spider-Man Annual 1 (2019).cbz", "Annual 1", { kind: "annual" }],
  ["Batman One-Shot.cbz", "One-Shot", { kind: "oneshot" }],
  ["Series Giant-Size 1.cbr", "Giant-Size 1", { kind: "giant" }],
  ["Series 2015.cbz", null, { year: 2015, confidence: "low" }],
  ["Series.cbz", null, { confidence: "low" }],
  ["Series 1 Variant.cbz", "1 Variant", {}],
  ["Series v2 004.cbz", "4", { volumeHint: "2" }],
];
for (const [name, expectedNum, checks] of cases) {
  const p = bulk.parseComicFilename(name);
  let good = p.issueNumber === expectedNum;
  for (const [k, v] of Object.entries(checks)) good = good && p[k] === v;
  ok(`parse "${name}" -> ${expectedNum}`, good, JSON.stringify(p));
}

/* ------------------------------------------------ ordering */
ok("order: 2 < 10 numeric", bulk.compareIssueLabels("2", "10") < 0);
ok("order: annual after numerics", bulk.compareIssueLabels("Annual 1", "10") > 0);
ok("order: variant after base", bulk.compareIssueLabels("1", "1 Variant") < 0);
ok("order: prologue first", bulk.compareIssueLabels("Prologue #1", "1") < 0);
ok("order: epilogue last-ish", bulk.compareIssueLabels("Epilogue #1", "Annual 1") > 0);

/* ------------------------------------------------ ComicInfo.xml */
{
  const xml = `<?xml version="1.0"?>
<ComicInfo><Series>Secret Wars</Series><Title>Battleworld</Title><Number>3</Number><Volume>2</Volume><Count>9</Count><Year>2015</Year><Month>7</Month><Day>15</Day><Writer>Hickman, Jonathan</Writer><Penciller>Esad Ribic</Penciller><Characters>Doctor Doom, Reed Richards</Characters><Genre>Superhero, Event</Genre><StoryArc>Battleworld &amp; Beyond</StoryArc></ComicInfo>`;
  const ci = bulk.parseComicInfoXml(xml);
  ok("comicinfo: series/number", ci.series === "Secret Wars" && ci.number === "3");
  ok("comicinfo: date parts", ci.year === 2015 && ci.month === 7 && ci.day === 15);
  ok("comicinfo: lists split", ci.characters.length === 2 && ci.characters[0] === "Doctor Doom" && ci.genres.join("/") === "Superhero/Event");
  ok("comicinfo: entity decoded", ci.storyArc === "Battleworld & Beyond", ci.storyArc);
  ok("comicinfo: creators", ci.writers[0] === "Hickman" && ci.pencillers[0] === "Esad Ribic");
}

/* ------------------------------------------------ cover scoring */
function pixels(w, h, painter) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const [r, g, b] = painter(x, y);
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}
const W = 48, H = 72;
const blank = pixels(W, H, () => [255, 255, 255]);
const colorful = pixels(W, H, (x, y) => [(x * 37 + y * 11) % 256, (x * 17 + y * 29) % 256, (x * 53 + y * 7) % 256]);
const solidBlack = pixels(W, H, () => [10, 10, 10]);
const credits = pixels(W, H, (x, y) => (x < 10 && y < 20 ? [20, 20, 20] : [255, 255, 255]));

ok("score: blank page ~0", cover.scoreCoverPixels(blank) < 0.05, String(cover.scoreCoverPixels(blank)));
ok("score: colorful cover high", cover.scoreCoverPixels(colorful) > 0.6, String(cover.scoreCoverPixels(colorful)));
ok("score: solid black low", cover.scoreCoverPixels(solidBlack) < 0.35, String(cover.scoreCoverPixels(solidBlack)));
ok("score: credits page low", cover.scoreCoverPixels(credits) < 0.25, String(cover.scoreCoverPixels(credits)));
ok("aspect: portrait full", cover.coverAspectScore(800, 1200) === 1);
ok("aspect: spread low", cover.coverAspectScore(1600, 1200) === 0.2);

/* pickCoverFromDoc with a fake document + sampler */
function fakeDoc(pages) {
  return {
    pageCount: pages.length,
    getPage: async (i) => pages[i],
    dispose() {},
  };
}
function fakePage(tag, sampled, w = 800, h = 1200) {
  return { canvas: { tag }, width: w, height: h };
}
{
  const byTag = { blank, colorful, credits };
  const sampler = (page) => byTag[page.canvas.tag];
  const doc = fakeDoc([fakePage("blank", blank), fakePage("colorful", colorful), fakePage("credits", credits)]);
  const pick = await cover.pickCoverFromDoc(doc, { sampler });
  ok("pick: skips blank opening page", pick.pageIndex === 1, JSON.stringify(pick.scores));
  ok("pick: later-page pick needs review", pick.confidence === "review");

  const doc2 = fakeDoc([fakePage("colorful", colorful), fakePage("blank", blank)]);
  const pick2 = await cover.pickCoverFromDoc(doc2, { sampler });
  ok("pick: page-0 cover confident", pick2.pageIndex === 0 && pick2.confidence === "high", JSON.stringify(pick2.scores));
}

/* ------------------------------------------------ format detection */
ok("format: pdf name", bulk.detectBulkFormat({ name: "a.pdf" }) === "pdf");
ok("format: cbz mime", bulk.detectBulkFormat({ name: "a.bin", mimeType: "application/x-cbz" }) === "cbz");
ok("format: cbr ext", bulk.detectBulkFormat({ name: "a.cbr" }) === "cbr");
ok("format: unknown", bulk.detectBulkFormat({ name: "a.txt" }) === "unknown");

rmSync("tools/_bulktest", { recursive: true, force: true });
rmSync("tools/_bulkstubs", { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

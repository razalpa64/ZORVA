import { build } from "esbuild";
import { rmSync } from "fs";

rmSync("tools/_kwtest", { recursive: true, force: true });
await build({
  entryPoints: ["src/lib/keywords.ts", "src/lib/search.ts", "src/lib/store.ts", "src/lib/data.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: "tools/_kwtest",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  loader: { ".ts": "ts" },
  define: { "import.meta.env": "{}" },
});
const kw = await import("./_kwtest/keywords.mjs");
const search = await import("./_kwtest/search.mjs");
const store = await import("./_kwtest/store.mjs");
const data = await import("./_kwtest/data.mjs");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : extra);
  cond ? pass++ : fail++;
};

/* ------------------------------------------------ slugify + dedupe */
ok("slug basic", kw.slugifyKeyword("Doctor Doom") === "doctor-doom");
ok("slug punctuation", kw.slugifyKeyword("Spider-Man: No Way Home!") === "spider-man-no-way-home");
ok("slug ampersand", kw.slugifyKeyword("Tom & Jerry") === "tom-and-jerry");
ok("slug accents", kw.slugifyKeyword("Café") === "cafe");
{
  const d = kw.dedupeKeywords(["Doctor Doom", "doctor  doom", "DOCTOR DOOM", "", "  Battleworld ", "battleworld"]);
  ok("dedupe by slug", JSON.stringify(d) === JSON.stringify(["Doctor Doom", "Battleworld"]), JSON.stringify(d));
}

/* ------------------------------------------------ smart generation */
{
  const t = kw.generateTitleKeywords({
    name: "Secret Wars",
    altTitle: "SW",
    publisherName: "Marvel",
    franchiseName: "Marvel Universe",
    genreNames: ["Superhero"],
    characterNames: ["Doctor Doom"],
    creatorNames: ["Jonathan Hickman"],
  });
  ok("title kw core", t.includes("Secret Wars") && t.includes("Marvel") && t.includes("Superhero"));
  ok("title kw people", t.includes("Doctor Doom") && t.includes("Jonathan Hickman"));
  ok("title kw alt", t.includes("SW"));
}
{
  const s = kw.generateSeriesKeywords({
    titleName: "Secret Wars",
    seriesName: "Secret Wars (2015)",
    startYear: 2015,
    endYear: 2016,
    publisherName: "Marvel",
    format: "limited",
  });
  ok(
    "series kw year phrase (slug)",
    s.some((k) => kw.slugifyKeyword(k) === "secret-wars-2015") && s.includes("2015"),
    JSON.stringify(s)
  );
  ok("series kw format", s.includes("limited"));
}
{
  const i = kw.generateIssueKeywords({
    titleName: "Secret Wars",
    seriesName: "Secret Wars (2015)",
    startYear: 2015,
    volumeName: "Volume 1",
    issueNumber: "3",
    issueTitle: "The Doomisson",
    creatorNames: ["Jonathan Hickman"],
    storyArcs: ["Battleworld"],
  });
  ok("issue kw hash form", i.includes("Secret Wars #3"));
  ok("issue kw plain form (slug)", i.some((k) => kw.slugifyKeyword(k) === "secret-wars-3"), JSON.stringify(i));
  ok("issue kw arc+title", i.includes("Battleworld") && i.includes("The Doomisson"));
}

/* ------------------------------------------------ normalize legacy catalog */
{
  const legacy = {
    genres: [{ id: "g1", name: "Superhero" }],
    publishers: [{ id: "p1", name: "Marvel" }],
    franchises: [],
    coverAssets: [],
    titles: [{
      id: "t1", slug: "secret-wars", name: "Secret Wars", description: "", synopsis: "",
      franchiseId: null, primaryPublisherId: "p1", coverAssetId: null,
      status: "published", featured: false, genreIds: ["g1"],
    }],
    series: [{
      id: "s1", titleId: "t1", name: "Secret Wars (2015)", volumeNumber: "1",
      startYear: 2015, endYear: 2016, publisherId: null, format: "limited",
      description: "", coverAssetId: null, status: "published", sortOrder: 0,
    }],
    issues: [{
      id: "i1", seriesId: "s1", issueNumber: "1", issueTitle: "", publicationDate: null,
      displayOrder: 1, description: "", pageCount: 32, coverAssetId: null,
      status: "published", genreIds: [], creatorNames: [],
      volumeId: "vol-missing",
      fileAsset: null,
    }],
  };
  const n = store.normalizeCatalog(legacy);
  ok("normalize publisher slug", n.publishers[0].slug === "marvel" && n.publishers[0].description === "");
  ok("normalize title defaults", n.titles[0].altTitle === "" && n.titles[0].language === "en" && Array.isArray(n.titles[0].keywords));
  ok("normalize dangling volume dropped", n.issues[0].volumeId === null);
  ok("normalize arrays exist", Array.isArray(n.volumes) && Array.isArray(n.keywords) && Array.isArray(n.issues[0].storyArcs));
  ok("normalize keeps records", n.titles.length === 1 && n.series.length === 1 && n.issues.length === 1);
}

/* ------------------------------------------------ fixtures */
const P = { id: "p1", slug: "marvel", name: "Marvel", description: "" };
const SW = {
  id: "t1", slug: "secret-wars", name: "Secret Wars", altTitle: "", description: "The multiverse ends",
  synopsis: "", franchiseId: null, primaryPublisherId: "p1", coverAssetId: null,
  bannerUrl: null, language: "en", status: "published", featured: true, sortOrder: 0,
  genreIds: ["g1"], keywords: ["Secret Wars", "Marvel", "Battleworld", "Jonathan Hickman"],
  characterNames: ["Doctor Doom"], creatorNames: ["Jonathan Hickman"],
};
const AV = { ...SW, id: "t2", slug: "avengers", name: "Avengers", status: "draft" };
const SW84 = {
  id: "s84", titleId: "t1", name: "Secret Wars (1984)", volumeNumber: null, startYear: 1984,
  endYear: 1985, publisherId: null, imprint: "", format: "limited", description: "",
  coverAssetId: null, status: "published", sortOrder: 0, keywords: ["Secret Wars 1984"],
};
const SW15 = { ...SW84, id: "s15", name: "Secret Wars (2015)", startYear: 2015, endYear: 2016, sortOrder: 1, keywords: ["Secret Wars 2015"] };
const V15 = {
  id: "v15-1", seriesId: "s15", name: "Volume 1", volumeNumber: "1", description: "",
  coverAssetId: null, status: "published", sortOrder: 1, keywords: [],
};
const mkIssue = (id, seriesId, volumeId, num, title, extra = {}) => ({
  id, seriesId, volumeId, issueNumber: num, issueTitle: title, publicationDate: null,
  displayOrder: Number(num) || 0, description: "", pageCount: 32, coverAssetId: null,
  status: "published", genreIds: [], keywords: [], characterNames: [], creatorNames: [],
  storyArcs: [], fileAsset: null, ...extra,
});
const I15_1 = mkIssue("i15-1", "s15", "v15-1", "1", "The Last Days");
const I15_3 = mkIssue("i15-3", "s15", "v15-1", "3", "The Doomisson", { keywords: ["Secret Wars #3", "Battleworld"] });
const I84_1 = mkIssue("i84-1", "s84", null, "1", "Siege");
const catalog = {
  genres: [{ id: "g1", name: "Superhero" }],
  publishers: [P],
  franchises: [],
  keywords: [],
  titles: [SW, AV],
  series: [SW84, SW15],
  volumes: [V15],
  issues: [I15_1, I15_3, I84_1],
};

/* ------------------------------------------------ hierarchy helpers */
ok("volumes for series", data.getVolumesForSeries(catalog, "s15").length === 1);
ok("issues for volume", data.getIssuesForVolume(catalog, "v15-1").length === 2);
ok("direct issues 1984", data.getDirectIssuesForSeries(catalog, "s84").length === 1);
ok("counts", data.countIssuesForSeries(catalog, "s15") === 2 && data.countIssuesForVolume(catalog, "v15-1") === 2);
ok("titles for publisher", data.getTitlesForPublisher(catalog, "p1").length === 2);
ok("publisher fallback to title", data.getPublisherForSeries(catalog, SW15)?.id === "p1");
ok("title for series", data.getTitleForSeries(catalog, "s15")?.id === "t1");

/* ------------------------------------------------ search ranking */
{
  const r = search.searchCatalog(catalog, "secret wars");
  ok("search exact title first", r.titles[0]?.title.id === "t1" && r.titles[0].score >= 100, JSON.stringify(r.titles[0]));
}
{
  const r = search.searchCatalog(catalog, "secret wars 2015");
  ok("search run+year top run", r.series[0]?.series.id === "s15", JSON.stringify(r.series.map((s) => s.series.id)));
}
{
  const r = search.searchCatalog(catalog, "secret wars #3");
  ok("search issue #3 lands on issue", r.issues[0]?.issue.id === "i15-3", JSON.stringify(r.issues.map((i) => i.issue.id)));
}
{
  const r = search.searchCatalog(catalog, "battleworld");
  ok("search keyword finds issue+title", r.issues.some((i) => i.issue.id === "i15-3") && r.titles.some((t) => t.title.id === "t1"));
}
{
  const r = search.searchCatalog(catalog, "hickman");
  ok("search creator keyword", r.titles.some((t) => t.title.id === "t1"));
}
{
  const r = search.searchCatalog(catalog, "avengers");
  ok("search publishedOnly excludes draft", r.titles.length === 0);
  const all = search.searchCatalog(catalog, "avengers", { publishedOnly: false });
  ok("search all includes draft", all.titles.some((t) => t.title.id === "t2"));
}
{
  const r = search.searchCatalog(catalog, "marvel");
  ok("search publisher name", r.titles.some((t) => t.title.id === "t1"));
}
{
  const parsed = search.parseIssueQuery("secret wars 2015");
  ok("parseIssueQuery keeps year", parsed.issueNumber === null && parsed.base === "secret wars 2015");
  const p2 = search.parseIssueQuery("secret wars #3");
  ok("parseIssueQuery hash", p2.issueNumber === "3" && p2.base === "secret wars");
}
{
  const usage = kw.keywordUsageCounts([[SW], [SW15], [], [I15_3]]);
  ok("usage counts", usage.get("Battleworld") === 2 && usage.get("Secret Wars #3") === 1);
}

rmSync("tools/_kwtest", { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

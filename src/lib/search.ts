/**
 * Hierarchy-aware catalog search (pure functions over the catalog).
 *
 * Ranking understands the nesting Publisher → Title → Run → Volume →
 * Issue: an exact main-title match outranks a run, a run outranks its
 * issues, and queries like "secret wars 2015 #3" land on the exact
 * issue. Keywords, alt titles, creators, characters, genres and
 * publisher names all participate. Nothing is fabricated — every hit
 * is a real catalog record, and published-only filtering is applied
 * by callers via the `publishedOnly` flag.
 */

import type { Catalog } from "./data";
import type { IssueDef, SeriesDef, TitleDef } from "./store";
import { slugifyKeyword } from "./keywords";

export interface TitleHit {
  title: TitleDef;
  score: number;
}
export interface SeriesHit {
  series: SeriesDef;
  title: TitleDef | null;
  score: number;
}
export interface IssueHit {
  issue: IssueDef;
  series: SeriesDef | null;
  title: TitleDef | null;
  score: number;
}
export interface CatalogSearchResults {
  titles: TitleHit[];
  series: SeriesHit[];
  issues: IssueHit[];
}

const norm = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim();
const tokenize = (q: string) => norm(q).split(/[^a-z0-9#]+/).filter(Boolean);

/** Parse "secret wars 2015 #3" / "secret wars #3" / "secret wars 3" into a base query + issue number. */
export function parseIssueQuery(raw: string): { base: string; issueNumber: string | null } {
  const q = raw.trim();
  const m = q.match(/^(.*?)\s*#\s*([0-9A-Za-z][0-9A-Za-z.\-]*)\s*$/);
  if (m && m[1].trim()) return { base: m[1].trim(), issueNumber: m[2] };
  const m2 = q.match(/^(.*?)\s+(\d{1,4})\s*$/);
  if (m2 && m2[1].trim() && !/^(19|20)\d\d$/.test(m2[2])) {
    // trailing plain number: treat as issue number only when the base
    // alone doesn't already look like a finished query with a year.
    return { base: m2[1].trim(), issueNumber: m2[2] };
  }
  return { base: q, issueNumber: null };
}

function scoreText(query: string, value: string, weights: { exact: number; starts: number; contains: number }): number {
  const q = norm(query);
  const v = norm(value);
  if (!q || !v) return 0;
  if (v === q) return weights.exact;
  if (v.startsWith(q)) return weights.starts;
  if (v.includes(q)) return weights.contains;
  return 0;
}

function scoreKeywords(query: string, keywords: string[]): number {
  const q = norm(query);
  let best = 0;
  for (const k of keywords) {
    best = Math.max(best, scoreText(q, k, { exact: 70, starts: 48, contains: 36 }));
  }
  // Token-wise fallback: every query token appears somewhere in the keywords.
  const toks = tokenize(query);
  if (toks.length > 1) {
    const joined = keywords.map(norm).join(" ");
    if (toks.every((t) => joined.includes(t))) best = Math.max(best, 34);
  }
  return best;
}

export function scoreTitle(catalog: Catalog, title: TitleDef, query: string): number {
  let s = 0;
  s = Math.max(s, scoreText(query, title.name, { exact: 100, starts: 82, contains: 62 }));
  if (title.altTitle) s = Math.max(s, scoreText(query, title.altTitle, { exact: 86, starts: 68, contains: 52 }));
  s = Math.max(s, scoreKeywords(query, title.keywords));
  for (const name of [...title.characterNames, ...title.creatorNames]) {
    s = Math.max(s, scoreText(query, name, { exact: 66, starts: 50, contains: 38 }));
  }
  const publisher = catalog.publishers.find((p) => p.id === title.primaryPublisherId);
  if (publisher) s = Math.max(s, scoreText(query, publisher.name, { exact: 58, starts: 44, contains: 34 }));
  const genreNames = title.genreIds
    .map((id) => catalog.genres.find((g) => g.id === id)?.name)
    .filter(Boolean) as string[];
  for (const g of genreNames) s = Math.max(s, scoreText(query, g, { exact: 54, starts: 42, contains: 32 }));
  if (title.description) s = Math.max(s, scoreText(query, title.description, { exact: 0, starts: 0, contains: 18 }));
  if (title.synopsis) s = Math.max(s, scoreText(query, title.synopsis, { exact: 0, starts: 0, contains: 14 }));
  return s;
}

export function scoreSeries(catalog: Catalog, series: SeriesDef, query: string): number {
  const title = catalog.titles.find((t) => t.id === series.titleId) || null;
  let s = 0;
  s = Math.max(s, scoreText(query, series.name, { exact: 88, starts: 72, contains: 54 }));
  s = Math.max(s, scoreKeywords(query, series.keywords));
  if (series.startYear && norm(query).includes(String(series.startYear))) {
    s = Math.max(s, scoreText(query, `${series.name} ${series.startYear}`, { exact: 92, starts: 76, contains: 58 }));
    s = Math.max(s, scoreText(query, `${title?.name || ""} ${series.startYear}`, { exact: 90, starts: 74, contains: 56 }));
  }
  if (title) s = Math.max(s, scoreTitle(catalog, title, query) - 18);
  return s;
}

export function scoreIssue(catalog: Catalog, issue: IssueDef, query: string): number {
  const series = catalog.series.find((s) => s.id === issue.seriesId) || null;
  const title = series ? catalog.titles.find((t) => t.id === series.titleId) || null : null;
  let s = 0;
  s = Math.max(s, scoreKeywords(query, issue.keywords));
  if (issue.issueTitle) s = Math.max(s, scoreText(query, issue.issueTitle, { exact: 72, starts: 56, contains: 42 }));
  for (const name of [...issue.creatorNames, ...issue.characterNames, ...issue.storyArcs]) {
    s = Math.max(s, scoreText(query, name, { exact: 62, starts: 48, contains: 36 }));
  }
  const parsed = parseIssueQuery(query);
  if (parsed.issueNumber && norm(issue.issueNumber) === norm(parsed.issueNumber)) {
    const baseScore = parsed.base ? Math.max(scoreSeries(catalog, series!, parsed.base), title ? scoreTitle(catalog, title, parsed.base) - 10 : 0) : 40;
    s = Math.max(s, 60 + baseScore);
  }
  if (series) s = Math.max(s, scoreSeries(catalog, series, query) - 22);
  return s;
}

export function searchCatalog(
  catalog: Catalog,
  rawQuery: string,
  opts: { publishedOnly?: boolean; limit?: number } = {}
): CatalogSearchResults {
  const publishedOnly = opts.publishedOnly ?? true;
  const limit = opts.limit ?? 24;
  const query = rawQuery.trim();
  if (!query) return { titles: [], series: [], issues: [] };
  const titleVisible = (t: TitleDef) => !publishedOnly || t.status === "published";
  const seriesVisible = (s: SeriesDef) => {
    if (publishedOnly && s.status !== "published") return false;
    const t = catalog.titles.find((x) => x.id === s.titleId);
    return !publishedOnly || !t || t.status === "published";
  };
  const issueVisible = (i: IssueDef) => {
    if (publishedOnly && i.status !== "published") return false;
    const s = catalog.series.find((x) => x.id === i.seriesId);
    if (!s) return false;
    if (publishedOnly && s.status !== "published") return false;
    const t = catalog.titles.find((x) => x.id === s.titleId);
    return !publishedOnly || !t || t.status === "published";
  };

  const titles = catalog.titles
    .filter(titleVisible)
    .map((title) => ({ title, score: scoreTitle(catalog, title, query) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.title.name.localeCompare(b.title.name))
    .slice(0, limit);

  const series = catalog.series
    .filter(seriesVisible)
    .map((s) => ({
      series: s,
      title: catalog.titles.find((t) => t.id === s.titleId) || null,
      score: scoreSeries(catalog, s, query),
    }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.series.name.localeCompare(b.series.name))
    .slice(0, limit);

  const issues = catalog.issues
    .filter(issueVisible)
    .map((issue) => {
      const s = catalog.series.find((x) => x.id === issue.seriesId) || null;
      return {
        issue,
        series: s,
        title: s ? catalog.titles.find((t) => t.id === s.titleId) || null : null,
        score: scoreIssue(catalog, issue, query),
      };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.issue.displayOrder - b.issue.displayOrder)
    .slice(0, limit);

  return { titles, series, issues };
}

/** Does this title match the query at all? (Library genre+search filtering.) */
export function titleMatchesQuery(catalog: Catalog, title: TitleDef, query: string): boolean {
  return scoreTitle(catalog, title, query) > 0;
}

export { slugifyKeyword };

/**
 * Smart keyword generation + normalization.
 *
 * Keywords are the discovery backbone: every title/run/volume/issue
 * gets keywords from its own metadata (names, years, publisher,
 * genres, creators, characters) so public search finds content the
 * way readers actually type it — "secret wars 2015", "secret wars #3",
 * "hickman", "battleworld". Admins can add/remove freely; generation
 * only ever *suggests*, and dedupe is by slug so "Doctor Doom" and
 * "doctor doom" can never become two keywords.
 */

export function slugifyKeyword(v: string): string {
  return v
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Display form: trimmed, single-spaced, original casing kept. */
export function normalizeKeywordName(v: string): string {
  return v.trim().replace(/\s+/g, " ");
}

/** Dedupe by slug, drop empties, cap length. Preserves first-seen display form. */
export function dedupeKeywords(names: string[], cap = 40): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = normalizeKeywordName(raw || "");
    if (!name) continue;
    const slug = slugifyKeyword(name);
    if (!slug || seen.has(slug)) continue;
    seen.set(slug, name.length > 60 ? name.slice(0, 60) : name);
    if (seen.size >= cap) break;
  }
  return [...seen.values()];
}

const pushIf = (out: string[], v: string | null | undefined) => {
  if (v && v.trim()) out.push(v.trim());
};

export interface TitleKeywordInput {
  name: string;
  altTitle?: string | null;
  publisherName?: string | null;
  franchiseName?: string | null;
  genreNames?: string[];
  characterNames?: string[];
  creatorNames?: string[];
  extra?: string[];
}

export function generateTitleKeywords(t: TitleKeywordInput): string[] {
  const out: string[] = [];
  pushIf(out, t.name);
  pushIf(out, t.altTitle || undefined);
  pushIf(out, t.publisherName || undefined);
  pushIf(out, t.franchiseName || undefined);
  (t.genreNames || []).forEach((g) => pushIf(out, g));
  (t.characterNames || []).forEach((c) => pushIf(out, c));
  (t.creatorNames || []).forEach((c) => pushIf(out, c));
  (t.extra || []).forEach((c) => pushIf(out, c));
  return dedupeKeywords(out);
}

export interface SeriesKeywordInput {
  titleName: string;
  seriesName: string;
  startYear?: number | null;
  endYear?: number | null;
  publisherName?: string | null;
  imprint?: string | null;
  format?: string | null;
  genreNames?: string[];
  creatorNames?: string[];
  characterNames?: string[];
}

export function generateSeriesKeywords(s: SeriesKeywordInput): string[] {
  const out: string[] = [];
  pushIf(out, s.seriesName);
  pushIf(out, s.titleName);
  if (s.startYear) {
    pushIf(out, `${s.titleName} ${s.startYear}`);
    pushIf(out, `${s.seriesName} ${s.startYear}`);
    pushIf(out, String(s.startYear));
  }
  if (s.endYear && s.endYear !== s.startYear) pushIf(out, String(s.endYear));
  pushIf(out, s.publisherName || undefined);
  pushIf(out, s.imprint || undefined);
  if (s.format && s.format !== "ongoing") pushIf(out, s.format.replace(/_/g, " "));
  (s.genreNames || []).forEach((g) => pushIf(out, g));
  (s.creatorNames || []).forEach((c) => pushIf(out, c));
  (s.characterNames || []).forEach((c) => pushIf(out, c));
  return dedupeKeywords(out);
}

export interface IssueKeywordInput {
  titleName: string;
  seriesName: string;
  startYear?: number | null;
  volumeName?: string | null;
  issueNumber: string;
  issueTitle?: string | null;
  creatorNames?: string[];
  characterNames?: string[];
  genreNames?: string[];
  storyArcs?: string[];
}

export function generateIssueKeywords(i: IssueKeywordInput): string[] {
  const out: string[] = [];
  const num = (i.issueNumber || "").trim();
  pushIf(out, i.titleName);
  if (num) {
    pushIf(out, `${i.titleName} #${num}`);
    pushIf(out, `${i.titleName} ${num}`);
    pushIf(out, `${i.seriesName} #${num}`);
    pushIf(out, `#${num}`);
  }
  if (i.startYear) {
    pushIf(out, `${i.titleName} ${i.startYear}`);
    if (num) pushIf(out, `${i.titleName} ${i.startYear} #${num}`);
  }
  pushIf(out, i.issueTitle || undefined);
  pushIf(out, i.volumeName || undefined);
  (i.storyArcs || []).forEach((a) => pushIf(out, a));
  (i.creatorNames || []).forEach((c) => pushIf(out, c));
  (i.characterNames || []).forEach((c) => pushIf(out, c));
  (i.genreNames || []).forEach((g) => pushIf(out, g));
  return dedupeKeywords(out);
}

/** Usage counts across every entity's keyword list (for the keyword manager). */
export function keywordUsageCounts(
  entities: { keywords: string[] }[][]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const list of entities) {
    for (const e of list) {
      for (const name of dedupeKeywords(e.keywords || [])) {
        counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
  }
  return counts;
}

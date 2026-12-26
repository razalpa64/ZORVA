/**
 * Bulk Drive import analysis: filename parsing, ComicInfo.xml
 * extraction, per-format cover extraction, and keyword suggestion —
 * everything the admin reviews before one-click import.
 *
 * Evidence rules (accuracy over magic):
 *   - Embedded metadata wins: ComicInfo.xml (CBZ) > PDF metadata >
 *     filename patterns. Disagreements are flagged as warnings.
 *   - No OCR and no invented data: keywords come only from verified
 *     fields (embedded metadata, file name, chosen destination,
 *     catalog generators). Nothing is extracted from page artwork
 *     beyond cover scoring.
 *   - Ambiguous issue numbers are left blank for the administrator
 *     instead of guessed.
 */

import { ComicDocument } from "./comicSource";
import { directDriveUrl, type DriveFolderFile } from "./drive";
import { openDriveComic } from "./driveOpen";
import { probePdfUrl } from "./pdf";
import { makeHttpRangeFetcher } from "./rangeFetch";
import { openZipRange } from "./zipRange";
import { decodeToCanvas, docFromZipArchive } from "./archive";
import { pickCoverFromDoc, canvasToCoverBlob } from "./coverExtract";
import { dedupeKeywords, generateIssueKeywords } from "./keywords";

/* ------------------------------------------------------------------ */
/* Filename parsing                                                    */
/* ------------------------------------------------------------------ */

export type BulkIssueKind =
  | "issue"
  | "annual"
  | "special"
  | "oneshot"
  | "prologue"
  | "epilogue"
  | "giant"
  | "variant";

export interface ParsedFilename {
  issueNumber: string | null;
  kind: BulkIssueKind;
  volumeHint: string | null;
  year: number | null;
  confidence: "high" | "medium" | "low";
  cleanTitle: string;
}

const KIND_WORDS: Array<{ kind: BulkIssueKind; words: string[] }> = [
  { kind: "annual", words: ["annual"] },
  { kind: "oneshot", words: ["one-shot", "oneshot", "one"] },
  { kind: "giant", words: ["giant-size", "giantsize", "giant"] },
  { kind: "prologue", words: ["prologue"] },
  { kind: "epilogue", words: ["epilogue"] },
  { kind: "special", words: ["special"] },
];

function numericTokenValue(tok: string): number | null {
  const cleaned = tok.replace(/[()[\]{}]/g, "");
  if (!/^\d{1,5}$/.test(cleaned)) return null;
  return parseInt(cleaned, 10);
}

function isYearLike(tok: string, value: number): boolean {
  return /^\d{4}$/.test(tok.replace(/[()[\]{}]/g, "")) && value >= 1930 && value <= 2029;
}

/**
 * Parse a comic filename into issue suggestions.
 * Handles: "Secret Wars 2015 001", "Secret Wars #001", "SW_001",
 * "Secret_Wars_01", "Secret Wars Vol 1 Issue 1", specials/annuals.
 */
export function parseComicFilename(rawName: string): ParsedFilename {
  let s = rawName.replace(/\.(pdf|cbz|cbr|rar|zip|epub)$/i, "");
  s = s.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const tokens = s.split(" ").filter(Boolean);
  const removed = new Array<boolean>(tokens.length).fill(false);

  // Volume: "Vol 1" / "Volume 01" / standalone "v1"
  let volumeHint: string | null = null;
  for (let i = 0; i < tokens.length; i++) {
    if (/^vol(?:ume)?\.?$/i.test(tokens[i]) && i + 1 < tokens.length) {
      const v = numericTokenValue(tokens[i + 1]);
      if (v !== null) {
        volumeHint = String(v);
        removed[i] = removed[i + 1] = true;
        break;
      }
    }
    const m = tokens[i].match(/^v(\d{1,3})$/i);
    if (m) {
      volumeHint = String(parseInt(m[1], 10));
      removed[i] = true;
      break;
    }
  }

  // Kind phrases (multi-word handled via joined check for one shot / giant size)
  let kind: BulkIssueKind = "issue";
  let variant = false;
  const lower = tokens.map((t) => t.toLowerCase().replace(/[()[\]{}]/g, ""));
  const joined = lower.join(" ");
  if (/\bgiant[\s-]*size\b/.test(joined)) kind = "giant";
  else if (/\bone[\s-]*shot\b/.test(joined)) kind = "oneshot";
  else if (lower.includes("annual")) kind = "annual";
  else if (lower.includes("prologue")) kind = "prologue";
  else if (lower.includes("epilogue")) kind = "epilogue";
  else if (lower.includes("special")) kind = "special";
  if (lower.includes("variant")) {
    variant = true;
    if (kind === "issue") kind = "variant";
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = lower[i];
    if (t === "variant") removed[i] = true;
    else if (kind !== "issue" && KIND_WORDS.some((kw) => kw.words.includes(t))) removed[i] = true;
    else if (t === "giant" || t === "size" || t === "giant-size" || t === "one-shot" || t === "oneshot") {
      if (kind === "giant" || kind === "oneshot") removed[i] = true;
    }
  }

  // Explicit "#001"
  let issueNum: number | null = null;
  let issueTokenIndex = -1;
  let explicitHash = false;
  for (let i = 0; i < tokens.length; i++) {
    const m = tokens[i].match(/#\s*0*(\d{1,5})/);
    if (m) {
      issueNum = parseInt(m[1], 10);
      issueTokenIndex = i;
      explicitHash = true;
      removed[i] = true;
      break;
    }
  }

  // Numeric candidates among remaining tokens
  const candidates: Array<{ index: number; value: number; tok: string }> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (removed[i]) continue;
    const v = numericTokenValue(tokens[i]);
    if (v !== null) candidates.push({ index: i, value: v, tok: tokens[i] });
  }

  let year: number | null = null;
  let confidence: ParsedFilename["confidence"] = "low";

  if (issueNum === null && candidates.length > 0) {
    const yearCand = candidates.find((c) => isYearLike(c.tok, c.value));
    const nonYear = candidates.filter((c) => !(isYearLike(c.tok, c.value) && candidates.length > 1));
    if (candidates.length === 1 && isYearLike(candidates[0].tok, candidates[0].value)) {
      // Single year-like number only: ambiguous (year or issue?) — don't guess.
      year = candidates[0].value;
      confidence = "low";
    } else {
      const pick = nonYear[nonYear.length - 1];
      if (pick) {
        issueNum = pick.value;
        issueTokenIndex = pick.index;
        removed[pick.index] = true;
        if (yearCand && yearCand.index !== pick.index) year = yearCand.value;
        const isLastToken = pick.index === tokens.length - 1;
        confidence = explicitHash || candidates.length > 1 || isLastToken ? "high" : "medium";
      }
    }
  }
  if (explicitHash) confidence = "high";
  if (year === null) {
    const yc = candidates.find((c) => isYearLike(c.tok, c.value) && c.index !== issueTokenIndex);
    if (yc) year = yc.value;
  }

  // Drop a standalone "issue" word directly before the chosen number.
  if (issueTokenIndex > 0 && /^issue$/i.test(tokens[issueTokenIndex - 1] || "")) {
    removed[issueTokenIndex - 1] = true;
  }

  const cleanTitle = tokens
    .filter((_, i) => !removed[i])
    .join(" ")
    .replace(/[\s\-\u2013\u2014:]+$/g, "")
    .replace(/^[\s\-\u2013\u2014:]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  let issueNumber: string | null = null;
  if (issueNum !== null) {
    const n = String(issueNum);
    switch (kind) {
      case "annual": issueNumber = `Annual ${n}`; break;
      case "giant": issueNumber = `Giant-Size ${n}`; break;
      case "oneshot": issueNumber = `One-Shot #${n}`; break;
      case "special": issueNumber = `Special #${n}`; break;
      case "prologue": issueNumber = `Prologue #${n}`; break;
      case "epilogue": issueNumber = `Epilogue #${n}`; break;
      case "variant": issueNumber = `${n} Variant`; break;
      default: issueNumber = variant ? `${n} Variant` : n;
    }
  } else if (kind !== "issue") {
    issueNumber =
      kind === "annual" ? "Annual"
      : kind === "giant" ? "Giant-Size"
      : kind === "oneshot" ? "One-Shot"
      : kind === "special" ? "Special"
      : kind === "prologue" ? "Prologue"
      : kind === "epilogue" ? "Epilogue"
      : "Variant";
    if (confidence === "low") confidence = "medium";
  }

  return { issueNumber, kind, volumeHint, year, confidence, cleanTitle };
}

/** Ordering group for an issue label (specials never forced into numeric order). */
function labelGroup(label: string): number {
  const l = label.toLowerCase();
  if (l.includes("prologue")) return 0;
  if (l.includes("annual")) return 2;
  if (l.includes("one-shot") || l.includes("oneshot") || l.includes("special") || l.includes("giant")) return 3;
  if (l.includes("epilogue")) return 4;
  return 1;
}

/** Compare two issue labels for catalog ordering. */
export function compareIssueLabels(a: string, b: string): number {
  const ga = labelGroup(a);
  const gb = labelGroup(b);
  if (ga !== gb) return ga - gb;
  const na = parseInt((a.match(/\d+/) || ["0"])[0], 10) || 0;
  const nb = parseInt((b.match(/\d+/) || ["0"])[0], 10) || 0;
  if (na !== nb) return na - nb;
  const va = /variant/i.test(a) ? 1 : 0;
  const vb = /variant/i.test(b) ? 1 : 0;
  if (va !== vb) return va - vb;
  return a.localeCompare(b);
}

/* ------------------------------------------------------------------ */
/* ComicInfo.xml                                                       */
/* ------------------------------------------------------------------ */

export interface ComicInfoMeta {
  series?: string;
  title?: string;
  number?: string;
  volume?: string;
  count?: number;
  year?: number;
  month?: number;
  day?: number;
  writers: string[];
  pencillers: string[];
  inkers: string[];
  colorists: string[];
  letterers: string[];
  editors: string[];
  coverArtists: string[];
  characters: string[];
  genres: string[];
  storyArc?: string;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function xmlTag(xml: string, tag: string): string | undefined {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return undefined;
  const v = decodeXmlEntities(m[1].trim());
  return v ? v : undefined;
}

const splitList = (v?: string): string[] =>
  (v || "").split(",").map((x) => x.trim()).filter(Boolean);

const toIntInRange = (v?: string, lo = 0, hi = 9999): number | undefined => {
  if (!v) return undefined;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
};

export function parseComicInfoXml(xml: string): ComicInfoMeta {
  return {
    series: xmlTag(xml, "Series"),
    title: xmlTag(xml, "Title"),
    number: xmlTag(xml, "Number"),
    volume: xmlTag(xml, "Volume"),
    count: toIntInRange(xmlTag(xml, "Count")),
    year: toIntInRange(xmlTag(xml, "Year"), 1800, 2100),
    month: toIntInRange(xmlTag(xml, "Month"), 1, 12),
    day: toIntInRange(xmlTag(xml, "Day"), 1, 31),
    writers: splitList(xmlTag(xml, "Writer")),
    pencillers: splitList(xmlTag(xml, "Penciller")),
    inkers: splitList(xmlTag(xml, "Inker")),
    colorists: splitList(xmlTag(xml, "Colorist")),
    letterers: splitList(xmlTag(xml, "Letterer")),
    editors: splitList(xmlTag(xml, "Editor")),
    coverArtists: splitList(xmlTag(xml, "CoverArtist")),
    characters: splitList(xmlTag(xml, "Characters")),
    genres: splitList(xmlTag(xml, "Genre")),
    storyArc: xmlTag(xml, "StoryArc"),
  };
}

/* ------------------------------------------------------------------ */
/* Per-file analysis                                                   */
/* ------------------------------------------------------------------ */

export type BulkFormat = "pdf" | "cbz" | "cbr" | "unknown";

export function detectBulkFormat(file: {
  name: string;
  mimeType?: string;
}): BulkFormat {
  const name = file.name.toLowerCase();
  const mime = (file.mimeType || "").toLowerCase();
  if (name.endsWith(".pdf") || mime.includes("pdf")) return "pdf";
  if (name.endsWith(".cbz") || mime.includes("x-cbz") || mime.includes("zip")) return "cbz";
  if (
    name.endsWith(".cbr") ||
    name.endsWith(".rar") ||
    mime.includes("rar") ||
    mime.includes("vnd.comicbook")
  ) {
    return "cbr";
  }
  return "unknown";
}

export interface BulkSuggestion {
  format: BulkFormat;
  issueNumber: string | null;
  issueTitle: string;
  publicationDate: string | null;
  pageCount: number | null;
  volumeHint: string | null;
  keywords: string[];
  creators: string[];
  characters: string[];
  genres: string[];
  storyArcs: string[];
  coverBlob: Blob | null;
  coverPage: number | null;
  confidence: "high" | "review";
  warnings: string[];
  /** Where the facts came from, for display (honest provenance). */
  sources: string[];
}

export interface BulkAnalyzeContext {
  titleName?: string;
  seriesName?: string;
  publisherName?: string;
}

const IMAGE_ENTRY_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const COVER_ENTRY_RE = /(^|\/)(cover|folder|frontcover)\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const JUNK_AUTHOR_RE = /calibre|unknown|pdf|scanned|anonymous/i;

function isoDate(y?: number, m?: number, d?: number): string | null {
  if (!y || !m || !d) return null;
  const mm = String(m).padStart(2, "0");
  const dd = String(d).padStart(2, "0");
  const dt = new Date(`${y}-${mm}-${dd}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${mm}-${dd}`;
}

function pdfCreationIso(creationDate: string | null): string | null {
  if (!creationDate) return null;
  const m = creationDate.match(/(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

async function coverFromDoc(
  doc: ComicDocument,
  warnings: string[],
  sources: string[]
): Promise<{ blob: Blob | null; page: number | null; confident: boolean }> {
  const pick = await pickCoverFromDoc(doc);
  const blob = await canvasToCoverBlob(pick.page.canvas);
  if (pick.pageIndex > 0) {
    warnings.push(
      `Cover taken from page ${pick.pageIndex + 1} (opening pages were blank/credits-like) — please verify.`
    );
  } else if (pick.confidence === "review") {
    warnings.push("Cover confidence is low — please verify the chosen page.");
  }
  if (blob) sources.push(`cover: page ${pick.pageIndex + 1}`);
  return { blob, page: pick.pageIndex, confident: pick.confidence === "high" };
}

/**
 * Analyze one Drive file for bulk import: real cover extraction,
 * page count, embedded-metadata reading, filename parsing, keyword
 * suggestion. Throws only when the file cannot be opened at all.
 */
export async function analyzeDriveFile(
  file: DriveFolderFile,
  ctx: BulkAnalyzeContext = {},
  onStage?: (stage: string) => void
): Promise<BulkSuggestion> {
  const warnings: string[] = [];
  const sources: string[] = [];
  const format = detectBulkFormat(file);
  const parsed = parseComicFilename(file.name);

  let pageCount: number | null = null;
  let comicInfo: ComicInfoMeta | null = null;
  let pdfTitle: string | null = null;
  let pdfAuthor: string | null = null;
  let pdfDate: string | null = null;
  let coverBlob: Blob | null = null;
  let coverPage: number | null = null;
  let coverConfident = false;

  onStage?.("Validating file…");
  if (format === "pdf") {
    onStage?.("Reading PDF metadata…");
    const probe = await probePdfUrl(directDriveUrl(file.id)).catch(() => null);
    if (probe) {
      pageCount = probe.pageCount;
      pdfTitle = probe.title;
      pdfAuthor = probe.author;
      pdfDate = pdfCreationIso(probe.creationDate);
      sources.push("PDF metadata");
    }
    onStage?.("Extracting cover…");
    const doc = await openDriveComic(file.id);
    try {
      const picked = await coverFromDoc(doc, warnings, sources);
      coverBlob = picked.blob;
      coverPage = picked.page;
      coverConfident = picked.confident;
      if (pageCount === null) pageCount = doc.pageCount;
    } finally {
      doc.dispose();
    }
  } else if (format === "cbz") {
    onStage?.("Indexing archive…");
    const fetcher = makeHttpRangeFetcher(directDriveUrl(file.id), file.size);
    const archive = await openZipRange(fetcher);
    const imageIdx = archive.entries
      .map((e, i) => i)
      .filter((i) => !archive.entries[i].isDirectory && IMAGE_ENTRY_RE.test(archive.entries[i].name));
    pageCount = imageIdx.length || null;

    const infoIdx = archive.entries.findIndex((e) => /(^|\/)comicinfo\.xml$/i.test(e.name));
    if (infoIdx >= 0) {
      try {
        const bytes = await archive.getEntryBytes(infoIdx);
        comicInfo = parseComicInfoXml(new TextDecoder().decode(bytes));
        sources.push("ComicInfo.xml");
      } catch {
        warnings.push("ComicInfo.xml found but couldn't be read.");
      }
    }

    onStage?.("Extracting cover…");
    const namedCover = archive.entries.findIndex(
      (e) => !e.isDirectory && COVER_ENTRY_RE.test(e.name)
    );
    if (namedCover >= 0) {
      const bytes = await archive.getEntryBytes(namedCover);
      const decoded = await decodeToCanvas(bytes);
      coverBlob = await canvasToCoverBlob(decoded.canvas);
      coverPage = null;
      coverConfident = true;
      sources.push(`cover: “${archive.entries[namedCover].name}”`);
    } else {
      const doc = await docFromZipArchive(archive);
      try {
        const picked = await coverFromDoc(doc, warnings, sources);
        coverBlob = picked.blob;
        coverPage = picked.page;
        coverConfident = picked.confident;
      } finally {
        doc.dispose();
      }
    }
  } else if (format === "cbr") {
    onStage?.("Opening archive (RAR)…");
    const doc = await openDriveComic(file.id);
    try {
      pageCount = doc.pageCount;
      onStage?.("Extracting cover…");
      const picked = await coverFromDoc(doc, warnings, sources);
      coverBlob = picked.blob;
      coverPage = picked.page;
      coverConfident = picked.confident;
    } finally {
      doc.dispose();
    }
  } else {
    throw new Error(`Unsupported file type: ${file.name}`);
  }

  /* ---- merge evidence: embedded metadata > filename ---- */
  onStage?.("Suggesting metadata…");
  const creators: string[] = [];
  if (comicInfo) {
    for (const list of [
      comicInfo.writers,
      comicInfo.pencillers,
      comicInfo.inkers,
      comicInfo.colorists,
      comicInfo.letterers,
      comicInfo.editors,
      comicInfo.coverArtists,
    ]) {
      for (const name of list) if (!creators.includes(name)) creators.push(name);
    }
  }
  if (pdfAuthor && !JUNK_AUTHOR_RE.test(pdfAuthor) && !creators.includes(pdfAuthor)) {
    creators.push(pdfAuthor);
  }
  const characters = comicInfo?.characters || [];
  const genres = comicInfo?.genres || [];
  const storyArcs = comicInfo?.storyArc ? [comicInfo.storyArc] : [];

  let issueNumber: string | null = null;
  let issueSource: "comicinfo" | "filename" | "none" = "none";
  if (comicInfo?.number) {
    issueNumber = comicInfo.number;
    issueSource = "comicinfo";
    if (parsed.issueNumber && parsed.issueNumber !== comicInfo.number) {
      warnings.push(
        `ComicInfo says issue ${comicInfo.number} but filename suggests ${parsed.issueNumber} — using ComicInfo.`
      );
    }
  } else if (parsed.issueNumber) {
    issueNumber = parsed.issueNumber;
    issueSource = "filename";
    sources.push("filename");
  }
  if (!issueNumber) {
    warnings.push("Issue number not found — enter it manually before import.");
  }

  const issueTitle =
    comicInfo?.title || pdfTitle || parsed.cleanTitle || "";
  if (!issueTitle) warnings.push("No title found — enter one manually.");

  const publicationDate =
    isoDate(comicInfo?.year, comicInfo?.month, comicInfo?.day) || pdfDate;
  const knownYear = comicInfo?.year || parsed.year;
  if (!publicationDate && knownYear) {
    warnings.push(`Only the year (${knownYear}) is known — publication date left blank.`);
  }

  const volumeHint = comicInfo?.volume || parsed.volumeHint;
  if (volumeHint) {
    warnings.push(`File suggests volume ${volumeHint} — confirm the destination volume.`);
  }
  if (!coverBlob) {
    warnings.push("No cover could be extracted — add one before publishing.");
  }

  const titleName = ctx.titleName || comicInfo?.series || parsed.cleanTitle;
  const keywords = dedupeKeywords([
    ...generateIssueKeywords({
      titleName,
      seriesName: ctx.seriesName || comicInfo?.series || titleName,
      issueNumber: issueNumber || "",
      creatorNames: creators,
      characterNames: characters,
      genreNames: genres,
      storyArcs,
    }),
    ...(ctx.publisherName ? [ctx.publisherName] : []),
    ...genres,
  ]);

  const confidence: BulkSuggestion["confidence"] =
    (issueSource === "comicinfo" ||
      (issueSource === "filename" && parsed.confidence === "high")) &&
    coverConfident &&
    coverBlob
      ? "high"
      : "review";

  if (pageCount === null) sources.push("page count unavailable");

  return {
    format,
    issueNumber,
    issueTitle,
    publicationDate,
    pageCount,
    volumeHint,
    keywords,
    creators,
    characters,
    genres,
    storyArcs,
    coverBlob,
    coverPage,
    confidence,
    warnings,
    sources,
  };
}

/**
 * Re-extract a cover from a specific page (admin override in review).
 */
export async function extractPageCoverBlob(
  file: DriveFolderFile,
  pageIndex: number
): Promise<Blob | null> {
  const doc = await openDriveComic(file.id);
  try {
    const page = await doc.getPage(Math.max(0, pageIndex));
    return canvasToCoverBlob(page.canvas);
  } finally {
    doc.dispose();
  }
}

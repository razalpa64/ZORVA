import { supabase, isSupabaseConfigured } from "./supabase";

/**
 * Data-layer abstraction.
 *
 * Production: set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see
 * `.env.example` and `src/lib/supabase.ts`). All auth/catalog/preference/
 * activity operations then run against Postgres + Row Level Security. The
 * secret (service-role) key is used ONLY in a server-side backend, never
 * in the browser.
 *
 * Development / no-backend: when the env vars are absent, we fall back to a
 * fully-functional local IndexedDB store that implements the same surface,
 * so the app runs immediately. The reader, auth flow, personalization and
 * admin UI all work against this abstraction identically.
 */

export { isSupabaseConfigured, supabase };

/**
 * The local fallback store. Implements the subset of Supabase behavior the
 * app needs: auth.users-style identity, profiles, roles, catalog, prefs,
 * activity, interests. Persisted in IndexedDB via idb-keyval.
 */
export const local = isSupabaseConfigured ? null : createLocalStore();

/* ------------------------------------------------------------------ */

type Role = "user" | "admin";

interface LocalUser {
  id: string;
  email: string;
  username: string;
  password: string; // demo-only hash; real system uses Supabase Auth.
  displayName?: string;
  role: Role;
  onboardingCompleted: boolean;
  personalizationEnabled: boolean;
  accountStatus: "active" | "suspended";
  createdAt: number;
}

function createLocalStore() {
  const NS = "folio:local";
  const get = async <T,>(k: string): Promise<T | null> => {
    const { get: g } = await import("idb-keyval");
    return (await g(`${NS}:${k}`)) as T | null;
  };
  const set = async (k: string, v: unknown) => {
    const { set: s } = await import("idb-keyval");
    await s(`${NS}:${k}`, v);
  };

  const hash = (s: string) =>
    btoa(unescape(encodeURIComponent(s))).split("").reverse().join("");

  const now = () => Date.now();
  const uid = () =>
    "local-" + Math.random().toString(36).slice(2, 10) + now().toString(36);

  return {
    isLocal: true,

    /* ---- auth ---- */
    async signUp({
      email,
      username,
      password,
    }: {
      email: string;
      username: string;
      password: string;
    }) {
      const users = (await get<LocalUser[]>("users")) || [];
      if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
        return { ok: false, genericError: true };
      }
      if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
        return { ok: false, genericError: true };
      }
      const u: LocalUser = {
        id: uid(),
        email,
        username,
        password: hash(password),
        role: "user",
        onboardingCompleted: false,
        personalizationEnabled: true,
        accountStatus: "active",
        createdAt: now(),
      };
      users.push(u);
      await set("users", users);
      return { ok: true, user: u };
    },

    async signInWithUsername({
      username,
      password,
    }: {
      username: string;
      password: string;
    }) {
      const users = (await get<LocalUser[]>("users")) || [];
      // Generic error: no enumeration. Accepts username or email.
      const idf = username.trim().toLowerCase();
      const u = users.find(
        (x) =>
          x.username.toLowerCase() === idf || x.email.toLowerCase() === idf
      );
      if (!u || u.password !== hash(password)) return { ok: false };
      if (u.accountStatus !== "active") return { ok: false };
      return { ok: true, user: u };
    },

    async getUserById(id: string) {
      const users = (await get<LocalUser[]>("users")) || [];
      return users.find((u) => u.id === id) || null;
    },

    async listUsers() {
      return (await get<LocalUser[]>("users")) || [];
    },

    async setRole(userId: string, role: Role) {
      const users = (await get<LocalUser[]>("users")) || [];
      const u = users.find((x) => x.id === userId);
      if (u) u.role = role;
      await set("users", users);
      return u || null;
    },

    async setAccountStatus(userId: string, status: "active" | "suspended") {
      const users = (await get<LocalUser[]>("users")) || [];
      const u = users.find((x) => x.id === userId);
      if (u) u.accountStatus = status;
      await set("users", users);
    },

    async updateProfile(userId: string, patch: Partial<LocalUser>) {
      const users = (await get<LocalUser[]>("users")) || [];
      const u = users.find((x) => x.id === userId);
      if (u) Object.assign(u, patch);
      await set("users", users);
      return u || null;
    },

    /* ---- catalog ---- */
    async getCatalog() {
      return (await get("catalog")) || defaultCatalog();
    },
    async setCatalog(c: unknown) {
      await set("catalog", c);
    },

    /* ---- preferences ---- */
    async getPreferences(userId: string) {
      return (await get(`prefs:${userId}`)) || null;
    },
    async setPreferences(userId: string, p: unknown) {
      await set(`prefs:${userId}`, p);
    },

    /* ---- user private data ---- */
    async getProgress(userId: string) {
      return (await get(`progress:${userId}`)) || [];
    },
    async setProgress(userId: string, items: unknown) {
      await set(`progress:${userId}`, items);
    },
    async getBookmarks(userId: string) {
      return (await get(`bookmarks:${userId}`)) || [];
    },
    async setBookmarks(userId: string, items: unknown) {
      await set(`bookmarks:${userId}`, items);
    },
    async getFavorites(userId: string) {
      return (await get(`favorites:${userId}`)) || [];
    },
    async setFavorites(userId: string, items: unknown) {
      await set(`favorites:${userId}`, items);
    },
    async getCollections(userId: string) {
      return (await get(`collections:${userId}`)) || [];
    },
    async setCollections(userId: string, items: unknown) {
      await set(`collections:${userId}`, items);
    },
    async getHistory(userId: string) {
      return (await get(`history:${userId}`)) || [];
    },
    async setHistory(userId: string, items: unknown) {
      await set(`history:${userId}`, items);
    },

    /* ---- activity + interests ---- */
    async getActivity(userId: string) {
      return (await get(`activity:${userId}`)) || [];
    },
    async addActivity(userId: string, events: unknown[]) {
      const cur = ((await get(`activity:${userId}`)) as unknown[]) || [];
      await set(`activity:${userId}`, [...cur, ...events]);
    },
    async setActivity(userId: string, events: unknown) {
      await set(`activity:${userId}`, events);
    },
    async getInterests(userId: string) {
      return (await get(`interests:${userId}`)) || [];
    },
    async setInterests(userId: string, items: unknown) {
      await set(`interests:${userId}`, items);
    },
    async getGenrePrefs(userId: string) {
      return (await get(`genreprefs:${userId}`)) || [];
    },
    async setGenrePrefs(userId: string, items: unknown) {
      await set(`genreprefs:${userId}`, items);
    },

    /* ---- audit ---- */
    async getAuditLogs() {
      return (await get("audit")) || [];
    },
    async addAuditLog(log: unknown) {
      const cur = ((await get("audit")) as unknown[]) || [];
      await set("audit", [log, ...cur]);
    },

    /* ---- imports (local comics) ---- */
    async getLocalFiles() {
      return (await get("localfiles")) || [];
    },
    async setLocalFiles(files: unknown) {
      await set("localfiles", files);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Seed catalog (admin-published content).                              */
/* Only real structure — no fabricated reading metrics.               */
/* ------------------------------------------------------------------ */

export interface GenreDef {
  id: string;
  name: string;
}
export interface PublisherDef {
  id: string;
  slug: string;
  name: string;
  description: string;
}
export interface FranchiseDef {
  id: string;
  name: string;
}
export interface CoverAsset {
  id: string;
  storagePath: string;
  label?: string;
}
export interface KeywordDef {
  id: string;
  name: string;
  slug: string;
}
/**
 * A MAIN TITLE / title hub (e.g. "Secret Wars"). Publication runs,
 * volumes and issues nest underneath it. `coverAssetId` historically
 * holds the resolved display URL in the app layer (legacy field name);
 * `bannerUrl` follows the same convention.
 */
export interface TitleDef {
  id: string;
  slug: string;
  name: string;
  altTitle: string;
  description: string;
  synopsis: string;
  franchiseId: string | null;
  primaryPublisherId: string | null;
  coverAssetId: string | null;
  bannerUrl: string | null;
  language: string;
  status: "draft" | "published" | "unpublished" | "archived";
  featured: boolean;
  sortOrder: number;
  genreIds: string[];
  /** Keyword display names (registry rows ensured on save). */
  keywords: string[];
  characterNames: string[];
  creatorNames: string[];
}
/**
 * A PUBLICATION RUN / series version (e.g. "Secret Wars (2015)").
 * Runs own volumes and/or issues directly. `volumeNumber` is legacy
 * free text kept for back-compat; real volumes are VolumeDef rows.
 */
export interface SeriesDef {
  id: string;
  titleId: string;
  name: string;
  volumeNumber: string | null;
  startYear: number | null;
  endYear: number | null;
  publisherId: string | null;
  imprint: string;
  format: string;
  description: string;
  coverAssetId: string | null;
  status: string;
  sortOrder: number;
  keywords: string[];
}
/** A VOLUME inside one publication run (e.g. "Volume 1"). */
export interface VolumeDef {
  id: string;
  seriesId: string;
  name: string;
  volumeNumber: string | null;
  description: string;
  coverAssetId: string | null;
  status: string;
  sortOrder: number;
  keywords: string[];
}
export interface IssueDef {
  id: string;
  seriesId: string;
  /** Owning volume, or null when the issue sits directly under the run. */
  volumeId: string | null;
  issueNumber: string;
  issueTitle: string;
  publicationDate: string | null;
  displayOrder: number;
  description: string;
  pageCount: number | null;
  coverAssetId: string | null;
  status: string;
  genreIds: string[];
  keywords: string[];
  characterNames: string[];
  creatorNames: string[];
  storyArcs: string[];
  fileAsset: {
    id: string;
    externalFileId: string;
    originalFilename: string;
    mimeType: string;
    /** Background processing state (see migration-streaming-processing.sql). */
    processingStatus?: string | null;
  } | null;
}
export interface LocalCatalog {
  genres: GenreDef[];
  publishers: PublisherDef[];
  franchises: FranchiseDef[];
  coverAssets: CoverAsset[];
  keywords: KeywordDef[];
  titles: TitleDef[];
  series: SeriesDef[];
  volumes: VolumeDef[];
  issues: IssueDef[];
}

/** Slugify for entity slugs / keyword slugs (ASCII, hyphenated). */
export function slugifyText(v: string): string {
  return v
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];

/**
 * Upgrade any stored/legacy catalog to the current shape: fills new
 * fields with safe defaults and drops dangling volume references.
 * Existing records are never discarded or guessed at — ambiguous
 * links stay null rather than being remapped.
 */
export function normalizeCatalog(raw: Partial<LocalCatalog> | null | undefined): LocalCatalog {
  const base = defaultCatalog();
  if (!raw) return base;
  const genres = Array.isArray(raw.genres) && raw.genres.length ? raw.genres : base.genres;
  const publishers: PublisherDef[] = (raw.publishers ?? []).map((p) => ({
    id: p.id,
    slug: p.slug || slugifyText(p.name) || p.id,
    name: p.name,
    description: p.description || "",
  }));
  const titles: TitleDef[] = (raw.titles ?? []).map((t) => ({
    id: t.id,
    slug: t.slug,
    name: t.name,
    altTitle: t.altTitle || "",
    description: t.description || "",
    synopsis: t.synopsis || "",
    franchiseId: t.franchiseId ?? null,
    primaryPublisherId: t.primaryPublisherId ?? null,
    coverAssetId: t.coverAssetId ?? null,
    bannerUrl: t.bannerUrl ?? null,
    language: t.language || "en",
    status: t.status || "draft",
    featured: Boolean(t.featured),
    sortOrder: t.sortOrder ?? 0,
    genreIds: strArr(t.genreIds),
    keywords: strArr(t.keywords),
    characterNames: strArr(t.characterNames),
    creatorNames: strArr(t.creatorNames),
  }));
  const series: SeriesDef[] = (raw.series ?? []).map((s) => ({
    id: s.id,
    titleId: s.titleId,
    name: s.name,
    volumeNumber: s.volumeNumber ?? null,
    startYear: s.startYear ?? null,
    endYear: s.endYear ?? null,
    publisherId: s.publisherId ?? null,
    imprint: s.imprint || "",
    format: s.format || "ongoing",
    description: s.description || "",
    coverAssetId: s.coverAssetId ?? null,
    status: s.status || "draft",
    sortOrder: s.sortOrder ?? 0,
    keywords: strArr(s.keywords),
  }));
  const volumes: VolumeDef[] = (raw.volumes ?? []).map((v) => ({
    id: v.id,
    seriesId: v.seriesId,
    name: v.name || "",
    volumeNumber: v.volumeNumber ?? null,
    description: v.description || "",
    coverAssetId: v.coverAssetId ?? null,
    status: v.status || "draft",
    sortOrder: v.sortOrder ?? 0,
    keywords: strArr(v.keywords),
  }));
  const volumeIds = new Set(volumes.map((v) => v.id));
  const issues: IssueDef[] = (raw.issues ?? []).map((i) => ({
    id: i.id,
    seriesId: i.seriesId,
    volumeId: i.volumeId && volumeIds.has(i.volumeId) ? i.volumeId : null,
    issueNumber: i.issueNumber,
    issueTitle: i.issueTitle || "",
    publicationDate: i.publicationDate ?? null,
    displayOrder: i.displayOrder ?? 0,
    description: i.description || "",
    pageCount: i.pageCount ?? null,
    coverAssetId: i.coverAssetId ?? null,
    status: i.status || "draft",
    genreIds: strArr(i.genreIds),
    keywords: strArr(i.keywords),
    characterNames: strArr(i.characterNames),
    creatorNames: strArr(i.creatorNames),
    storyArcs: strArr(i.storyArcs),
    fileAsset: i.fileAsset
      ? { ...i.fileAsset, processingStatus: i.fileAsset.processingStatus ?? null }
      : null,
  }));
  return {
    genres,
    publishers,
    franchises: raw.franchises ?? [],
    coverAssets: raw.coverAssets ?? [],
    keywords: (raw.keywords ?? []).map((k) => ({
      id: k.id,
      name: k.name,
      slug: k.slug || slugifyText(k.name),
    })),
    titles,
    series,
    volumes,
    issues,
  };
}

export function defaultCatalog(): LocalCatalog {
  // ZORVA ships with an EMPTY catalog on purpose — no fabricated titles,
  // issues, publishers or franchises. Real content is added by an admin
  // (Admin panel → Supabase) or read from a user's own local comic files.
  // Only the functional genre taxonomy is defined here; it mirrors the
  // seeded `genres` table in Supabase (sql/zorva-setup.sql).
  const g = (name: string, id: string): GenreDef => ({ id, name });
  const genres = [
    g("Superhero", "gen-superhero"),
    g("Science Fiction", "gen-scifi"),
    g("Fantasy", "gen-fantasy"),
    g("Horror", "gen-horror"),
    g("Mystery", "gen-mystery"),
    g("Action", "gen-action"),
    g("Adventure", "gen-adventure"),
    g("Manga", "gen-manga"),
    g("Independent Comics", "gen-indie"),
  ];

  return {
    genres,
    publishers: [],
    franchises: [],
    coverAssets: [],
    keywords: [],
    titles: [],
    series: [],
    volumes: [],
    issues: [],
  };
}

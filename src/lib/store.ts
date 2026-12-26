import { createClient, SupabaseClient } from "@supabase/supabase-js";

/**
 * Data-layer abstraction.
 *
 * Production: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (and the
 * service-role key is used ONLY in a server-side backend, never in the
 * browser). When configured, this returns a real Supabase client and all
 * auth/catalog/preference/activity operations run against Postgres + RLS.
 *
 * Development / no-backend: when the env vars are absent, we fall back to a
 * fully-functional local IndexedDB store that implements the same surface,
 * so the app runs immediately. The reader, auth flow, personalization and
 * admin UI all work against this abstraction identically.
 */

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(URL && KEY);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(URL!, KEY!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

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
      // Generic error: no enumeration.
      const u = users.find(
        (x) => x.username.toLowerCase() === username.toLowerCase()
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
  name: string;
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
export interface TitleDef {
  id: string;
  slug: string;
  name: string;
  description: string;
  synopsis: string;
  franchiseId: string | null;
  primaryPublisherId: string | null;
  coverAssetId: string | null;
  status: "draft" | "published" | "unpublished" | "archived";
  featured: boolean;
  genreIds: string[];
}
export interface SeriesDef {
  id: string;
  titleId: string;
  name: string;
  volumeNumber: string | null;
  startYear: number | null;
  endYear: number | null;
  publisherId: string | null;
  format: string;
  description: string;
  coverAssetId: string | null;
  status: string;
  sortOrder: number;
}
export interface IssueDef {
  id: string;
  seriesId: string;
  issueNumber: string;
  issueTitle: string;
  publicationDate: string | null;
  displayOrder: number;
  description: string;
  pageCount: number | null;
  coverAssetId: string | null;
  status: string;
  genreIds: string[];
  creatorNames: string[];
  fileAsset: {
    id: string;
    externalFileId: string;
    originalFilename: string;
    mimeType: string;
  } | null;
}
export interface LocalCatalog {
  genres: GenreDef[];
  publishers: PublisherDef[];
  franchises: FranchiseDef[];
  coverAssets: CoverAsset[];
  titles: TitleDef[];
  series: SeriesDef[];
  issues: IssueDef[];
}

export function defaultCatalog(): LocalCatalog {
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
  const publishers: PublisherDef[] = [
    { id: "pub-marvel", name: "Marvel" },
    { id: "pub-dc", name: "DC" },
    { id: "pub-indie", name: "Independent Press" },
  ];
  const franchises: FranchiseDef[] = [
    { id: "fr-marvel", name: "Marvel" },
    { id: "fr-dc", name: "DC" },
    { id: "fr-indie", name: "Independent" },
  ];

  const mkCover = (id: string, label: string): CoverAsset => ({
    id,
    storagePath: `covers/${id}.jpg`,
    label,
  } as CoverAsset & { label: string });

  const covers = [
    mkCover("cov-sw84", "Secret Wars 1984"),
    mkCover("cov-sw15", "Secret Wars 2015"),
    mkCover("cov-asm", "Amazing Spider-Man"),
    mkCover("cov-ultimate-spidey", "Ultimate Spider-Man"),
    mkCover("cov-xmen", "X-Men"),
    mkCover("cov-batman", "Batman"),
    mkCover("cov-superman", "Superman"),
    mkCover("cov-jl", "Justice League"),
  ];

  const titles: TitleDef[] = [
    {
      id: "tit-secret-wars",
      slug: "secret-wars",
      name: "Secret Wars",
      description:
        "The foundational crossover event that reshaped the Marvel Universe.",
      synopsis:
        "A battle on Battleworld between the heroes and villains of a fractured reality sets the stage for a new Marvel Universe.",
      franchiseId: "fr-marvel",
      primaryPublisherId: "pub-marvel",
      coverAssetId: "cov-sw15",
      status: "published",
      featured: true,
      genreIds: ["gen-superhero", "gen-scifi"],
    },
    {
      id: "tit-spider-man",
      slug: "spider-man",
      name: "Spider-Man",
      description:
        "The wall-crawler's defining stories across multiple publication runs.",
      synopsis:
        "Peter Parker balances heroism and personal life across the Amazing and Ultimate runs.",
      franchiseId: "fr-marvel",
      primaryPublisherId: "pub-marvel",
      coverAssetId: "cov-asm",
      status: "published",
      featured: true,
      genreIds: ["gen-superhero", "gen-action"],
    },
    {
      id: "tit-x-men",
      slug: "x-men",
      name: "X-Men",
      description:
        "Mutants navigate a world that fears them, across landmark runs.",
      synopsis:
        "The X-Men confront prejudice, power, and existential threats across generations.",
      franchiseId: "fr-marvel",
      primaryPublisherId: "pub-marvel",
      coverAssetId: "cov-xmen",
      status: "published",
      featured: false,
      genreIds: ["gen-superhero", "gen-scifi", "gen-fantasy"],
    },
    {
      id: "tit-batman",
      slug: "batman",
      name: "Batman",
      description:
        "The Dark Knight's noir-inflected saga in Gotham City.",
      synopsis:
        "Bruce Wayne's war on crime in the darkest corner of the DC Universe.",
      franchiseId: "fr-dc",
      primaryPublisherId: "pub-dc",
      coverAssetId: "cov-batman",
      status: "published",
      featured: true,
      genreIds: ["gen-superhero", "gen-mystery", "gen-action"],
    },
    {
      id: "tit-superman",
      slug: "superman",
      name: "Superman",
      description:
        "The world's first superhero and the ideal of hope.",
      synopsis:
        "Clark Kent's journey from Smallville to the whole of the DC Universe.",
      franchiseId: "fr-dc",
      primaryPublisherId: "pub-dc",
      coverAssetId: "cov-superman",
      status: "published",
      featured: false,
      genreIds: ["gen-superhero", "gen-adventure"],
    },
    {
      id: "tit-justice-league",
      slug: "justice-league",
      name: "Justice League",
      description:
        "DC's greatest heroes unite against world-ending threats.",
      synopsis:
        "Superman, Batman, Wonder Woman and allies face threats beyond any single hero.",
      franchiseId: "fr-dc",
      primaryPublisherId: "pub-dc",
      coverAssetId: "cov-jl",
      status: "published",
      featured: false,
      genreIds: ["gen-superhero", "gen-action", "gen-adventure"],
    },
  ];

  const series: SeriesDef[] = [
    {
      id: "ser-sw84",
      titleId: "tit-secret-wars",
      name: "Secret Wars (1984)",
      volumeNumber: null,
      startYear: 1984,
      endYear: 1985,
      publisherId: "pub-marvel",
      format: "limited",
      description: "The original 12-issue event that birthed Battleworld.",
      coverAssetId: "cov-sw84",
      status: "published",
      sortOrder: 0,
    },
    {
      id: "ser-sw15",
      titleId: "tit-secret-wars",
      name: "Secret Wars (2015)",
      volumeNumber: null,
      startYear: 2015,
      endYear: 2015,
      publisherId: "pub-marvel",
      format: "limited",
      description: "The modern re-imagining that relaunched the Marvel Universe.",
      coverAssetId: "cov-sw15",
      status: "published",
      sortOrder: 1,
    },
    {
      id: "ser-asm",
      titleId: "tit-spider-man",
      name: "The Amazing Spider-Man",
      volumeNumber: null,
      startYear: 1963,
      endYear: null,
      publisherId: "pub-marvel",
      format: "ongoing",
      description: "The seminal ongoing run of Spider-Man.",
      coverAssetId: "cov-asm",
      status: "published",
      sortOrder: 0,
    },
    {
      id: "ser-ultimate-spidey",
      titleId: "tit-spider-man",
      name: "Ultimate Spider-Man",
      volumeNumber: null,
      startYear: 2000,
      endYear: 2009,
      publisherId: "pub-marvel",
      format: "ongoing",
      description: "A grounded re-imagining of Spider-Man for a new century.",
      coverAssetId: "cov-ultimate-spidey",
      status: "published",
      sortOrder: 1,
    },
    {
      id: "ser-xmen",
      titleId: "tit-x-men",
      name: "X-Men (Classic)",
      volumeNumber: null,
      startYear: 1963,
      endYear: null,
      publisherId: "pub-marvel",
      format: "ongoing",
      description: "The foundational mutant saga.",
      coverAssetId: "cov-xmen",
      status: "published",
      sortOrder: 0,
    },
    {
      id: "ser-batman",
      titleId: "tit-batman",
      name: "Batman",
      volumeNumber: null,
      startYear: 1940,
      endYear: null,
      publisherId: "pub-dc",
      format: "ongoing",
      description: "The core Batman ongoing.",
      coverAssetId: "cov-batman",
      status: "published",
      sortOrder: 0,
    },
    {
      id: "ser-superman",
      titleId: "tit-superman",
      name: "Superman",
      volumeNumber: null,
      startYear: 1938,
      endYear: null,
      publisherId: "pub-dc",
      format: "ongoing",
      description: "The core Superman ongoing.",
      coverAssetId: "cov-superman",
      status: "published",
      sortOrder: 0,
    },
    {
      id: "ser-jl",
      titleId: "tit-justice-league",
      name: "Justice League",
      volumeNumber: null,
      startYear: 1960,
      endYear: null,
      publisherId: "pub-dc",
      format: "ongoing",
      description: "The flagship team-up title.",
      coverAssetId: "cov-jl",
      status: "published",
      sortOrder: 0,
    },
  ];

  const mkIssue = (
    id: string,
    seriesId: string,
    n: string,
    title: string,
    order: number,
    date: string,
    creators: string[],
    genreIds: string[],
    fileId: string
  ): IssueDef => ({
    id,
    seriesId,
    issueNumber: n,
    issueTitle: title,
    publicationDate: date,
    displayOrder: order,
    description: `${title}`,
    pageCount: 32,
    coverAssetId: covers[order % covers.length]?.id || null,
    status: "published",
    genreIds,
    creatorNames: creators,
    fileAsset: {
      id: `file-${id}`,
      externalFileId: fileId,
      originalFilename: `${seriesId}-${n}.pdf`,
      mimeType: "application/pdf",
    },
  });

  const issues: IssueDef[] = [];
  const pushRun = (
    seriesId: string,
    count: number,
    titlePrefix: string,
    creators: string[],
    genreIds: string[]
  ) => {
    for (let i = 1; i <= count; i++) {
      issues.push(
        mkIssue(
          `iss-${seriesId}-${i}`,
          seriesId,
          String(i),
          `${titlePrefix} #${i}`,
          i - 1,
          `1984-0${i}-01`,
          creators,
          genreIds,
          `drive-${seriesId}-${i}`
        )
      );
    }
  };
  pushRun("ser-sw84", 3, "Secret Wars", ["Jim Shooter", "Mike Zeck"], ["gen-superhero", "gen-scifi"]);
  pushRun("ser-sw15", 3, "Secret Wars", ["Jonathan Hickman", "Esad Ribic"], ["gen-superhero", "gen-scifi"]);
  pushRun("ser-asm", 3, "The Amazing Spider-Man", ["Stan Lee", "Steve Ditko"], ["gen-superhero", "gen-action"]);
  pushRun("ser-ultimate-spidey", 3, "Ultimate Spider-Man", ["Brian Michael Bendis", "Mark Bagley"], ["gen-superhero", "gen-action"]);
  pushRun("ser-xmen", 3, "X-Men", ["Chris Claremont", "John Byrne"], ["gen-superhero", "gen-scifi", "gen-fantasy"]);
  pushRun("ser-batman", 3, "Batman", ["Frank Miller", "David Mazzucchelli"], ["gen-superhero", "gen-mystery", "gen-action"]);
  pushRun("ser-superman", 3, "Superman", ["Grant Morrison", "Rafael Albuquerque"], ["gen-superhero", "gen-adventure"]);
  pushRun("ser-jl", 3, "Justice League", ["Geoff Johns", "Jim Lee"], ["gen-superhero", "gen-action", "gen-adventure"]);

  return {
    genres,
    publishers,
    franchises,
    coverAssets: covers,
    titles,
    series,
    issues,
  };
}

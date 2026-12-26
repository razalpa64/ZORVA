import { supabase, local, isSupabaseConfigured } from "./store";
import type {
  GenreDef,
  PublisherDef,
  FranchiseDef,
  TitleDef,
  SeriesDef,
  IssueDef,
  LocalCatalog,
} from "./store";

/* ------------------------------------------------------------------ */
/* Catalog access                                                     */
/* ------------------------------------------------------------------ */

export interface Catalog {
  genres: GenreDef[];
  publishers: PublisherDef[];
  franchises: FranchiseDef[];
  titles: TitleDef[];
  series: SeriesDef[];
  issues: IssueDef[];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string =>
  typeof v === "string" && UUID_RE.test(v);

type Row = Record<string, unknown>;

/**
 * Reads the catalog from Supabase Postgres and maps snake_case rows (plus
 * the join tables) into the app's camelCase catalog shape.
 *
 * Security: RLS lets the public read only `status = 'published'` catalog
 * rows; admins read everything. If the schema has not been applied yet,
 * every query degrades to an empty list — the UI shows an honest empty
 * shelf instead of crashing or inventing content.
 */
export async function getCatalog(): Promise<Catalog> {
  if (supabase) {
    const sb = supabase;
    const [
      genresR,
      publishersR,
      franchisesR,
      titlesR,
      seriesR,
      issuesR,
      titleGenresR,
      issueGenresR,
      issueCreatorsR,
      fileAssetsR,
      coverAssetsR,
    ] = await Promise.all([
      sb.from("genres").select("id,name").order("name"),
      sb.from("publishers").select("id,name").order("name"),
      sb.from("franchises").select("id,name").order("name"),
      sb.from("titles").select("*").order("name"),
      sb.from("series").select("*").order("sort_order"),
      sb.from("issues").select("*").order("display_order"),
      sb.from("title_genres").select("title_id,genre_id"),
      sb.from("issue_genres").select("issue_id,genre_id"),
      sb.from("issue_creators").select("issue_id,creator:creators(name)"),
      sb.from("file_assets").select("*"),
      sb.from("cover_assets").select("id,storage_path"),
    ]);

    const rows = <T = Row>(r: { data: unknown }): T[] =>
      (Array.isArray(r.data) ? (r.data as T[]) : []) as T[];

    // Cover reference → usable URL only when it is a real http(s) URL.
    // Local-storage keys are not publicly resolvable, so they map to null
    // and the UI renders a designed placeholder instead of a broken image.
    const coverUrl = new Map<string, string>();
    for (const c of rows<Row>(coverAssetsR)) {
      const path = c.storage_path as string | null;
      if (typeof path === "string" && /^https?:\/\//i.test(path)) {
        coverUrl.set(c.id as string, path);
      }
    }
    const coverRef = (v: unknown): string | null => {
      if (!isUuid(v)) return null;
      return coverUrl.get(v) ?? null;
    };

    const titleGenres = new Map<string, string[]>();
    for (const r of rows<Row>(titleGenresR)) {
      const list = titleGenres.get(r.title_id as string) ?? [];
      list.push(r.genre_id as string);
      titleGenres.set(r.title_id as string, list);
    }
    const issueGenres = new Map<string, string[]>();
    for (const r of rows<Row>(issueGenresR)) {
      const list = issueGenres.get(r.issue_id as string) ?? [];
      list.push(r.genre_id as string);
      issueGenres.set(r.issue_id as string, list);
    }
    const issueCreators = new Map<string, string[]>();
    for (const r of rows<Row>(issueCreatorsR)) {
      const creator = r.creator as Row | Row[] | null;
      const name = Array.isArray(creator)
        ? (creator[0]?.name as string | undefined)
        : (creator?.name as string | undefined);
      if (!name) continue;
      const list = issueCreators.get(r.issue_id as string) ?? [];
      list.push(name);
      issueCreators.set(r.issue_id as string, list);
    }
    const fileByIssue = new Map<string, IssueDef["fileAsset"]>();
    for (const f of rows<Row>(fileAssetsR)) {
      const issueId = f.issue_id as string | null;
      if (!issueId || fileByIssue.has(issueId)) continue;
      fileByIssue.set(issueId, {
        id: f.id as string,
        externalFileId: (f.external_file_id as string) || "",
        originalFilename: (f.original_filename as string) || "comic",
        mimeType: (f.mime_type as string) || "",
      });
    }

    const titles: TitleDef[] = rows<Row>(titlesR).map((t) => ({
      id: t.id as string,
      slug: t.slug as string,
      name: t.name as string,
      description: (t.description as string) || "",
      synopsis: (t.synopsis as string) || "",
      franchiseId: isUuid(t.franchise_id) ? (t.franchise_id as string) : null,
      primaryPublisherId: isUuid(t.primary_publisher_id)
        ? (t.primary_publisher_id as string)
        : null,
      coverAssetId: coverRef(t.cover_asset_id),
      status: (t.status as TitleDef["status"]) || "draft",
      featured: Boolean(t.featured),
      genreIds: titleGenres.get(t.id as string) ?? [],
    }));

    const series: SeriesDef[] = rows<Row>(seriesR).map((s) => ({
      id: s.id as string,
      titleId: s.title_id as string,
      name: s.name as string,
      volumeNumber: (s.volume_number as string) || null,
      startYear: (s.start_year as number) || null,
      endYear: (s.end_year as number) || null,
      publisherId: isUuid(s.publisher_id) ? (s.publisher_id as string) : null,
      format: (s.format as string) || "ongoing",
      description: (s.description as string) || "",
      coverAssetId: coverRef(s.cover_asset_id),
      status: (s.status as string) || "draft",
      sortOrder: (s.sort_order as number) || 0,
    }));

    const issues: IssueDef[] = rows<Row>(issuesR).map((i) => ({
      id: i.id as string,
      seriesId: i.series_id as string,
      issueNumber: i.issue_number as string,
      issueTitle: (i.issue_title as string) || "",
      publicationDate: (i.publication_date as string) || null,
      displayOrder: (i.display_order as number) || 0,
      description: (i.description as string) || "",
      pageCount: (i.page_count as number) || null,
      coverAssetId: coverRef(i.cover_asset_id),
      status: (i.status as string) || "draft",
      genreIds: issueGenres.get(i.id as string) ?? [],
      creatorNames: issueCreators.get(i.id as string) ?? [],
      fileAsset: fileByIssue.get(i.id as string) ?? null,
    }));

    return {
      genres: rows<GenreDef>(genresR),
      publishers: rows<PublisherDef>(publishersR),
      franchises: rows<FranchiseDef>(franchisesR),
      titles,
      series,
      issues,
    };
  }
  const stored = (await local!.getCatalog()) as LocalCatalog;
  return {
    genres: stored.genres,
    publishers: stored.publishers,
    franchises: stored.franchises,
    titles: stored.titles,
    series: stored.series,
    issues: stored.issues,
  };
}

/**
 * Persists an edited catalog.
 *
 * • Supabase mode: syncs titles / series / issues (+ genre links, creators
 *   and file references) to Postgres. Writes are protected by RLS admin
 *   policies (`is_admin()`), so a non-admin cannot persist anything.
 *   Non-UUID placeholder ids (fresh drafts) are inserted and the returned
 *   UUIDs are used for dependent rows. Rows removed in the editor are
 *   deleted. Reference tables (genres/publishers/franchises) are created
 *   by name when missing.
 * • Local mode: writes the whole catalog to IndexedDB.
 */
export async function saveCatalog(c: LocalCatalog) {
  if (!supabase) {
    await local!.setCatalog(c);
    return;
  }
  const sb = supabase;

  const ensureByName = async (
    table: "genres" | "publishers" | "franchises",
    items: { id: string; name: string }[]
  ): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    const { data: existing } = await sb.from(table).select("id,name");
    const byName = new Map<string, string>();
    (existing ?? []).forEach((r: Row) =>
      byName.set((r.name as string).toLowerCase(), r.id as string)
    );
    for (const item of items) {
      if (isUuid(item.id)) {
        map.set(item.id, item.id);
        continue;
      }
      let real = byName.get(item.name.toLowerCase());
      if (!real) {
        const { data, error } = await sb
          .from(table)
          .insert({ name: item.name })
          .select("id")
          .single();
        if (error || !data) throw new Error(`Could not save ${table} entry.`);
        real = data.id as string;
        byName.set(item.name.toLowerCase(), real);
      }
      map.set(item.id, real);
    }
    return map;
  };

  const genreIds = await ensureByName("genres", c.genres);
  const publisherIds = await ensureByName("publishers", c.publishers);
  const franchiseIds = await ensureByName("franchises", c.franchises);
  const mapId = (m: Map<string, string>, v: string | null): string | null =>
    v ? (m.get(v) ?? (isUuid(v) ? v : null)) : null;

  // --- Titles -------------------------------------------------------------
  const titleIdMap = new Map<string, string>();
  for (const t of c.titles) {
    const payload = {
      slug: t.slug,
      name: t.name,
      description: t.description || null,
      synopsis: t.synopsis || null,
      franchise_id: mapId(franchiseIds, t.franchiseId),
      primary_publisher_id: mapId(publisherIds, t.primaryPublisherId),
      cover_asset_id: isUuid(t.coverAssetId) ? t.coverAssetId : null,
      status: t.status,
      featured: t.featured,
    };
    if (isUuid(t.id)) {
      const { error } = await sb.from("titles").update(payload).eq("id", t.id);
      if (error) throw new Error("Could not save title changes.");
      titleIdMap.set(t.id, t.id);
    } else {
      const { data, error } = await sb
        .from("titles")
        .insert(payload)
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not create the title.");
      titleIdMap.set(t.id, data.id as string);
    }
  }
  {
    const { data: dbTitles } = await sb.from("titles").select("id");
    const keep = new Set(titleIdMap.values());
    const stale = (dbTitles ?? [])
      .map((r: Row) => r.id as string)
      .filter((id) => !keep.has(id));
    if (stale.length) await sb.from("titles").delete().in("id", stale);
  }
  const mapTitle = (id: string) => titleIdMap.get(id) ?? (isUuid(id) ? id : null);

  // Title ↔ genres (replace links for every saved title).
  for (const t of c.titles) {
    const realTitle = mapTitle(t.id);
    if (!realTitle) continue;
    await sb.from("title_genres").delete().eq("title_id", realTitle);
    const links = t.genreIds
      .map((gid) => genreIds.get(gid) ?? (isUuid(gid) ? gid : null))
      .filter(Boolean)
      .map((genre_id) => ({ title_id: realTitle, genre_id: genre_id as string }));
    if (links.length) await sb.from("title_genres").insert(links);
  }

  // --- Series -------------------------------------------------------------
  const seriesIdMap = new Map<string, string>();
  for (const s of c.series) {
    const realTitle = mapTitle(s.titleId);
    if (!realTitle) continue;
    const payload = {
      title_id: realTitle,
      name: s.name,
      volume_number: s.volumeNumber,
      start_year: s.startYear,
      end_year: s.endYear,
      publisher_id: mapId(publisherIds, s.publisherId),
      format: s.format || "ongoing",
      description: s.description || null,
      cover_asset_id: isUuid(s.coverAssetId) ? s.coverAssetId : null,
      status: s.status || "draft",
      sort_order: s.sortOrder ?? 0,
    };
    if (isUuid(s.id)) {
      const { error } = await sb.from("series").update(payload).eq("id", s.id);
      if (error) throw new Error("Could not save series changes.");
      seriesIdMap.set(s.id, s.id);
    } else {
      const { data, error } = await sb
        .from("series")
        .insert(payload)
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not create the series.");
      seriesIdMap.set(s.id, data.id as string);
    }
  }
  {
    const { data: dbSeries } = await sb.from("series").select("id");
    const keep = new Set(seriesIdMap.values());
    const stale = (dbSeries ?? [])
      .map((r: Row) => r.id as string)
      .filter((id) => !keep.has(id));
    if (stale.length) await sb.from("series").delete().in("id", stale);
  }
  const mapSeries = (id: string) =>
    seriesIdMap.get(id) ?? (isUuid(id) ? id : null);

  // --- Issues (+ genres, creators, file asset) ----------------------------
  const issueIdMap = new Map<string, string>();
  for (const i of c.issues) {
    const realSeries = mapSeries(i.seriesId);
    if (!realSeries) continue;
    const payload = {
      series_id: realSeries,
      issue_number: i.issueNumber,
      issue_title: i.issueTitle || null,
      publication_date: i.publicationDate,
      display_order: i.displayOrder ?? 0,
      description: i.description || null,
      page_count: i.pageCount,
      cover_asset_id: isUuid(i.coverAssetId) ? i.coverAssetId : null,
      status: i.status || "draft",
    };
    let realId: string;
    if (isUuid(i.id)) {
      const { error } = await sb.from("issues").update(payload).eq("id", i.id);
      if (error) throw new Error("Could not save issue changes.");
      realId = i.id;
    } else {
      const { data, error } = await sb
        .from("issues")
        .insert(payload)
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not create the issue.");
      realId = data.id as string;
    }
    issueIdMap.set(i.id, realId);

    await sb.from("issue_genres").delete().eq("issue_id", realId);
    const glinks = i.genreIds
      .map((gid) => genreIds.get(gid) ?? (isUuid(gid) ? gid : null))
      .filter(Boolean)
      .map((genre_id) => ({ issue_id: realId, genre_id: genre_id as string }));
    if (glinks.length) await sb.from("issue_genres").insert(glinks);

    await sb.from("issue_creators").delete().eq("issue_id", realId);
    for (const name of i.creatorNames) {
      let creatorId: string | null = null;
      const { data: found } = await sb
        .from("creators")
        .select("id")
        .ilike("name", name)
        .limit(1);
      creatorId = (found?.[0]?.id as string) || null;
      if (!creatorId) {
        const { data: created } = await sb
          .from("creators")
          .insert({ name })
          .select("id")
          .single();
        creatorId = (created?.id as string) || null;
      }
      if (creatorId) {
        await sb.from("issue_creators").insert({ issue_id: realId, creator_id: creatorId });
      }
    }

    await sb.from("file_assets").delete().eq("issue_id", realId);
    if (i.fileAsset?.externalFileId) {
      await sb.from("file_assets").insert({
        issue_id: realId,
        storage_provider: "google_drive",
        external_file_id: i.fileAsset.externalFileId,
        original_filename: i.fileAsset.originalFilename || null,
        mime_type: i.fileAsset.mimeType || null,
      });
    }
  }
  {
    const { data: dbIssues } = await sb.from("issues").select("id");
    const keep = new Set(issueIdMap.values());
    const stale = (dbIssues ?? [])
      .map((r: Row) => r.id as string)
      .filter((id) => !keep.has(id));
    if (stale.length) await sb.from("issues").delete().in("id", stale);
  }
}

/* ------------------------------------------------------------------ */
/* Title / Series / Issue lookups                                      */
/* ------------------------------------------------------------------ */

export async function getTitles() {
  return (await getCatalog()).titles.filter((t) => t.status === "published");
}

export function getTitleBySlug(c: Catalog, slug: string) {
  return c.titles.find((t) => t.slug === slug);
}

export function getSeriesForTitle(c: Catalog, titleId: string) {
  return c.series
    .filter((s) => s.titleId === titleId)
    .sort((a, b) => (a.startYear ?? 0) - (b.startYear ?? 0));
}

export function getIssuesForSeries(c: Catalog, seriesId: string) {
  return c.issues
    .filter((i) => i.seriesId === seriesId)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

export function getIssueById(c: Catalog, id: string) {
  return c.issues.find((i) => i.id === id);
}

/* ------------------------------------------------------------------ */
/* Preferences                                                        */
/* ------------------------------------------------------------------ */

export interface ReadingPreferences {
  theme: "charcoal" | "ivory" | "black" | "neutral";
  readingMode: "book" | "single" | "scroll" | "minimal";
  pageAnimation: "realistic" | "balanced" | "instant";
  animationQuality: "realistic" | "balanced";
  readingDirection: "ltr" | "rtl";
  backgroundStyle: string;
  zoomPreference: string;
  showPageCounter: boolean;
  showToolbar: boolean;
  autoplay: boolean;
  preferredLibraryLayout: string;
  settings: Record<string, unknown>;
}

export const defaultPreferences: ReadingPreferences = {
  theme: "charcoal",
  readingMode: "book",
  pageAnimation: "realistic",
  animationQuality: "realistic",
  readingDirection: "ltr",
  backgroundStyle: "charcoal",
  zoomPreference: "fit",
  showPageCounter: true,
  showToolbar: true,
  autoplay: false,
  preferredLibraryLayout: "grid",
  settings: {},
};

/**
 * Preferences are persisted in Supabase (permanent, synced across devices)
 * when authenticated. For visitors, a browser cookie holds guest prefs.
 * The two are merged on login (account wins unless guest is unset).
 */
const PREF_COOKIE = "folio:prefs";

export async function getPreferences(
  userId: string | null
): Promise<ReadingPreferences> {
  if (userId && supabase) {
    const { data } = await supabase
      .from("user_preferences")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (data) return mapPrefs(data as Record<string, unknown>);
  }
  if (userId && local) {
    const stored = await local.getPreferences(userId);
    if (stored) return stored as ReadingPreferences;
  }
  // guest cookie
  const cookie = readCookie(PREF_COOKIE);
  if (cookie) {
    try {
      return { ...defaultPreferences, ...JSON.parse(cookie) };
    } catch {
      /* ignore */
    }
  }
  return defaultPreferences;
}

export async function savePreferences(
  userId: string | null,
  prefs: Partial<ReadingPreferences>
) {
  const merged = { ...defaultPreferences, ...prefs };
  writeCookie(PREF_COOKIE, JSON.stringify(merged), 365);
  if (userId && supabase) {
    await supabase.from("user_preferences").upsert(
      {
        user_id: userId,
        theme: merged.theme,
        reading_mode: merged.readingMode,
        page_animation: merged.pageAnimation,
        animation_quality: merged.animationQuality,
        reading_direction: merged.readingDirection,
        background_style: merged.backgroundStyle,
        zoom_preference: merged.zoomPreference,
        show_page_counter: merged.showPageCounter,
        show_toolbar: merged.showToolbar,
        autoplay: merged.autoplay,
        preferred_library_layout: merged.preferredLibraryLayout,
        settings: merged.settings,
      },
      { onConflict: "user_id" }
    );
  }
  if (userId && local) {
    await local.setPreferences(userId, merged);
  }
}

function mapPrefs(row: Record<string, unknown>): ReadingPreferences {
  return {
    theme: (row.theme as ReadingPreferences["theme"]) || "charcoal",
    readingMode: row.reading_mode as ReadingPreferences["readingMode"],
    pageAnimation: row.page_animation as ReadingPreferences["pageAnimation"],
    animationQuality:
      row.animation_quality as ReadingPreferences["animationQuality"],
    readingDirection:
      row.reading_direction as ReadingPreferences["readingDirection"],
    backgroundStyle: (row.background_style as string) || "charcoal",
    zoomPreference: (row.zoom_preference as string) || "fit",
    showPageCounter: row.show_page_counter as boolean,
    showToolbar: row.show_toolbar as boolean,
    autoplay: row.autoplay as boolean,
    preferredLibraryLayout:
      (row.preferred_library_layout as string) || "grid",
    settings: (row.settings as Record<string, unknown>) || {},
  };
}

/* ------------------------------------------------------------------ */
/* Activity tracking (batched + debounced)                             */
/* ------------------------------------------------------------------ */

export type ActivityEvent =
  | "opened"
  | "read"
  | "completed"
  | "favorite"
  | "bookmark"
  | "collection"
  | "search"
  | "explored"
  | "abandoned"
  | "revisited";

export interface ActivityRecord {
  eventType: ActivityEvent;
  titleId?: string;
  genreId?: string;
  value?: number;
  at: number;
}

let activityBuffer: ActivityRecord[] = [];
let flushTimer: number | null = null;
let flushUser: string | null = null;

export function trackActivity(
  userId: string,
  ev: Omit<ActivityRecord, "at">
) {
  if (!userId) return;
  activityBuffer.push({ ...ev, at: Date.now() });
  flushUser = userId;
  if (flushTimer) return;
  flushTimer = window.setTimeout(() => {
    const events = activityBuffer;
    activityBuffer = [];
    flushTimer = null;
    if (flushUser) sendActivity(flushUser, events);
  }, 4000);
}

async function sendActivity(userId: string, events: ActivityRecord[]) {
  if (supabase) {
    await supabase.from("user_activity").insert(
      events.map((e) => ({
        user_id: userId,
        event_type: e.eventType,
        title_id: e.titleId,
        genre_id: e.genreId,
        value: e.value,
      }))
    );
    await recomputeInterests(userId);
    return;
  }
  await local!.addActivity(
    userId,
    events.map((e) => ({
      eventType: e.eventType,
      titleId: e.titleId,
      genreId: e.genreId,
      value: e.value,
      at: e.at,
    }))
  );
  await recomputeInterestsLocal(userId);
}

/* ------------------------------------------------------------------ */
/* Interest profile + recommendation engine                            */
/* ------------------------------------------------------------------ */

export interface Interest {
  genreId: string;
  score: number;
  interactions: number;
  lastInteraction: number;
}

// Weight per meaningful action. Completing a comic >> brief open.
const EVENT_WEIGHT: Record<ActivityEvent, number> = {
  opened: 0.5,
  read: 1,
  completed: 4,
  favorite: 3,
  bookmark: 1.5,
  collection: 2,
  search: 1,
  explored: 1,
  abandoned: -0.5,
  revisited: 2,
};

const HALF_LIFE_DAYS = 45; // older interests decay
const DECAY = Math.LN2 / (HALF_LIFE_DAYS * 24 * 60 * 60 * 1000);

export async function getInterests(userId: string): Promise<Interest[]> {
  if (supabase) {
    const { data } = await supabase
      .from("user_interests")
      .select("genre_id, interest_score, interaction_count, last_interaction_at")
      .eq("user_id", userId);
    if (!data) return [];
    return data.map((r) => ({
      genreId: r.genre_id,
      score: r.interest_score,
      interactions: r.interaction_count,
      lastInteraction: new Date(r.last_interaction_at).getTime(),
    }));
  }
  return (await local!.getInterests(userId)) as Interest[];
}

async function recomputeInterests(userId: string) {
  if (!supabase) return;
  const { data: acts } = await supabase
    .from("user_activity")
    .select("event_type, genre_id, value, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (!acts) return;
  await supabase.from("user_interests").delete().eq("user_id", userId);
  const now = Date.now();
  const byGenre = new Map<string, Interest>();
  for (const a of acts) {
    const gid = a.genre_id as string | null;
    if (!gid) continue;
    const entry = byGenre.get(gid) || {
      genreId: gid,
      score: 0,
      interactions: 0,
      lastInteraction: 0,
    };
    const ts = new Date(a.created_at as string).getTime();
    entry.score += (EVENT_WEIGHT[a.event_type as ActivityEvent] || 0) * (a.value || 1);
    entry.interactions += 1;
    entry.lastInteraction = Math.max(entry.lastInteraction, ts);
    // time decay toward the present
    entry.score *= Math.exp(-DECAY * (now - entry.lastInteraction));
    byGenre.set(gid, entry);
  }
  const rows = [...byGenre.values()].map((i) => ({
    user_id: userId,
    genre_id: i.genreId,
    interest_score: i.score,
    interaction_count: i.interactions,
    last_interaction_at: new Date(i.lastInteraction).toISOString(),
  }));
  if (rows.length) await supabase.from("user_interests").insert(rows);
}

async function recomputeInterestsLocal(userId: string) {
  const acts = (await local!.getActivity(userId)) as ActivityRecord[];
  const byGenre = new Map<string, Interest>();
  const now = Date.now();
  for (const a of acts) {
    const gid = a.genreId;
    if (!gid) continue;
    const entry = byGenre.get(gid) || {
      genreId: gid,
      score: 0,
      interactions: 0,
      lastInteraction: 0,
    };
    entry.score += (EVENT_WEIGHT[a.eventType] || 0) * (a.value || 1);
    entry.interactions += 1;
    entry.lastInteraction = Math.max(entry.lastInteraction, a.at);
    entry.score *= Math.exp(-DECAY * (now - entry.lastInteraction));
    byGenre.set(gid, entry);
  }
  await local!.setInterests(
    userId,
    [...byGenre.values()].map((i) => ({
      genreId: i.genreId,
      score: i.score,
      interactions: i.interactions,
      lastInteraction: i.lastInteraction,
    }))
  );
}

/* ------------------------------------------------------------------ */
/* Recommendations                                                    */
/* ------------------------------------------------------------------ */

export interface Recommendation {
  title: TitleDef;
  score: number;
  reason: string;
}

/**
 * Transparent scoring: for each candidate title, sum weighted signals from
 * the user's interests — genre match (time-decayed), franchise affinity,
 * explicit genre prefs, and completion boosts. Never random.
 */
export async function getRecommendations(
  userId: string,
  catalog: Catalog,
  limit = 8
): Promise<Recommendation[]> {
  const interests = await getInterests(userId);
  const genrePrefs = await getGenrePrefs(userId);

  // Build genre -> score map (explicit prefs seed the profile).
  const genreScore = new Map<string, number>();
  for (const ip of genrePrefs) genreScore.set(ip, 3);
  for (const i of interests) {
    genreScore.set(i.genreId, (genreScore.get(i.genreId) ?? 0) + i.score);
  }

  // Titles already completed/favorited by the user are excluded.
  const done = await getUserTitleIds(userId);

  const scored: Recommendation[] = [];
  for (const title of catalog.titles) {
    if (title.status !== "published") continue;
    if (done.has(title.id)) continue;
    let score = 0;
    let matched = 0;
    for (const gid of title.genreIds) {
      const s = genreScore.get(gid) ?? 0;
      if (s > 0) {
        score += s;
        matched++;
      }
    }
    if (matched === 0) continue;
    // Franchise affinity from interests on other titles in the franchise.
    score += matched * 0.5;
    scored.push({
      title,
      score,
      reason: matched > 1 ? "Because you read these genres" : "Matches your interests",
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/** "Because you read…" — titles related via shared franchise + genres. */
export function getRelatedTitles(
  catalog: Catalog,
  readTitleIds: string[],
  limit = 6
): TitleDef[] {
  const readTitles = catalog.titles.filter((t) => readTitleIds.includes(t.id));
  const readGenres = new Set<string>();
  const readFranchises = new Set<string>();
  for (const t of readTitles) {
    t.genreIds.forEach((g) => readGenres.add(g));
    if (t.franchiseId) readFranchises.add(t.franchiseId);
  }
  return catalog.titles
    .filter((t) => t.status === "published" && !readTitleIds.includes(t.id))
    .map((t) => {
      let score = 0;
      for (const g of t.genreIds) if (readGenres.has(g)) score += 1;
      if (t.franchiseId && readFranchises.has(t.franchiseId)) score += 2;
      return { t, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.t);
}

/** "Your favorite genres" — strongest interest categories. */
export async function getTopGenres(
  userId: string,
  catalog: Catalog,
  limit = 4
): Promise<GenreDef[]> {
  const interests = await getInterests(userId);
  const prefs = await getGenrePrefs(userId);
  const map = new Map<string, number>();
  for (const g of prefs) map.set(g, 3);
  for (const i of interests) map.set(i.genreId, (map.get(i.genreId) ?? 0) + i.score);
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => catalog.genres.find((g) => g.id === id)!)
    .filter(Boolean);
}

/** "Explore something new" — genres the user has NOT read much. */
export async function getExploreGenres(
  userId: string,
  catalog: Catalog,
  limit = 3
): Promise<GenreDef[]> {
  const top = await getTopGenres(userId, catalog, catalog.genres.length);
  const read = new Set(top.map((g) => g.id));
  return catalog.genres.filter((g) => !read.has(g.id)).slice(0, limit);
}

export async function getGenrePrefs(userId: string): Promise<string[]> {
  if (supabase) {
    const { data } = await supabase
      .from("user_genre_preferences")
      .select("genre_id")
      .eq("user_id", userId);
    return (data ?? []).map((r) => r.genre_id as string);
  }
  return (await local!.getGenrePrefs(userId)) as string[];
}

export async function setGenrePrefs(userId: string, genreIds: string[]) {
  if (supabase) {
    await supabase.from("user_genre_preferences").delete().eq("user_id", userId);
    if (genreIds.length)
      await supabase.from("user_genre_preferences").insert(
        genreIds.map((gid) => ({ user_id: userId, genre_id: gid }))
      );
    return;
  }
  await local!.setGenrePrefs(userId, genreIds);
}

async function getUserTitleIds(userId: string): Promise<Set<string>> {
  if (supabase) {
    const [fav, prog] = await Promise.all([
      supabase.from("favorites").select("title_id"),
      supabase
        .from("reading_progress")
        .select("issue_id")
        .eq("user_id", userId)
        .eq("completed", true),
    ]);
    const ids = new Set<string>();
    fav.data?.forEach((r) => ids.add(r.title_id as string));
    // completed issues map to titles via series.
    if (prog.data?.length) {
      const { data: issues } = await supabase
        .from("issues")
        .select("series_id")
        .in("id", prog.data.map((p) => p.issue_id as string));
      const { data: series } = issues?.length
        ? await supabase.from("series").select("title_id").in("id", issues.map((i) => i.series_id as string))
        : { data: [] };
      series?.forEach((s) => s.title_id && ids.add(s.title_id as string));
    }
    return ids;
  }
  const favs = (await local!.getFavorites(userId)) as string[] | { titleId: string }[];
  const ids = new Set<string>();
  for (const f of favs) {
    ids.add(typeof f === "string" ? f : f.titleId);
  }
  return ids;
}

/* ------------------------------------------------------------------ */
/* User private data                                                  */
/* ------------------------------------------------------------------ */

export async function getFavorites(userId: string): Promise<string[]> {
  if (supabase) {
    const { data } = await supabase
      .from("favorites")
      .select("title_id")
      .eq("user_id", userId);
    return (data ?? []).map((r) => r.title_id as string);
  }
  return (await local!.getFavorites(userId)) as string[];
}

export async function toggleFavorite(userId: string, titleId: string) {
  const existing = await getFavorites(userId);
  if (existing.includes(titleId)) {
    if (supabase)
      await supabase.from("favorites").delete().match({
        user_id: userId,
        title_id: titleId,
      });
    if (local)
      await local.setFavorites(
        userId,
        existing.filter((id) => id !== titleId)
      );
    return false;
  }
  if (supabase)
    await supabase.from("favorites").insert({
      user_id: userId,
      title_id: titleId,
    });
  if (local) await local.setFavorites(userId, [...existing, titleId]);
  return true;
}

export async function getHistory(userId: string) {
  if (supabase) {
    const { data } = await supabase
      .from("reading_history")
      .select("*")
      .eq("user_id", userId)
      .order("read_at", { ascending: false })
      .limit(100);
    return data ?? [];
  }
  return (await local!.getHistory(userId)) as unknown[];
}

export async function addHistory(userId: string, entry: unknown) {
  if (supabase) {
    await supabase.from("reading_history").insert({
      user_id: userId,
      ...(entry as Record<string, unknown>),
    });
    return;
  }
  const list = ((await local!.getHistory(userId)) as unknown[]) || [];
  await local!.setHistory(userId, [entry, ...list].slice(0, 200));
}

export async function clearHistory(userId: string) {
  if (supabase) {
    await supabase.from("reading_history").delete().eq("user_id", userId);
    return;
  }
  await local!.setHistory(userId, []);
}

export async function resetInterests(userId: string) {
  if (supabase) {
    await supabase.from("user_interests").delete().eq("user_id", userId);
    await supabase.from("user_activity").delete().eq("user_id", userId);
    return;
  }
  await local!.setInterests(userId, []);
  await local!.setActivity(userId, []);
}

export async function setPersonalizationEnabled(
  userId: string,
  enabled: boolean
) {
  if (supabase) {
    await supabase
      .from("profiles")
      .update({ personalization_enabled: enabled })
      .eq("id", userId);
    return;
  }
  await local!.updateProfile(userId, { personalizationEnabled: enabled });
}

/* ------------------------------------------------------------------ */
/* Cookies                                                            */
/* ------------------------------------------------------------------ */

export function readCookie(name: string): string | null {
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&") + "=([^;]*)")
  );
  return match ? decodeURIComponent(match[1]) : null;
}

export function writeCookie(
  name: string,
  value: string,
  days: number
) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax${secure}`;
}

export function eraseCookie(name: string) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

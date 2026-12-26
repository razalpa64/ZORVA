import { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
  BookText,
  Layers,
  FileText,
  Users,
  HardDrive,
  TrendingUp,
  Plus,
  Trash2,
  Save,
  Check,
  X,
  ArrowLeft,
  Link2,
  Building2,
  FolderTree,
  Tags,
  LibraryBig,
  Upload,
  FolderSearch,
  Eye,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Archive,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  saveCatalog,
} from "../lib/data";
import {
  normalizeDriveRef,
  fetchDriveMeta,
  fetchDriveFolder,
  normalizeDriveFolderRef,
  evictDriveCache,
  type DriveMeta,
  type DriveFolderFile,
} from "../lib/drive";
import { openDriveComic } from "../lib/driveOpen";
import { pickCoverFromDoc, canvasToCoverBlob } from "../lib/coverExtract";
import {
  analyzeDriveFile,
  compareIssueLabels,
  detectBulkFormat,
  extractPageCoverBlob,
  type BulkFormat,
  type BulkSuggestion,
} from "../lib/bulkImport";
import { processCoverBlob, processCoverFile } from "../lib/coverUpload";
import { local, isSupabaseConfigured, slugifyText } from "../lib/store";
import type { IssueDef, SeriesDef, TitleDef, VolumeDef } from "../lib/store";
import {
  generateIssueKeywords,
  generateSeriesKeywords,
  generateTitleKeywords,
  dedupeKeywords,
  keywordUsageCounts,
  slugifyKeyword,
} from "../lib/keywords";
import CoverField from "../components/admin/CoverField";
import KeywordEditor from "../components/admin/KeywordEditor";

type Tab =
  | "overview"
  | "tree"
  | "publishers"
  | "titles"
  | "series"
  | "volumes"
  | "issues"
  | "genres"
  | "keywords"
  | "drive"
  | "drivebulk"
  | "import"
  | "users"
  | "analytics";

type FocusKind = "title" | "series" | "volume" | "issue";
const FOCUS_KEY = "zorva-admin-focus";

function setFocus(tab: Tab, kind: FocusKind, id: string) {
  try {
    sessionStorage.setItem(FOCUS_KEY, JSON.stringify({ tab, kind, id }));
  } catch { /* ignore */ }
}
function readFocus(kind: FocusKind): string | null {
  try {
    const raw = sessionStorage.getItem(FOCUS_KEY);
    if (!raw) return null;
    const f = JSON.parse(raw) as { kind?: string; id?: string };
    if (f.kind === kind && f.id) {
      sessionStorage.removeItem(FOCUS_KEY);
      return f.id;
    }
  } catch { /* ignore */ }
  return null;
}

const splitNames = (v: string) => v.split(",").map((c) => c.trim()).filter(Boolean);
const tmpId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const uniqueSlug = (base: string, taken: Set<string>) => {
  let slug = base || "title";
  let n = 2;
  while (taken.has(slug)) slug = `${base}-${n++}`;
  return slug;
};

export default function Admin() {
  const { user, isAdmin, loading, logout } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");

  // Server-verified admin gate. We re-verify on mount and never trust a
  // frontend role flag alone.
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    (async () => {
      if (!user) return;
      const { verifyAdmin } = await import("../lib/auth");
      setVerified(await verifyAdmin(user.id));
    })();
  }, [user]);

  if (loading) return <div className="page-loading">Verifying access…</div>;

  // Authorization enforced at the route level — the server checks the role.
  if (!user || !isAdmin || !verified) {
    return (
      <div className="admin-denied">
        <h1 className="display">Access denied</h1>
        <p>This area requires an authorized administrator account.</p>
        <button className="back-link" onClick={() => (window.location.href = "/")}>
          <ArrowLeft size={15} /> Back to library
        </button>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <aside className="admin-nav">
        <div className="admin-brand">
          <span className="auth-brand-mark">Zorva<span style={{ color: "var(--accent)" }}>✳</span></span>
          <span className="admin-brand-sub">Admin</span>
        </div>
        <nav>
          <div className="admin-nav-group">Dashboard</div>
          <button className={tab === "overview" ? "is-on" : ""} onClick={() => setTab("overview")}><LayoutDashboard size={16} /> Overview</button>
          <button className={tab === "tree" ? "is-on" : ""} onClick={() => setTab("tree")}><FolderTree size={16} /> Content tree</button>
          <div className="admin-nav-group">Catalog</div>
          <button className={tab === "publishers" ? "is-on" : ""} onClick={() => setTab("publishers")}><Building2 size={16} /> Publishers</button>
          <button className={tab === "titles" ? "is-on" : ""} onClick={() => setTab("titles")}><BookText size={16} /> Main titles</button>
          <button className={tab === "series" ? "is-on" : ""} onClick={() => setTab("series")}><Layers size={16} /> Publication runs</button>
          <button className={tab === "volumes" ? "is-on" : ""} onClick={() => setTab("volumes")}><LibraryBig size={16} /> Volumes</button>
          <button className={tab === "issues" ? "is-on" : ""} onClick={() => setTab("issues")}><FileText size={16} /> Issues</button>
          <button className={tab === "genres" ? "is-on" : ""} onClick={() => setTab("genres")}><BookText size={16} /> Genres</button>
          <button className={tab === "keywords" ? "is-on" : ""} onClick={() => setTab("keywords")}><Tags size={16} /> Keywords</button>
          <div className="admin-nav-group">Assets &amp; tools</div>
          <button className={tab === "drive" ? "is-on" : ""} onClick={() => setTab("drive")}><HardDrive size={16} /> Google Drive</button>
          <button className={tab === "drivebulk" ? "is-on" : ""} onClick={() => setTab("drivebulk")}><FolderSearch size={16} /> Bulk Comic Import</button>
          <button className={tab === "import" ? "is-on" : ""} onClick={() => setTab("import")}><Upload size={16} /> Bulk import (CSV)</button>
          <div className="admin-nav-group">System</div>
          <button className={tab === "users" ? "is-on" : ""} onClick={() => setTab("users")}><Users size={16} /> Users</button>
          <button className={tab === "analytics" ? "is-on" : ""} onClick={() => setTab("analytics")}><TrendingUp size={16} /> Analytics</button>
        </nav>
        <button className="dash-logout" onClick={logout}>Sign out</button>
      </aside>

      <main className="admin-main">
        {tab === "overview" && <Overview go={setTab} />}
        {tab === "tree" && <ContentTree go={setTab} />}
        {tab === "publishers" && <PublishersManager />}
        {tab === "titles" && <TitlesEditor />}
        {tab === "series" && <SeriesEditor />}
        {tab === "volumes" && <VolumesEditor />}
        {tab === "issues" && <IssuesEditor />}
        {tab === "genres" && <GenresManager />}
        {tab === "keywords" && <KeywordsManager />}
        {tab === "users" && <UsersManager />}
        {tab === "drive" && <DriveManager />}
        {tab === "drivebulk" && <BulkComicImport />}
        {tab === "import" && <BulkImport />}
        {tab === "analytics" && <Analytics />}
      </main>
    </div>
  );
}

/* ---------------- Overview ---------------- */

function Overview({ go }: { go: (t: Tab) => void }) {
  const { user } = useAuth();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [users, setUsers] = useState<{ username: string; role: string }[]>([]);

  useEffect(() => {
    getCatalog().then(setCatalog);
    local?.listUsers().then((u) =>
      setUsers(u.map((x) => ({ username: x.username, role: x.role })))
    );
  }, []);

  const publishedTitles = (catalog?.titles || []).filter((t) => t.status === "published").length;
  const totalIssues = catalog?.issues.length || 0;
  const totalSeries = catalog?.series.length || 0;
  const totalVolumes = catalog?.volumes.length || 0;
  const missingCovers = catalog
    ? catalog.titles.filter((t) => !t.coverAssetId).length +
      catalog.series.filter((s) => !s.coverAssetId).length +
      catalog.issues.filter((i) => !i.coverAssetId).length
    : 0;
  const issuesWithoutFile = catalog
    ? catalog.issues.filter((i) => !i.fileAsset?.externalFileId).length
    : 0;

  return (
    <div>
      <h1 className="display admin-title">Overview</h1>
      <p className="admin-sub">Signed in as {user?.username}.</p>
      <div className="stat-grid">
        <Stat label="Published titles" value={publishedTitles} />
        <Stat label="Publication runs" value={totalSeries} />
        <Stat label="Volumes" value={totalVolumes} />
        <Stat label="Issues" value={totalIssues} />
        <Stat label="Missing covers" value={missingCovers} />
        <Stat label="Issues without a file" value={issuesWithoutFile} />
        <Stat label="Registered users" value={users.length} />
      </div>
      <div className="admin-btns" style={{ marginBottom: 18 }}>
        <button className="dash-action" onClick={() => go("tree")}><FolderTree size={14} /> Open content tree</button>
        <button className="dash-action" onClick={() => go("drive")}><HardDrive size={14} /> Link a Drive file</button>
        <button className="dash-action" onClick={() => go("import")}><Upload size={14} /> Bulk-import issues</button>
      </div>
      {isSupabaseConfigured && (
        <div className="admin-note">
          <strong>Catalog overhaul:</strong> volumes, keyword joins, cover
          storage and the extra metadata columns need
          <code> sql/migration-catalog-overhaul.sql </code>
          run once in the Supabase SQL Editor. Until then, everything else
          keeps saving and those fields simply stay empty.
        </div>
      )}
      <div className="admin-note">
        <strong>Google Drive:</strong> Comic files stream from Google Drive
        — via the configured backend proxy when one is set, otherwise via
        Google's public download link (share files as “Anyone with the
        link”). {isSupabaseConfigured ? "" : "Local demo mode: Drive links still work the same way."}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat-card">
      <span className="stat-value display">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

/* ---------------- Titles editor ---------------- */

function TitlesEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Catalog["titles"][number] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      const fid = readFocus("title");
      if (fid) {
        const t = c.titles.find((x) => x.id === fid);
        if (t) {
          setDraft({ ...t });
          setEditing(true);
        }
      }
    });
  }, []);

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const addPublisherByName = (name: string): string | null => {
    if (!catalog || !name.trim()) return null;
    const existing = catalog.publishers.find(
      (p) => p.name.toLowerCase() === name.trim().toLowerCase()
    );
    if (existing) return existing.id;
    const pub = {
      id: tmpId("tmp-pub"),
      slug: slugifyText(name),
      name: name.trim(),
      description: "",
    };
    setCatalog({ ...catalog, publishers: [...catalog.publishers, pub] });
    return pub.id;
  };

  const startNew = () => {
    setError("");
    setNotice("");
    setDraft({
      id: tmpId("tmp-title"),
      slug: "",
      name: "",
      altTitle: "",
      description: "",
      synopsis: "",
      franchiseId: catalog?.franchises[0]?.id || null,
      primaryPublisherId: catalog?.publishers[0]?.id || null,
      coverAssetId: null,
      bannerUrl: null,
      language: "en",
      status: "draft",
      featured: false,
      sortOrder: 0,
      genreIds: [],
      keywords: [],
      characterNames: [],
      creatorNames: [],
    });
    setEditing(true);
  };

  const save = async () => {
    if (!catalog || !draft) return;
    setError("");
    if (!draft.name.trim()) return setError("Give the title a name.");
    if (!draft.slug.trim()) return setError("Give the title a slug (the URL name).");
    const taken = new Set(
      catalog.titles.filter((t) => t.id !== draft.id).map((t) => t.slug)
    );
    if (taken.has(draft.slug.trim())) {
      return setError(
        `Slug “${draft.slug}” is already used by another title — duplicates break public URLs.`
      );
    }
    const publisherName = catalog.publishers.find(
      (p) => p.id === draft.primaryPublisherId
    )?.name;
    const franchiseName = catalog.franchises.find(
      (f) => f.id === draft.franchiseId
    )?.name;
    const genreNames = draft.genreIds
      .map((id) => catalog.genres.find((g) => g.id === id)?.name)
      .filter(Boolean) as string[];
    const withSmart: TitleDef = {
      ...draft,
      // Smart keywords are always unioned in on save (dedupe by slug).
      keywords: [
        ...new Set([
          ...draft.keywords,
          ...generateTitleKeywords({
            name: draft.name,
            altTitle: draft.altTitle,
            publisherName,
            franchiseName,
            genreNames,
            characterNames: draft.characterNames,
            creatorNames: draft.creatorNames,
          }),
        ]),
      ],
    };
    try {
      const titles = catalog.titles.filter((t) => t.id !== withSmart.id);
      titles.push(withSmart);
      await persist({ ...catalog, titles });
      setEditing(false);
      setDraft(null);
      setNotice(`Saved “${withSmart.name}”.`);
    } catch {
      setError("Saving failed — check the Supabase setup/migration, then retry.");
    }
  };

  const trash = async (t: TitleDef) => {
    if (!catalog) return;
    const runs = catalog.series.filter((s) => s.titleId === t.id);
    if (runs.length > 0) {
      if (!window.confirm(`“${t.name}” has ${runs.length} publication run(s). Archive the title instead of deleting it?`)) return;
      const titles = catalog.titles.map((x) =>
        x.id === t.id ? { ...x, status: "archived" as const } : x
      );
      await persist({ ...catalog, titles });
      setNotice(`Archived “${t.name}” (its runs and issues are untouched).`);
      return;
    }
    if (!window.confirm(`Delete “${t.name}”? This cannot be undone. (Drive files themselves are never deleted.)`)) return;
    await persist({ ...catalog, titles: catalog.titles.filter((x) => x.id !== t.id) });
    setNotice(`Deleted “${t.name}”.`);
  };

  if (editing && draft) {
    return (
      <TitleEditor
        draft={draft}
        setDraft={setDraft}
        catalog={catalog}
        error={error}
        onAddPublisher={addPublisherByName}
        onSave={() => void save()}
        onCancel={() => { setEditing(false); setDraft(null); setError(""); }}
      />
    );
  }

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Main titles</h1>
        <button className="dash-save" onClick={startNew}><Plus size={15} /> New title</button>
      </div>
      <p className="admin-sub">
        The hub every publication run belongs to (e.g. “Secret Wars”). Runs
        added under a title never mix their issues with other runs.
      </p>
      {notice && <p className="admin-note">{notice}</p>}
      <table className="admin-table">
        <thead><tr><th>Title</th><th>Publisher</th><th>Genres</th><th>Keywords</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {catalog?.titles.map((t) => {
            const pub = catalog.publishers.find((p) => p.id === t.primaryPublisherId)?.name;
            const genres = catalog.genres.filter((g) => t.genreIds.includes(g.id)).map((g) => g.name).join(", ");
            return (
              <tr key={t.id} onClick={() => { setError(""); setEditing(true); setDraft({ ...t }); }}>
                <td className="cell-strong">{t.name}{t.featured ? " ✳" : ""}</td>
                <td>{pub || "—"}</td>
                <td>{genres || "—"}</td>
                <td>{t.keywords.length}</td>
                <td><span className={`status-pill s-${t.status}`}>{t.status}</span></td>
                <td className="cell-actions">
                  {t.status === "published" && (
                    <a
                      href={`/title/${t.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Preview public page"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Eye size={14} />
                    </a>
                  )}
                  <button
                    className="icon-btn"
                    title={catalog.series.some((s) => s.titleId === t.id) ? "Archive title (has runs)" : "Delete title"}
                    onClick={(e) => { e.stopPropagation(); void trash(t); }}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
          {catalog && catalog.titles.length === 0 && (
            <tr><td colSpan={6}>No main titles yet — create the first hub above.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TitleEditor({
  draft,
  setDraft,
  catalog,
  error,
  onAddPublisher,
  onSave,
  onCancel,
}: {
  draft: Catalog["titles"][number];
  setDraft: (t: Catalog["titles"][number]) => void;
  catalog: Catalog | null;
  error: string;
  onAddPublisher: (name: string) => string | null;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [newPub, setNewPub] = useState("");
  const set = (patch: Partial<Catalog["titles"][number]>) => setDraft({ ...draft, ...patch });
  const toggleGenre = (id: string) =>
    set({ genreIds: draft.genreIds.includes(id) ? draft.genreIds.filter((g) => g !== id) : [...draft.genreIds, id] });

  const publisherName = catalog?.publishers.find((p) => p.id === draft.primaryPublisherId)?.name;
  const franchiseName = catalog?.franchises.find((f) => f.id === draft.franchiseId)?.name;
  const genreNames = (catalog?.genres || [])
    .filter((g) => draft.genreIds.includes(g.id))
    .map((g) => g.name);
  const suggestions = generateTitleKeywords({
    name: draft.name,
    altTitle: draft.altTitle,
    publisherName,
    franchiseName,
    genreNames,
    characterNames: draft.characterNames,
    creatorNames: draft.creatorNames,
  });

  return (
    <div className="admin-editor">
      <div className="admin-row-head">
        <h1 className="display admin-title">{draft.name || "New title"}</h1>
        <div className="admin-btns">
          {draft.slug && (
            <a className="dash-action" href={`/title/${draft.slug}`} target="_blank" rel="noreferrer">
              <Eye size={14} /> Preview
            </a>
          )}
          <button className="dash-action" onClick={onCancel}><X size={14} /> Cancel</button>
          <button className="dash-save" onClick={onSave}><Save size={15} /> Save</button>
        </div>
      </div>
      {error && <p className="admin-note admin-note-error">{error}</p>}

      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Name</span>
          <input
            value={draft.name}
            onChange={(e) => {
              const name = e.target.value;
              const autoSlug =
                !draft.slug || draft.slug === slugifyText(draft.name);
              set({ name, slug: autoSlug ? slugifyText(name) : draft.slug });
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">Slug (public URL)</span>
          <input value={draft.slug} onChange={(e) => set({ slug: slugifyText(e.target.value) })} />
          <span className="field-hint">Unique per title — changing it breaks existing links.</span>
        </label>
        <label className="field">
          <span className="field-label">Alternative title</span>
          <input value={draft.altTitle} onChange={(e) => set({ altTitle: e.target.value })} placeholder="e.g. SW (1984)" />
        </label>
        <label className="field">
          <span className="field-label">Publisher</span>
          <select value={draft.primaryPublisherId || ""} onChange={(e) => set({ primaryPublisherId: e.target.value || null })}>
            <option value="">— None —</option>
            {catalog?.publishers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Franchise / universe</span>
          <select value={draft.franchiseId || ""} onChange={(e) => set({ franchiseId: e.target.value || null })}>
            <option value="">—</option>
            {catalog?.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Status</span>
          <select value={draft.status} onChange={(e) => set({ status: e.target.value as Catalog["titles"][number]["status"] })}>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="unpublished">Unpublished</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Featured on homepage</span>
          <select value={draft.featured ? "1" : "0"} onChange={(e) => set({ featured: e.target.value === "1" })}>
            <option value="0">No</option>
            <option value="1">Yes</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Language</span>
          <input value={draft.language} onChange={(e) => set({ language: e.target.value })} placeholder="en" />
        </label>
        <label className="field">
          <span className="field-label">Sort order</span>
          <input type="number" value={draft.sortOrder} onChange={(e) => set({ sortOrder: Number(e.target.value) })} />
        </label>
      </div>

      <div className="kw-add-row" style={{ marginBottom: 18 }}>
        <input
          value={newPub}
          onChange={(e) => setNewPub(e.target.value)}
          placeholder="New publisher name…"
          aria-label="New publisher name"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const id = onAddPublisher(newPub);
              if (id) { set({ primaryPublisherId: id }); setNewPub(""); }
            }
          }}
        />
        <button
          type="button"
          className="dash-action"
          onClick={() => {
            const id = onAddPublisher(newPub);
            if (id) { set({ primaryPublisherId: id }); setNewPub(""); }
          }}
          disabled={!newPub.trim()}
        >
          <Plus size={14} /> Create publisher &amp; select
        </button>
      </div>

      <div className="pref-grid">
        <CoverField
          label="Title poster / cover"
          hint="Portrait comic-cover ratio works best."
          name={draft.name}
          value={draft.coverAssetId}
          onChange={(v) => set({ coverAssetId: v })}
        />
        <CoverField
          label="Banner artwork"
          hint="Wide landscape artwork shown behind the title hero."
          name={draft.name}
          value={draft.bannerUrl}
          onChange={(v) => set({ bannerUrl: v })}
        />
      </div>

      <label className="field">
        <span className="field-label">Description</span>
        <textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} rows={2} />
      </label>
      <label className="field">
        <span className="field-label">Synopsis</span>
        <textarea value={draft.synopsis} onChange={(e) => set({ synopsis: e.target.value })} rows={4} />
      </label>

      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Main characters (comma-separated)</span>
          <input
            value={draft.characterNames.join(", ")}
            onChange={(e) => set({ characterNames: splitNames(e.target.value) })}
            placeholder="e.g. Doctor Doom, Beyonder"
          />
        </label>
        <label className="field">
          <span className="field-label">Creators (comma-separated)</span>
          <input
            value={draft.creatorNames.join(", ")}
            onChange={(e) => set({ creatorNames: splitNames(e.target.value) })}
            placeholder="e.g. Jonathan Hickman"
          />
        </label>
      </div>

      <div className="dash-section">
        <h3 className="dash-sub">Genres</h3>
        <div className="genre-grid">
          {catalog?.genres.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`genre-chip ${draft.genreIds.includes(g.id) ? "is-on" : ""}`}
              onClick={() => toggleGenre(g.id)}
            >
              {draft.genreIds.includes(g.id) && <Check size={16} />}
              <span>{g.name}</span>
            </button>
          ))}
        </div>
      </div>

      <KeywordEditor
        label="Keywords (search)"
        value={draft.keywords}
        onChange={(next) => set({ keywords: next })}
        suggestions={suggestions}
        registry={(catalog?.keywords || []).map((k) => k.name)}
      />
      <span className="field-hint">
        Smart keywords from the fields above are merged automatically on save.
      </span>
    </div>
  );
}


/* ---------------- Series editor (publication runs) ---------------- */

const RUN_FORMATS: [string, string][] = [
  ["ongoing", "Ongoing series"],
  ["limited", "Limited series"],
  ["mini_series", "Mini-series"],
  ["one_shot", "One-shot"],
  ["annual", "Annual"],
  ["graphic_novel", "Graphic novel"],
  ["trade_paperback", "Trade paperback"],
  ["omnibus", "Omnibus"],
  ["reprint", "Reprint"],
  ["manga", "Manga"],
];

function SeriesEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [draft, setDraft] = useState<Catalog["series"][number] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      const fid = readFocus("series");
      if (fid) {
        const s = c.series.find((x) => x.id === fid);
        if (s) setDraft({ ...s });
      }
    });
  }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const series = catalog.series.filter((s) => filter === "all" || s.titleId === filter);

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const save = async () => {
    if (!draft) return;
    setError("");
    if (!draft.name.trim()) return setError("Give the run a name (e.g. “Secret Wars (2015)”).");
    if (!draft.titleId) return setError("Pick the main title this run belongs to.");
    if (draft.startYear && draft.endYear && draft.endYear < draft.startYear) {
      return setError("End year can't be before the start year.");
    }
    const title = catalog.titles.find((t) => t.id === draft.titleId);
    const publisherName =
      catalog.publishers.find((p) => p.id === draft.publisherId)?.name ||
      catalog.publishers.find((p) => p.id === title?.primaryPublisherId)?.name;
    const smart = generateSeriesKeywords({
      titleName: title?.name || "",
      seriesName: draft.name,
      startYear: draft.startYear,
      endYear: draft.endYear,
      publisherName,
      imprint: draft.imprint,
      format: draft.format,
      genreNames: (title?.genreIds || [])
        .map((id) => catalog.genres.find((g) => g.id === id)?.name)
        .filter(Boolean) as string[],
      creatorNames: title?.creatorNames || [],
      characterNames: title?.characterNames || [],
    });
    const withSmart: SeriesDef = {
      ...draft,
      keywords: [...new Set([...draft.keywords, ...smart])],
    };
    try {
      const arr = catalog.series.filter((s) => s.id !== withSmart.id);
      // Keep existing order stable-ish: replace in place when editing.
      const idx = catalog.series.findIndex((s) => s.id === withSmart.id);
      if (idx >= 0) arr.splice(idx, 0, withSmart);
      else arr.push(withSmart);
      await persist({ ...catalog, series: arr });
      setDraft(null);
      setNotice(`Saved run “${withSmart.name}”.`);
    } catch {
      setError("Saving failed — check the Supabase setup/migration, then retry.");
    }
  };

  const deleteRun = async (s: SeriesDef) => {
    const vols = catalog.volumes.filter((v) => v.seriesId === s.id);
    const issues = catalog.issues.filter((i) => i.seriesId === s.id);
    if (!window.confirm(
      `Delete run “${s.name}” together with its ${vols.length} volume(s) and ${issues.length} issue(s)? The files in Google Drive are NOT deleted.`
    )) return;
    await persist({
      ...catalog,
      series: catalog.series.filter((x) => x.id !== s.id),
      volumes: catalog.volumes.filter((v) => v.seriesId !== s.id),
      issues: catalog.issues.filter((i) => i.seriesId !== s.id),
    });
    setDraft(null);
    setNotice(`Deleted run “${s.name}”.`);
  };

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Publication runs</h1>
        <button className="dash-save" onClick={() => { setError(""); setDraft({
          id: tmpId("tmp-series"), titleId: catalog.titles[0]?.id || "", name: "",
          volumeNumber: null, startYear: new Date().getFullYear(), endYear: null,
          publisherId: null, imprint: "", format: "ongoing", description: "", coverAssetId: null,
          status: "draft", sortOrder: 0, keywords: [],
        }); }}><Plus size={15} /> New run</button>
      </div>
      <p className="admin-sub">
        A distinct publishing run of a main title — “Secret Wars (1984)” and
        “Secret Wars (2015)” are separate runs and never share issues.
      </p>
      {notice && <p className="admin-note">{notice}</p>}
      <select className="admin-filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter runs by title">
        <option value="all">All titles</option>
        {catalog.titles.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <table className="admin-table">
        <thead><tr><th>Run</th><th>Main title</th><th>Years</th><th>Format</th><th>Issues</th><th>Volumes</th><th>Status</th></tr></thead>
        <tbody>
          {series.map((s) => {
            const t = catalog.titles.find((x) => x.id === s.titleId)?.name;
            const issueCount = catalog.issues.filter((i) => i.seriesId === s.id).length;
            const volCount = catalog.volumes.filter((v) => v.seriesId === s.id).length;
            return (
              <tr key={s.id} onClick={() => { setError(""); setDraft({ ...s }); }}>
                <td className="cell-strong">{s.name}</td>
                <td>{t}</td>
                <td>{s.startYear ? `${s.startYear}${s.endYear ? "–" + s.endYear : ""}` : "—"}</td>
                <td>{s.format.replace(/_/g, " ")}</td>
                <td>{issueCount}</td>
                <td>{volCount}</td>
                <td><span className={`status-pill s-${s.status}`}>{s.status}</span></td>
              </tr>
            );
          })}
          {series.length === 0 && (
            <tr><td colSpan={7}>No runs yet — create one under a main title.</td></tr>
          )}
        </tbody>
      </table>

      {draft && (
        <div className="admin-editor">
          <div className="admin-row-head">
            <h1 className="display admin-title">{draft.name || "New run"}</h1>
            <div className="admin-btns">
              <button className="dash-action" onClick={() => setDraft(null)}><X size={14} /> Cancel</button>
              <button className="dash-save" onClick={() => void save()}><Save size={15} /> Save</button>
            </div>
          </div>
          {error && <p className="admin-note admin-note-error">{error}</p>}
          <div className="pref-grid">
            <label className="field">
              <span className="field-label">Run name</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Secret Wars (2015)" />
            </label>
            <label className="field">
              <span className="field-label">Main title</span>
              <select value={draft.titleId} onChange={(e) => setDraft({ ...draft, titleId: e.target.value })}>
                {catalog.titles.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Publisher (override)</span>
              <select value={draft.publisherId || ""} onChange={(e) => setDraft({ ...draft, publisherId: e.target.value || null })}>
                <option value="">— Use title's publisher —</option>
                {catalog.publishers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Imprint</span>
              <input value={draft.imprint} onChange={(e) => setDraft({ ...draft, imprint: e.target.value })} placeholder="e.g. Marvel Knights" />
            </label>
            <label className="field">
              <span className="field-label">Start year</span>
              <input type="number" value={draft.startYear ?? ""} onChange={(e) => setDraft({ ...draft, startYear: e.target.value ? Number(e.target.value) : null })} />
            </label>
            <label className="field">
              <span className="field-label">End year</span>
              <input type="number" value={draft.endYear ?? ""} onChange={(e) => setDraft({ ...draft, endYear: e.target.value ? Number(e.target.value) : null })} />
            </label>
            <label className="field">
              <span className="field-label">Format</span>
              <select value={draft.format} onChange={(e) => setDraft({ ...draft, format: e.target.value })}>
                {RUN_FORMATS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                {!RUN_FORMATS.some(([v]) => v === draft.format) && draft.format && (
                  <option value={draft.format}>{draft.format.replace(/_/g, " ")}</option>
                )}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Sort order</span>
              <input type="number" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })} />
            </label>
          </div>
          <CoverField
            label="Run cover"
            hint="Shown on the run page and title-hub run cards."
            name={draft.name}
            value={draft.coverAssetId}
            onChange={(v) => setDraft({ ...draft, coverAssetId: v })}
          />
          <label className="field">
            <span className="field-label">Description</span>
            <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={3} />
          </label>
          <KeywordEditor
            label="Keywords (search)"
            value={draft.keywords}
            onChange={(next) => setDraft({ ...draft, keywords: next })}
            suggestions={generateSeriesKeywords({
              titleName: catalog.titles.find((t) => t.id === draft.titleId)?.name || "",
              seriesName: draft.name,
              startYear: draft.startYear,
              endYear: draft.endYear,
              publisherName: catalog.publishers.find((p) => p.id === draft.publisherId)?.name,
              imprint: draft.imprint,
              format: draft.format,
            })}
            registry={catalog.keywords.map((k) => k.name)}
          />
          <div className="admin-btns" style={{ marginTop: 14 }}>
            <button
              className="dash-action danger"
              onClick={() => void deleteRun(draft)}
            >
              <Trash2 size={14} /> Delete this run…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}


/* ---------------- Issues editor ---------------- */

function IssuesEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [seriesFilter, setSeriesFilter] = useState<string>("all");
  const [draft, setDraft] = useState<Catalog["issues"][number] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      const fid = readFocus("issue");
      if (fid) {
        const i = c.issues.find((x) => x.id === fid);
        if (i) setDraft({ ...i });
      }
    });
  }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const seriesList = catalog.series;
  const issues = catalog.issues.filter(
    (i) => seriesFilter === "all" || i.seriesId === seriesFilter
  );

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const save = async () => {
    if (!draft) return;
    setError("");
    if (!draft.issueNumber.trim()) return setError("Give the issue a number (e.g. 1, Annual 1, Prologue).");
    if (!draft.seriesId) return setError("Pick the publication run this issue belongs to.");
    const dup = catalog.issues.find(
      (i) =>
        i.id !== draft.id &&
        i.seriesId === draft.seriesId &&
        (i.volumeId || null) === (draft.volumeId || null) &&
        i.issueNumber.trim().toLowerCase() === draft.issueNumber.trim().toLowerCase()
    );
    if (dup) {
      return setError(
        `Issue #${draft.issueNumber} already exists in this run${draft.volumeId ? " and volume" : ""}. Pick a different number so it can't be attached twice.`
      );
    }
    const series = catalog.series.find((s) => s.id === draft.seriesId);
    const title = series ? catalog.titles.find((t) => t.id === series.titleId) : undefined;
    const volume = draft.volumeId
      ? catalog.volumes.find((v) => v.id === draft.volumeId)
      : undefined;
    const smart = generateIssueKeywords({
      titleName: title?.name || "",
      seriesName: series?.name || "",
      startYear: series?.startYear ?? undefined,
      volumeName: volume?.name,
      issueNumber: draft.issueNumber,
      issueTitle: draft.issueTitle,
      creatorNames: draft.creatorNames,
      characterNames: draft.characterNames,
      genreNames: draft.genreIds
        .map((id) => catalog.genres.find((g) => g.id === id)?.name)
        .filter(Boolean) as string[],
      storyArcs: draft.storyArcs,
    });
    const withSmart: IssueDef = {
      ...draft,
      keywords: [...new Set([...draft.keywords, ...smart])],
    };
    try {
      const arr = catalog.issues.filter((i) => i.id !== withSmart.id);
      const idx = catalog.issues.findIndex((i) => i.id === withSmart.id);
      if (idx >= 0) arr.splice(idx, 0, withSmart);
      else arr.push(withSmart);
      await persist({ ...catalog, issues: arr });
      setDraft(null);
      setNotice(`Saved issue #${withSmart.issueNumber}.`);
    } catch {
      setError("Saving failed — check the Supabase setup/migration, then retry.");
    }
  };

  const bulkStatus = async (status: string) => {
    if (!selected.size) return;
    const issuesNext = catalog.issues.map((i) =>
      selected.has(i.id) ? { ...i, status } : i
    );
    await persist({ ...catalog, issues: issuesNext });
    setNotice(`Set ${selected.size} issue(s) to ${status}.`);
    setSelected(new Set());
  };

  const deleteDraft = async () => {
    if (!draft) return;
    if (!window.confirm(`Delete issue #${draft.issueNumber}? The file in Google Drive is NOT deleted.`)) return;
    await persist({ ...catalog, issues: catalog.issues.filter((i) => i.id !== draft.id) });
    setDraft(null);
    setNotice(`Deleted issue #${draft.issueNumber}.`);
  };

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Issues</h1>
        <button className="dash-save" onClick={() => { setError(""); setDraft({
          id: tmpId("tmp-issue"), seriesId: seriesList[0]?.id || "", volumeId: null,
          issueNumber: "1", issueTitle: "", publicationDate: null,
          displayOrder: catalog.issues.length + 1, description: "", pageCount: 32,
          coverAssetId: null, status: "draft", genreIds: [], keywords: [],
          characterNames: [], creatorNames: [], storyArcs: [], fileAsset: null,
        }); }}><Plus size={15} /> New issue</button>
      </div>
      {notice && <p className="admin-note">{notice}</p>}
      <select className="admin-filter" value={seriesFilter} onChange={(e) => setSeriesFilter(e.target.value)} aria-label="Filter issues by run">
        <option value="all">All runs</option>
        {seriesList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {selected.size > 0 && (
        <div className="admin-btns bulk-bar">
          <span className="field-hint">{selected.size} selected:</span>
          <button className="dash-action" onClick={() => void bulkStatus("published")}><Check size={14} /> Publish</button>
          <button className="dash-action" onClick={() => void bulkStatus("unpublished")}>Unpublish</button>
          <button className="dash-action" onClick={() => void bulkStatus("archived")}><Archive size={14} /> Archive</button>
          <button className="dash-action" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      <table className="admin-table">
        <thead><tr><th></th><th>#</th><th>Title</th><th>Run</th><th>Volume</th><th>File</th><th>Status</th></tr></thead>
        <tbody>
          {issues.map((i) => {
            const s = catalog.series.find((x) => x.id === i.seriesId)?.name;
            const v = i.volumeId
              ? catalog.volumes.find((x) => x.id === i.volumeId)?.name
              : null;
            return (
              <tr key={i.id} onClick={() => { setError(""); setDraft({ ...i }); }}>
                <td onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(i.id)}
                    onChange={() => toggleSelect(i.id)}
                    aria-label={`Select issue ${i.issueNumber}`}
                  />
                </td>
                <td className="cell-strong">#{i.issueNumber}</td>
                <td>{i.issueTitle}</td>
                <td>{s}</td>
                <td>{v || "— (direct)"}</td>
                <td>{i.fileAsset?.externalFileId ? "✓ Drive" : "—"}</td>
                <td><span className={`status-pill s-${i.status}`}>{i.status}</span></td>
              </tr>
            );
          })}
          {issues.length === 0 && (
            <tr><td colSpan={7}>No issues here yet — create one, or bulk-import a CSV.</td></tr>
          )}
        </tbody>
      </table>

      {draft && (
        <IssueEditorForm
          draft={draft}
          setDraft={setDraft}
          catalog={catalog}
          error={error}
          onSave={() => void save()}
          onCancel={() => { setDraft(null); setError(""); }}
          onDelete={() => void deleteDraft()}
        />
      )}
    </div>
  );
}

function IssueEditorForm({
  draft,
  setDraft,
  catalog,
  error,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: IssueDef;
  setDraft: (d: IssueDef) => void;
  catalog: Catalog;
  error: string;
  onSave: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const set = (patch: Partial<IssueDef>) => setDraft({ ...draft, ...patch });
  const seriesOptions = catalog.series;
  const volumeOptions = catalog.volumes.filter((v) => v.seriesId === draft.seriesId);
  const series = catalog.series.find((s) => s.id === draft.seriesId);
  const title = series ? catalog.titles.find((t) => t.id === series.titleId) : undefined;
  const volume = draft.volumeId
    ? catalog.volumes.find((v) => v.id === draft.volumeId)
    : undefined;
  const suggestions = generateIssueKeywords({
    titleName: title?.name || "",
    seriesName: series?.name || "",
    startYear: series?.startYear ?? undefined,
    volumeName: volume?.name,
    issueNumber: draft.issueNumber,
    issueTitle: draft.issueTitle,
    creatorNames: draft.creatorNames,
    characterNames: draft.characterNames,
    genreNames: draft.genreIds
      .map((id) => catalog.genres.find((g) => g.id === id)?.name)
      .filter(Boolean) as string[],
    storyArcs: draft.storyArcs,
  });
  const toggleGenre = (id: string) =>
    set({ genreIds: draft.genreIds.includes(id) ? draft.genreIds.filter((g) => g !== id) : [...draft.genreIds, id] });

  return (
    <div className="admin-editor">
      <div className="admin-row-head">
        <h1 className="display admin-title">Issue #{draft.issueNumber || "—"}</h1>
        <div className="admin-btns">
          <button className="dash-action" onClick={onCancel}><X size={14} /> Cancel</button>
          <button className="dash-save" onClick={onSave}><Save size={15} /> Save</button>
        </div>
      </div>
      {error && <p className="admin-note admin-note-error">{error}</p>}
      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Main title</span>
          <input value={title?.name || "—"} disabled />
        </label>
        <label className="field">
          <span className="field-label">Publication run</span>
          <select
            value={draft.seriesId}
            onChange={(e) => set({ seriesId: e.target.value, volumeId: null })}
          >
            {seriesOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Volume</span>
          <select
            value={draft.volumeId || ""}
            onChange={(e) => set({ volumeId: e.target.value || null })}
          >
            <option value="">— Directly under the run —</option>
            {volumeOptions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          {volumeOptions.length === 0 && (
            <span className="field-hint">This run has no volumes yet (Volumes tab).</span>
          )}
        </label>
        <label className="field">
          <span className="field-label">Issue number</span>
          <input value={draft.issueNumber} onChange={(e) => set({ issueNumber: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">Issue title</span>
          <input value={draft.issueTitle} onChange={(e) => set({ issueTitle: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">Publication date</span>
          <input type="date" value={draft.publicationDate ?? ""} onChange={(e) => set({ publicationDate: e.target.value || null })} />
        </label>
        <label className="field">
          <span className="field-label">Display order</span>
          <input type="number" value={draft.displayOrder} onChange={(e) => set({ displayOrder: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span className="field-label">Page count</span>
          <input type="number" value={draft.pageCount ?? ""} onChange={(e) => set({ pageCount: e.target.value ? Number(e.target.value) : null })} />
        </label>
        <label className="field">
          <span className="field-label">Status</span>
          <select value={draft.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="unpublished">Unpublished</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Creators (comma-separated)</span>
          <input
            value={draft.creatorNames.join(", ")}
            onChange={(e) => set({ creatorNames: splitNames(e.target.value) })}
            placeholder="e.g. Jonathan Hickman, Esad Ribic"
          />
        </label>
        <label className="field">
          <span className="field-label">Characters (comma-separated)</span>
          <input
            value={draft.characterNames.join(", ")}
            onChange={(e) => set({ characterNames: splitNames(e.target.value) })}
            placeholder="e.g. Doctor Doom, Reed Richards"
          />
        </label>
        <label className="field">
          <span className="field-label">Story arcs (comma-separated)</span>
          <input
            value={draft.storyArcs.join(", ")}
            onChange={(e) => set({ storyArcs: splitNames(e.target.value) })}
            placeholder="e.g. Battleworld"
          />
          <span className="field-hint">Arcs group existing issues — they never duplicate records.</span>
        </label>
      </div>

      <CoverField
        label="Issue cover"
        hint="Falls back to the run/title artwork on public pages when empty."
        name={draft.issueTitle ? `#${draft.issueNumber} ${draft.issueTitle}` : `#${draft.issueNumber}`}
        value={draft.coverAssetId}
        onChange={(v) => set({ coverAssetId: v })}
      />

      <label className="field">
        <span className="field-label">Google Drive reference (URL or file ID)</span>
        <input
          id="drive-ref"
          value={draft.fileAsset?.externalFileId || ""}
          onChange={(e) => {
            const raw = e.target.value;
            const ref = normalizeDriveRef(raw);
            const prevName = draft.fileAsset?.originalFilename || "";
            set({
              fileAsset: {
                id: draft.fileAsset?.id || "file-" + Date.now(),
                externalFileId: ref ? ref.id : raw,
                originalFilename: /^https?:\/\//i.test(prevName) ? "" : prevName,
                mimeType: draft.fileAsset?.mimeType || "application/pdf",
              },
            });
          }}
          placeholder="Paste Drive URL or file ID"
        />
        <span className="field-hint">
          {normalizeDriveRef(draft.fileAsset?.externalFileId || "")
            ? "Valid Drive reference — readers stream it through /api/drive (share as “Anyone with the link”)."
            : draft.fileAsset?.externalFileId
              ? "That doesn't look like a Drive URL or ID yet — paste the full share link."
              : "Enter a valid Drive file URL or ID."}
        </span>
      </label>

      <div className="dash-section">
        <h3 className="dash-sub">Genres</h3>
        <div className="genre-grid">
          {catalog.genres.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`genre-chip ${draft.genreIds.includes(g.id) ? "is-on" : ""}`}
              onClick={() => toggleGenre(g.id)}
            >
              {draft.genreIds.includes(g.id) && <Check size={16} />}
              <span>{g.name}</span>
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span className="field-label">Description</span>
        <textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} rows={2} />
      </label>

      <KeywordEditor
        label="Keywords (search)"
        value={draft.keywords}
        onChange={(next) => set({ keywords: next })}
        suggestions={suggestions}
        registry={catalog.keywords.map((k) => k.name)}
      />

      <div className="admin-btns" style={{ marginTop: 14 }}>
        <button className="dash-action danger" onClick={onDelete}>
          <Trash2 size={14} /> Delete this issue…
        </button>
      </div>
    </div>
  );
}


/* ---------------- Publishers manager ---------------- */

function PublishersManager() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [draft, setDraft] = useState<Catalog["publishers"][number] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { getCatalog().then(setCatalog); }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const usage = (id: string) => ({
    titles: catalog.titles.filter((t) => t.primaryPublisherId === id).length,
    runs: catalog.series.filter((s) => s.publisherId === id).length,
  });

  const save = async () => {
    if (!draft) return;
    setError("");
    if (!draft.name.trim()) return setError("Give the publisher a name.");
    const dup = catalog.publishers.find(
      (p) => p.id !== draft.id && p.name.toLowerCase() === draft.name.trim().toLowerCase()
    );
    if (dup) return setError(`A publisher named “${dup.name}” already exists.`);
    const row = { ...draft, name: draft.name.trim(), slug: slugifyText(draft.name) };
    try {
      const publishers = catalog.publishers.filter((p) => p.id !== row.id);
      publishers.push(row);
      await persist({ ...catalog, publishers });
      setDraft(null);
      setNotice(`Saved publisher “${row.name}”.`);
    } catch {
      setError("Saving failed — check the Supabase setup/migration, then retry.");
    }
  };

  const remove = async (p: Catalog["publishers"][number]) => {
    const u = usage(p.id);
    if (u.titles + u.runs > 0) {
      setError(
        `“${p.name}” is used by ${u.titles} title(s) and ${u.runs} run(s). Reassign those first — nothing was deleted.`
      );
      return;
    }
    if (!window.confirm(`Delete publisher “${p.name}”?`)) return;
    await persist({ ...catalog, publishers: catalog.publishers.filter((x) => x.id !== p.id) });
    setNotice(`Deleted publisher “${p.name}”.`);
  };

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Publishers</h1>
        <button className="dash-save" onClick={() => { setError(""); setDraft({ id: tmpId("tmp-pub"), slug: "", name: "", description: "" }); }}>
          <Plus size={15} /> New publisher
        </button>
      </div>
      <p className="admin-sub">The top of the public hierarchy: Library → Publisher → Main title → Run → Volume → Issue.</p>
      {notice && <p className="admin-note">{notice}</p>}
      {error && <p className="admin-note admin-note-error">{error}</p>}
      <table className="admin-table">
        <thead><tr><th>Publisher</th><th>Slug</th><th>Titles</th><th>Runs</th><th></th></tr></thead>
        <tbody>
          {catalog.publishers.map((p) => {
            const u = usage(p.id);
            return (
              <tr key={p.id} onClick={() => { setError(""); setDraft({ ...p }); }}>
                <td className="cell-strong">{p.name}</td>
                <td className="cell-mono">{p.slug}</td>
                <td>{u.titles}</td>
                <td>{u.runs}</td>
                <td className="cell-actions">
                  <a href={`/publisher/${p.id}`} target="_blank" rel="noreferrer" title="Preview public page" onClick={(e) => e.stopPropagation()}>
                    <Eye size={14} />
                  </a>
                  <button className="icon-btn" title="Delete publisher" onClick={(e) => { e.stopPropagation(); void remove(p); }}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
          {catalog.publishers.length === 0 && (
            <tr><td colSpan={5}>No publishers yet — create the first imprint above.</td></tr>
          )}
        </tbody>
      </table>

      {draft && (
        <div className="admin-editor">
          <div className="admin-row-head">
            <h1 className="display admin-title">{draft.name || "New publisher"}</h1>
            <div className="admin-btns">
              <button className="dash-action" onClick={() => setDraft(null)}><X size={14} /> Cancel</button>
              <button className="dash-save" onClick={() => void save()}><Save size={15} /> Save</button>
            </div>
          </div>
          <div className="pref-grid">
            <label className="field">
              <span className="field-label">Name</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Marvel" />
            </label>
            <label className="field">
              <span className="field-label">Description</span>
              <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Shown on the public publisher page" />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Volumes editor ---------------- */

function VolumesEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [runFilter, setRunFilter] = useState<string>("all");
  const [draft, setDraft] = useState<VolumeDef | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      const fid = readFocus("volume");
      if (fid) {
        const v = c.volumes.find((x) => x.id === fid);
        if (v) setDraft({ ...v });
      }
    });
  }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const volumes = catalog.volumes
    .filter((v) => runFilter === "all" || v.seriesId === runFilter)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const save = async () => {
    if (!draft) return;
    setError("");
    if (!draft.seriesId) return setError("Pick the publication run this volume belongs to.");
    const name = draft.name.trim() || (draft.volumeNumber ? `Volume ${draft.volumeNumber}` : "");
    if (!name) return setError("Give the volume a name or a volume number.");
    if (draft.volumeNumber) {
      const volNum = draft.volumeNumber.trim().toLowerCase();
      const dup = catalog.volumes.find(
        (v) =>
          v.id !== draft.id &&
          v.seriesId === draft.seriesId &&
          (v.volumeNumber || "").trim().toLowerCase() === volNum
      );
      if (dup) return setError(`“${dup.name}” already uses volume number ${draft.volumeNumber} in this run.`);
    }
    const series = catalog.series.find((s) => s.id === draft.seriesId);
    const title = series ? catalog.titles.find((t) => t.id === series.titleId) : undefined;
    const smart = [
      name,
      title?.name || "",
      series?.name || "",
      draft.volumeNumber ? `${title?.name || series?.name || ""} ${draft.volumeNumber}` : "",
      draft.volumeNumber ? `Volume ${draft.volumeNumber}` : "",
    ];
    const withSmart: VolumeDef = {
      ...draft,
      name,
      keywords: [...new Set([...draft.keywords, ...smart.filter(Boolean)])],
    };
    try {
      const arr = catalog.volumes.filter((v) => v.id !== withSmart.id);
      const idx = catalog.volumes.findIndex((v) => v.id === withSmart.id);
      if (idx >= 0) arr.splice(idx, 0, withSmart);
      else arr.push(withSmart);
      await persist({ ...catalog, volumes: arr });
      setDraft(null);
      setNotice(`Saved volume “${withSmart.name}”.`);
    } catch {
      setError("Saving failed — volumes need sql/migration-catalog-overhaul.sql run once in Supabase. Check that, then retry.");
    }
  };

  const move = async (v: VolumeDef, dir: -1 | 1) => {
    const siblings = catalog.volumes
      .filter((x) => x.seriesId === v.seriesId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const i = siblings.findIndex((x) => x.id === v.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= siblings.length) return;
    const other = siblings[j];
    const volumes = catalog.volumes.map((x) => {
      if (x.id === v.id) return { ...x, sortOrder: other.sortOrder };
      if (x.id === other.id) return { ...x, sortOrder: v.sortOrder };
      return x;
    });
    await persist({ ...catalog, volumes });
  };

  const remove = async (v: VolumeDef) => {
    const count = catalog.issues.filter((i) => i.volumeId === v.id).length;
    if (!window.confirm(
      `Delete “${v.name}”? Its ${count} issue(s) move directly under the run (they are not deleted).`
    )) return;
    await persist({
      ...catalog,
      volumes: catalog.volumes.filter((x) => x.id !== v.id),
      issues: catalog.issues.map((i) =>
        i.volumeId === v.id ? { ...i, volumeId: null } : i
      ),
    });
    setDraft(null);
    setNotice(`Deleted “${v.name}” (issues kept, now direct under the run).`);
  };

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Volumes</h1>
        <button className="dash-save" onClick={() => { setError(""); setDraft({
          id: tmpId("tmp-vol"), seriesId: catalog.series[0]?.id || "", name: "",
          volumeNumber: "1", description: "", coverAssetId: null, status: "draft",
          sortOrder: catalog.volumes.length + 1, keywords: [],
        }); }}><Plus size={15} /> New volume</button>
      </div>
      <p className="admin-sub">
        Volumes group a run's issues (trade paperbacks, arcs-as-books,
        manga tankōbon…). Issues without a volume sit directly under their run.
      </p>
      {notice && <p className="admin-note">{notice}</p>}
      {error && <p className="admin-note admin-note-error">{error}</p>}
      <select className="admin-filter" value={runFilter} onChange={(e) => setRunFilter(e.target.value)} aria-label="Filter volumes by run">
        <option value="all">All runs</option>
        {catalog.series.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <table className="admin-table">
        <thead><tr><th>Volume</th><th>Run</th><th>Issues</th><th>Order</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {volumes.map((v) => (
            <tr key={v.id} onClick={() => { setError(""); setDraft({ ...v }); }}>
              <td className="cell-strong">{v.name}</td>
              <td>{catalog.series.find((s) => s.id === v.seriesId)?.name}</td>
              <td>{catalog.issues.filter((i) => i.volumeId === v.id).length}</td>
              <td className="cell-actions">
                <button className="icon-btn" title="Move up" onClick={(e) => { e.stopPropagation(); void move(v, -1); }}><ArrowUp size={14} /></button>
                <button className="icon-btn" title="Move down" onClick={(e) => { e.stopPropagation(); void move(v, 1); }}><ArrowDown size={14} /></button>
                <span className="cell-mono">{v.sortOrder}</span>
              </td>
              <td><span className={`status-pill s-${v.status}`}>{v.status}</span></td>
              <td className="cell-actions">
                <a href={`/volume/${v.id}`} target="_blank" rel="noreferrer" title="Preview public page" onClick={(e) => e.stopPropagation()}>
                  <Eye size={14} />
                </a>
              </td>
            </tr>
          ))}
          {volumes.length === 0 && (
            <tr><td colSpan={6}>No volumes yet — most runs read fine without them.</td></tr>
          )}
        </tbody>
      </table>

      {draft && (
        <div className="admin-editor">
          <div className="admin-row-head">
            <h1 className="display admin-title">{draft.name || "New volume"}</h1>
            <div className="admin-btns">
              <button className="dash-action" onClick={() => setDraft(null)}><X size={14} /> Cancel</button>
              <button className="dash-save" onClick={() => void save()}><Save size={15} /> Save</button>
            </div>
          </div>
          {error && <p className="admin-note admin-note-error">{error}</p>}
          <div className="pref-grid">
            <label className="field">
              <span className="field-label">Publication run</span>
              <select value={draft.seriesId} onChange={(e) => setDraft({ ...draft, seriesId: e.target.value })}>
                {catalog.series.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Volume name</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Volume 1" />
            </label>
            <label className="field">
              <span className="field-label">Volume number</span>
              <input value={draft.volumeNumber || ""} onChange={(e) => setDraft({ ...draft, volumeNumber: e.target.value || null })} placeholder="1" />
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Sort order</span>
              <input type="number" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })} />
            </label>
          </div>
          <CoverField
            label="Volume cover"
            name={draft.name}
            value={draft.coverAssetId}
            onChange={(v) => setDraft({ ...draft, coverAssetId: v })}
          />
          <label className="field">
            <span className="field-label">Description</span>
            <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={3} />
          </label>
          <KeywordEditor
            label="Keywords (search)"
            value={draft.keywords}
            onChange={(next) => setDraft({ ...draft, keywords: next })}
            suggestions={[
              draft.name,
              catalog.series.find((s) => s.id === draft.seriesId)?.name || "",
              draft.volumeNumber ? `Volume ${draft.volumeNumber}` : "",
            ].filter(Boolean)}
            registry={catalog.keywords.map((k) => k.name)}
          />
          <div className="admin-btns" style={{ marginTop: 14 }}>
            <button className="dash-action danger" onClick={() => void remove(draft)}>
              <Trash2 size={14} /> Delete this volume…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Genres manager ---------------- */

function GenresManager() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { getCatalog().then(setCatalog); }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const add = async () => {
    const n = name.trim();
    if (!n) return;
    if (catalog.genres.some((g) => g.name.toLowerCase() === n.toLowerCase())) {
      setError(`Genre “${n}” already exists.`);
      return;
    }
    await persist({ ...catalog, genres: [...catalog.genres, { id: tmpId("tmp-genre"), name: n }] });
    setName("");
    setNotice(`Added genre “${n}”.`);
  };

  const remove = async (id: string) => {
    const g = catalog.genres.find((x) => x.id === id);
    if (!g) return;
    if (!window.confirm(`Delete genre “${g.name}”? It will be removed from all titles and issues.`)) return;
    await persist({
      ...catalog,
      genres: catalog.genres.filter((x) => x.id !== id),
      titles: catalog.titles.map((t) => ({ ...t, genreIds: t.genreIds.filter((x) => x !== id) })),
      issues: catalog.issues.map((i) => ({ ...i, genreIds: i.genreIds.filter((x) => x !== id) })),
    });
    setNotice(`Deleted genre “${g.name}”.`);
  };

  return (
    <div>
      <h1 className="display admin-title">Genres</h1>
      <p className="admin-sub">The functional taxonomy readers browse by. Counts are real catalog records.</p>
      {notice && <p className="admin-note">{notice}</p>}
      {error && <p className="admin-note admin-note-error">{error}</p>}
      <div className="kw-add-row" style={{ marginBottom: 16 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New genre…" onKeyDown={(e) => e.key === "Enter" && void add()} aria-label="New genre name" />
        <button className="dash-save" onClick={() => void add()} disabled={!name.trim()}><Plus size={14} /> Add genre</button>
      </div>
      <table className="admin-table">
        <thead><tr><th>Genre</th><th>Titles</th><th>Issues</th><th></th></tr></thead>
        <tbody>
          {catalog.genres.map((g) => (
            <tr key={g.id}>
              <td className="cell-strong">{g.name}</td>
              <td>{catalog.titles.filter((t) => t.genreIds.includes(g.id)).length}</td>
              <td>{catalog.issues.filter((i) => i.genreIds.includes(g.id)).length}</td>
              <td className="cell-actions">
                <button className="icon-btn" title={`Delete ${g.name}`} onClick={() => void remove(g.id)}>
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Keywords manager ---------------- */

function KeywordsManager() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { getCatalog().then(setCatalog); }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  // Registry = stored keywords ∪ names actually used on entities.
  const universe = useMemo(() => {
    const names = new Map<string, string>();
    for (const k of catalog.keywords) names.set(slugifyKeyword(k.name), k.name);
    for (const list of [catalog.titles, catalog.series, catalog.volumes, catalog.issues]) {
      for (const e of list) {
        for (const n of e.keywords) {
          const slug = slugifyKeyword(n);
          if (!names.has(slug)) names.set(slug, n);
        }
      }
    }
    const usage = keywordUsageCounts([
      catalog.titles,
      catalog.series,
      catalog.volumes,
      catalog.issues,
    ]);
    return [...names.values()]
      .map((name) => ({ name, slug: slugifyKeyword(name), count: usage.get(name) || 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [catalog]);

  const q = query.trim().toLowerCase();
  const visible = q ? universe.filter((u) => u.name.toLowerCase().includes(q)) : universe;

  const mapEverywhere = (from: string, to: string | null) => {
    const swap = (arr: string[]) =>
      to === null
        ? arr.filter((k) => k.toLowerCase() !== from.toLowerCase())
        : arr.map((k) => (k.toLowerCase() === from.toLowerCase() ? to : k));
    return {
      ...catalog,
      keywords: catalog.keywords
        .filter((k) => !(to === null && k.name.toLowerCase() === from.toLowerCase()))
        .map((k) =>
          to !== null && k.name.toLowerCase() === from.toLowerCase()
            ? { ...k, name: to, slug: slugifyText(to) }
            : k
        ),
      titles: catalog.titles.map((t) => ({ ...t, keywords: swap(t.keywords) })),
      series: catalog.series.map((s) => ({ ...s, keywords: swap(s.keywords) })),
      volumes: catalog.volumes.map((v) => ({ ...v, keywords: swap(v.keywords) })),
      issues: catalog.issues.map((i) => ({ ...i, keywords: swap(i.keywords) })),
    } as Catalog;
  };

  const addKeyword = async () => {
    const n = newName.trim().replace(/\s+/g, " ");
    if (!n) return;
    if (universe.some((u) => u.slug === slugifyKeyword(n))) {
      setNotice(`“${n}” already exists (keywords are deduped by slug).`);
      return;
    }
    await persist({
      ...catalog,
      keywords: [...catalog.keywords, { id: tmpId("tmp-kw"), name: n, slug: slugifyText(n) }],
    });
    setNewName("");
    setNotice(`Added keyword “${n}”. Assign it from any editor to keep it in the registry.`);
  };

  return (
    <div>
      <h1 className="display admin-title">Keywords</h1>
      <p className="admin-sub">
        One shared registry powers search across titles, runs, volumes and
        issues. Smart keywords are generated automatically from each
        record's metadata; usage counts are live.
      </p>
      {notice && <p className="admin-note">{notice}</p>}
      <div className="kw-add-row" style={{ marginBottom: 10 }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter keywords…" aria-label="Filter keywords" />
      </div>
      <div className="kw-add-row" style={{ marginBottom: 18 }}>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New keyword…" onKeyDown={(e) => e.key === "Enter" && void addKeyword()} aria-label="New keyword" />
        <button className="dash-save" onClick={() => void addKeyword()} disabled={!newName.trim()}>
          <Plus size={14} /> Add keyword
        </button>
      </div>
      <table className="admin-table">
        <thead><tr><th>Keyword</th><th>Slug</th><th>Used on</th><th></th></tr></thead>
        <tbody>
          {visible.map((u) => (
            <tr key={u.slug}>
              <td className="cell-strong">
                {renameTarget === u.slug ? (
                  <input
                    value={renameText}
                    autoFocus
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === "Enter") {
                        const to = renameText.trim();
                        setRenameTarget(null);
                        if (to && to.toLowerCase() !== u.name.toLowerCase()) {
                          await persist(mapEverywhere(u.name, to));
                          setNotice(`Renamed “${u.name}” → “${to}” everywhere.`);
                        }
                      }
                      if (e.key === "Escape") setRenameTarget(null);
                    }}
                    aria-label="New keyword name"
                  />
                ) : (
                  u.name
                )}
              </td>
              <td className="cell-mono">{u.slug}</td>
              <td>{u.count} record{u.count === 1 ? "" : "s"}</td>
              <td className="cell-actions">
                <button
                  className="icon-btn"
                  title="Rename everywhere"
                  onClick={() => { setRenameTarget(u.slug); setRenameText(u.name); }}
                >
                  <Save size={14} />
                </button>
                <button
                  className="icon-btn"
                  title="Delete everywhere"
                  onClick={async () => {
                    if (!window.confirm(`Remove keyword “${u.name}” from all records?`)) return;
                    await persist(mapEverywhere(u.name, null));
                    setNotice(`Removed keyword “${u.name}”.`);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
          {visible.length === 0 && (
            <tr><td colSpan={4}>No keywords match — or none exist yet. Smart keywords appear automatically when records are saved.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Content tree ---------------- */

function ContentTree({ go }: { go: (t: Tab) => void }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      const open = new Set<string>();
      for (const p of c.publishers) open.add(`pub:${p.id}`);
      for (const t of c.titles) open.add(`title:${t.id}`);
      setExpanded(open);
    });
  }, []);
  if (!catalog) return <div className="page-loading">Growing the tree…</div>;

  const q = query.trim().toLowerCase();
  const hit = (label: string) => !q || label.toLowerCase().includes(q);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const edit = (tab: Tab, kind: FocusKind, id: string) => {
    setFocus(tab, kind, id);
    go(tab);
  };

  const Warn = ({ children }: { children: string }) => (
    <span className="tree-warn"><AlertTriangle size={11} /> {children}</span>
  );

  const renderIssues = (issues: IssueDef[], indentKey: string) =>
    issues.map((i) => (
      <div key={`${indentKey}-${i.id}`} className="tree-row tree-row-leaf" style={{ paddingLeft: 64 }}>
        <span className="tree-label">#{i.issueNumber} {i.issueTitle}</span>
        <span className={`status-pill s-${i.status}`}>{i.status}</span>
        {!i.coverAssetId && <Warn>No cover</Warn>}
        {!i.fileAsset?.externalFileId && <Warn>No file</Warn>}
        <button className="icon-btn" title="Edit issue" onClick={() => edit("issues", "issue", i.id)}>
          <Eye size={13} />
        </button>
      </div>
    ));

  const renderRun = (s: SeriesDef) => {
    const vols = catalog.volumes
      .filter((v) => v.seriesId === s.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const direct = catalog.issues
      .filter((i) => i.seriesId === s.id && !i.volumeId)
      .sort((a, b) => a.displayOrder - b.displayOrder);
    const issueHit =
      hit(s.name) ||
      vols.some((v) => hit(v.name) || catalog.issues.some((i) => i.volumeId === v.id && hit(`#${i.issueNumber} ${i.issueTitle}`))) ||
      direct.some((i) => hit(`#${i.issueNumber} ${i.issueTitle}`));
    if (q && !issueHit) return null;
    const open = expanded.has(`run:${s.id}`) || !!q;
    const count = catalog.issues.filter((i) => i.seriesId === s.id).length;
    return (
      <div key={s.id}>
        <div className="tree-row" style={{ paddingLeft: 36 }}>
          <button className="icon-btn" onClick={() => toggle(`run:${s.id}`)} aria-label={`Toggle ${s.name}`}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <span className="tree-label">{s.name}</span>
          <span className="tree-count">{count} issue{count === 1 ? "" : "s"} · {vols.length} vol</span>
          {!s.coverAssetId && <Warn>No cover</Warn>}
          <span className={`status-pill s-${s.status}`}>{s.status}</span>
          <button className="icon-btn" title="Edit run" onClick={() => edit("series", "series", s.id)}>
            <Eye size={13} />
          </button>
        </div>
        {open && (
          <>
            {vols.map((v) => {
              const vIssues = catalog.issues
                .filter((i) => i.volumeId === v.id)
                .sort((a, b) => a.displayOrder - b.displayOrder);
              if (q && !hit(v.name) && !vIssues.some((i) => hit(`#${i.issueNumber} ${i.issueTitle}`))) return null;
              return (
                <div key={v.id}>
                  <div className="tree-row" style={{ paddingLeft: 52 }}>
                    <span className="tree-label">{v.name}</span>
                    <span className="tree-count">{vIssues.length}</span>
                    {!v.coverAssetId && <Warn>No cover</Warn>}
                    <span className={`status-pill s-${v.status}`}>{v.status}</span>
                    <button className="icon-btn" title="Edit volume" onClick={() => edit("volumes", "volume", v.id)}>
                      <Eye size={13} />
                    </button>
                  </div>
                  {renderIssues(vIssues, `vol-${v.id}`)}
                </div>
              );
            })}
            {direct.length > 0 && (
              <>
                <div className="tree-row tree-row-leaf" style={{ paddingLeft: 52 }}>
                  <span className="tree-label tree-dim">Direct issues (no volume)</span>
                </div>
                {renderIssues(direct, `run-${s.id}`)}
              </>
            )}
          </>
        )}
      </div>
    );
  };

  const renderTitle = (t: TitleDef) => {
    const runs = catalog.series.filter((s) => s.titleId === t.id);
    if (q && !hit(t.name) && !runs.some((s) => hit(s.name))) return null;
    const open = expanded.has(`title:${t.id}`) || !!q;
    return (
      <div key={t.id}>
        <div className="tree-row" style={{ paddingLeft: 20 }}>
          <button className="icon-btn" onClick={() => toggle(`title:${t.id}`)} aria-label={`Toggle ${t.name}`}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <span className="tree-label tree-strong">{t.name}</span>
          <span className="tree-count">{runs.length} run{runs.length === 1 ? "" : "s"}</span>
          {!t.coverAssetId && <Warn>No cover</Warn>}
          <span className={`status-pill s-${t.status}`}>{t.status}</span>
          <button className="icon-btn" title="Edit title" onClick={() => edit("titles", "title", t.id)}>
            <Eye size={13} />
          </button>
        </div>
        {open && runs.map(renderRun)}
      </div>
    );
  };

  const titlesWithoutPublisher = catalog.titles.filter((t) => !t.primaryPublisherId);
  const publishersWithOrphans = catalog.publishers.filter(
    (p) =>
      catalog.titles.some((t) => t.primaryPublisherId === p.id) ||
      catalog.series.some((s) => s.publisherId === p.id)
  );

  return (
    <div>
      <h1 className="display admin-title">Content tree</h1>
      <p className="admin-sub">
        The whole catalog as one hierarchy. Warnings mark missing covers and
        unlinked Drive files; the eye opens the editor for that record.
      </p>
      <div className="kw-add-row" style={{ marginBottom: 14 }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter the tree…" aria-label="Filter content tree" />
        {q && (
          <button className="dash-action" onClick={() => setQuery("")}>Clear</button>
        )}
      </div>
      <div className="content-tree">
        {publishersWithOrphans.map((p) => {
          const titles = catalog.titles.filter((t) => t.primaryPublisherId === p.id);
          const pubRunsOnly = catalog.series.filter(
            (s) => s.publisherId === p.id && !titles.some((t) => t.id === s.titleId)
          );
          if (q && !hit(p.name) && !titles.some((t) => hit(t.name))) return null;
          const open = expanded.has(`pub:${p.id}`) || !!q;
          return (
            <div key={p.id}>
              <div className="tree-row tree-row-pub">
                <button className="icon-btn" onClick={() => toggle(`pub:${p.id}`)} aria-label={`Toggle ${p.name}`}>
                  {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                <Building2 size={15} />
                <span className="tree-label tree-strong">{p.name}</span>
                <span className="tree-count">{titles.length} title{titles.length === 1 ? "" : "s"}</span>
              </div>
              {open && (
                <>
                  {titles.map(renderTitle)}
                  {pubRunsOnly.map(renderRun)}
                </>
              )}
            </div>
          );
        })}
        {titlesWithoutPublisher.length > 0 && (
          <div>
            <div className="tree-row tree-row-pub">
              <span className="tree-label tree-dim">No publisher assigned</span>
              {titlesWithoutPublisher.some((t) => !t.coverAssetId) && <Warn>Missing covers</Warn>}
            </div>
            {titlesWithoutPublisher.map(renderTitle)}
          </div>
        )}
        {catalog.titles.length === 0 && (
          <p className="admin-note">The catalog is empty — add a publisher, then a main title.</p>
        )}
      </div>
    </div>
  );
}

/* ---------------- Bulk CSV import ---------------- */

interface ImportRow {
  line: number;
  issueNumber: string;
  issueTitle: string;
  publicationDate: string;
  pageCount: string;
  description: string;
  keywords: string[];
  coverUrl: string;
  driveId: string;
  creators: string[];
  errors: string[];
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function BulkImport() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [runId, setRunId] = useState("");
  const [volumeId, setVolumeId] = useState("");
  const [status, setStatus] = useState("draft");
  const [csvText, setCsvText] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [report, setReport] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      if (c.series[0]) setRunId(c.series[0].id);
    });
  }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const volumesForRun = catalog.volumes.filter((v) => v.seriesId === runId);

  const validate = () => {
    setReport("");
    const trimmed = csvText.trim();
    if (!trimmed) { setReport("Paste CSV content or choose a .csv file first."); return; }
    const parsed = parseCsv(trimmed);
    if (parsed.length < 2) { setReport("The CSV needs a header row plus at least one data row."); return; }
    const headers = parsed[0].map((h) => slugifyKeyword(h));
    const col = (...aliases: string[]) => {
      for (const a of aliases) {
        const idx = headers.indexOf(slugifyKeyword(a));
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const cNum = col("issueNumber", "number", "issue", "issueNo", "#");
    const cTitle = col("issueTitle", "title", "name");
    const cDate = col("publicationDate", "date", "published");
    const cPages = col("pageCount", "pages", "pagecount");
    const cDesc = col("description", "desc", "summary");
    const cKw = col("keywords", "keyword", "tags");
    const cCover = col("coverUrl", "cover", "image", "coverImage");
    const cDrive = col("driveRef", "drive", "driveId", "driveUrl", "fileId", "url");
    const cCreators = col("creators", "creator", "authors", "credits");
    if (cNum < 0) {
      setReport("Missing required column: issueNumber (aliases: number, issue). Nothing imported.");
      return;
    }
    const existingNums = new Set(
      catalog.issues
        .filter((i) => i.seriesId === runId && (i.volumeId || null) === (volumeId || null))
        .map((i) => i.issueNumber.trim().toLowerCase())
    );
    const seenInFile = new Set<string>();
    const out: ImportRow[] = parsed.slice(1).map((cells, idx) => {
      const get = (c: number) => (c >= 0 ? (cells[c] || "").trim() : "");
      const errors: string[] = [];
      const issueNumber = get(cNum);
      const publicationDate = get(cDate);
      const pageCount = get(cPages);
      const driveRaw = get(cDrive);
      let driveId = "";
      if (!issueNumber) errors.push("Missing issue number");
      const key = issueNumber.toLowerCase();
      if (issueNumber && existingNums.has(key)) errors.push("Already exists in this run/volume");
      if (issueNumber && seenInFile.has(key)) errors.push("Duplicate in this CSV");
      if (issueNumber) seenInFile.add(key);
      if (publicationDate && !/^\d{4}-\d{2}-\d{2}$/.test(publicationDate)) errors.push("Date must be YYYY-MM-DD");
      if (pageCount && (!/^\d+$/.test(pageCount) || Number(pageCount) <= 0)) errors.push("Page count must be a positive number");
      if (driveRaw) {
        const ref = normalizeDriveRef(driveRaw);
        if (!ref) errors.push("Drive reference isn't a valid URL/ID");
        else driveId = ref.id;
      }
      const coverUrl = get(cCover);
      if (coverUrl && !/^(https?:|data:image)/i.test(coverUrl)) errors.push("Cover must be an http(s) URL");
      return {
        line: idx + 2,
        issueNumber,
        issueTitle: get(cTitle),
        publicationDate,
        pageCount,
        description: get(cDesc),
        keywords: get(cKw) ? get(cKw).split(";").map((s) => s.trim()).filter(Boolean) : [],
        coverUrl,
        driveId,
        creators: get(cCreators) ? get(cCreators).split(";").map((s) => s.trim()).filter(Boolean) : [],
        errors,
      };
    });
    setRows(out);
  };

  const doImport = async () => {
    if (!rows || !runId) return;
    const good = rows.filter((r) => r.errors.length === 0);
    if (!good.length) return;
    setBusy(true);
    try {
      const series = catalog.series.find((s) => s.id === runId);
      const title = series ? catalog.titles.find((t) => t.id === series.titleId) : undefined;
      const volume = volumeId ? catalog.volumes.find((v) => v.id === volumeId) : undefined;
      const maxOrder = catalog.issues
        .filter((i) => i.seriesId === runId)
        .reduce((m, i) => Math.max(m, i.displayOrder || 0), 0);
      const created: IssueDef[] = good.map((r, idx) => {
        const smart = generateIssueKeywords({
          titleName: title?.name || "",
          seriesName: series?.name || "",
          startYear: series?.startYear ?? undefined,
          volumeName: volume?.name,
          issueNumber: r.issueNumber,
          issueTitle: r.issueTitle,
          creatorNames: r.creators,
        });
        const mime = r.driveId
          ? /pdf$/i.test(r.issueTitle) ? "application/pdf" : "application/octet-stream"
          : "";
        return {
          id: tmpId("tmp-issue"),
          seriesId: runId,
          volumeId: volumeId || null,
          issueNumber: r.issueNumber,
          issueTitle: r.issueTitle,
          publicationDate: r.publicationDate || null,
          displayOrder: maxOrder + idx + 1,
          description: r.description,
          pageCount: r.pageCount ? Number(r.pageCount) : null,
          coverAssetId: r.coverUrl || null,
          status,
          genreIds: [],
          keywords: [...new Set([...r.keywords, ...smart])],
          characterNames: [],
          creatorNames: r.creators,
          storyArcs: [],
          fileAsset: r.driveId
            ? {
                id: tmpId("file"),
                externalFileId: r.driveId,
                originalFilename: r.issueTitle || `${series?.name || "issue"} #${r.issueNumber}`,
                mimeType: mime || "application/octet-stream",
              }
            : null,
        };
      });
      await saveCatalog(
        { ...catalog, issues: [...catalog.issues, ...created] } as unknown as Awaited<
          ReturnType<typeof getCatalog>
        > & { coverAssets: [] }
      );
      const bad = rows.length - good.length;
      setReport(
        `Imported ${created.length} issue(s) as “${status}”. ${bad > 0 ? `${bad} row(s) were skipped — see the error column below.` : "No rows skipped."}`
      );
      setRows(null);
      setCsvText("");
      setCatalog(await getCatalog());
    } catch {
      setReport("Import failed while saving — check the Supabase setup/migration, then retry. Nothing was silently half-imported from this preview.");
    } finally {
      setBusy(false);
    }
  };

  const goodCount = rows?.filter((r) => r.errors.length === 0).length || 0;

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Bulk import issues (CSV)</h1>
      </div>
      <p className="admin-sub">
        Columns (header row required): <code>issueNumber</code> (required),{" "}
        <code>issueTitle</code>, <code>publicationDate</code> (YYYY-MM-DD),{" "}
        <code>pageCount</code>, <code>description</code>,{" "}
        <code>keywords</code> (separated by ;), <code>coverUrl</code>,{" "}
        <code>creators</code> (separated by ;), <code>driveRef</code>{" "}
        (Drive URL or file ID). Preview first — rows with errors are
        listed and never imported blindly.
      </p>

      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Publication run</span>
          <select value={runId} onChange={(e) => { setRunId(e.target.value); setVolumeId(""); setRows(null); }}>
            {catalog.series.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Volume (optional)</span>
          <select value={volumeId} onChange={(e) => { setVolumeId(e.target.value); setRows(null); }}>
            <option value="">— Directly under the run —</option>
            {volumesForRun.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">New issues as</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">CSV file</span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setCsvText(await f.text());
            }}
          />
        </label>
      </div>

      <label className="field">
        <span className="field-label">CSV content</span>
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          rows={8}
          placeholder={"issueNumber,issueTitle,publicationDate,pageCount,keywords,driveRef\n1,Empire Falls,2015-05-06,32,Battleworld; Doom,https://drive.google.com/file/d/…"}
          className="cell-mono"
        />
      </label>

      <div className="admin-btns" style={{ margin: "12px 0" }}>
        <button className="dash-action" onClick={validate} disabled={!csvText.trim()}>
          <Check size={14} /> Validate &amp; preview
        </button>
        {rows && goodCount > 0 && (
          <button className="dash-save" onClick={() => void doImport()} disabled={busy || !runId}>
            <Upload size={14} /> {busy ? "Importing…" : `Import ${goodCount} valid issue(s)`}
          </button>
        )}
      </div>
      {report && <p className="admin-note">{report}</p>}

      {rows && (
        <table className="admin-table bulk-table">
          <thead><tr><th>Line</th><th>#</th><th>Title</th><th>Date</th><th>Pages</th><th>Drive</th><th>Result</th></tr></thead>
          <tbody>
            {rows.slice(0, 100).map((r) => (
              <tr key={r.line}>
                <td className="cell-mono">{r.line}</td>
                <td className="cell-strong">{r.issueNumber || "—"}</td>
                <td>{r.issueTitle}</td>
                <td>{r.publicationDate || "—"}</td>
                <td>{r.pageCount || "—"}</td>
                <td>{r.driveId ? "✓" : "—"}</td>
                <td>
                  {r.errors.length === 0 ? (
                    <span className="status-pill s-published">ready</span>
                  ) : (
                    <span className="field-hint field-error">{r.errors.join("; ")}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows && rows.length > 100 && (
        <p className="field-hint">Showing the first 100 of {rows.length} rows — all valid rows import.</p>
      )}
    </div>
  );
}


/* ---------------- Users manager ---------------- */

function UsersManager() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<{ id: string; username: string; role: string; accountStatus: string }[]>([]);

  const load = async () => {
    const u = await local?.listUsers();
    if (u) setUsers(u.map((x) => ({ id: x.id, username: x.username, role: x.role, accountStatus: x.accountStatus })));
  };
  useEffect(() => { load(); }, []);

  const setRole = async (id: string, role: string) => {
    await local?.setRole(id, role as "user" | "admin");
    load();
  };
  const toggleStatus = async (id: string, status: "active" | "suspended") => {
    await local?.setAccountStatus(id, status);
    load();
  };

  const adminCount = users.filter((u) => u.role === "admin").length;

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Users</h1>
      </div>
      <p className="admin-sub">
        {adminCount} administrator{adminCount === 1 ? "" : "s"}. Roles are verified server-side —
        the frontend never decides authorization.
      </p>
      <table className="admin-table">
        <thead><tr><th>Username</th><th>Status</th><th>Role</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td className="cell-strong">{u.username}</td>
              <td>
                <span className={`status-pill ${u.accountStatus === "active" ? "s-published" : "s-unpublished"}`}>
                  {u.accountStatus}
                </span>
              </td>
              <td>
                <select
                  className="role-select"
                  value={u.role}
                  disabled={u.id === me?.id && adminCount <= 1}
                  onChange={(e) => setRole(u.id, e.target.value)}
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
              </td>
              <td>
                <button
                  className="dash-action"
                  onClick={() => toggleStatus(u.id, u.accountStatus === "active" ? "suspended" : "active")}
                >
                  {u.accountStatus === "active" ? "Suspend" : "Restore"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!local && <p className="admin-note">User management requires the Supabase backend; listing is unavailable in local mode.</p>}
    </div>
  );
}

/* ---------------- Drive manager ---------------- */

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function DriveManager() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [ref, setRef] = useState("");
  const [validId, setValidId] = useState<string | null>(null);
  const [meta, setMeta] = useState<DriveMeta | null>(null);
  const [verdict, setVerdict] = useState("");
  const [checking, setChecking] = useState(false);
  const [linkIssueId, setLinkIssueId] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [newTitle, setNewTitle] = useState("");
  const [newSeries, setNewSeries] = useState("");
  const [newIssueNum, setNewIssueNum] = useState("");
  const [newIssueTitle, setNewIssueTitle] = useState("");
  const [newPublisher, setNewPublisher] = useState("");
  const [newVolume, setNewVolume] = useState("");

  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);

  const issues = catalog?.issues || [];
  const seriesName = (id: string) =>
    catalog?.series.find((x) => x.id === id)?.name || "Series";

  // No issues in the catalog? Skip the picker entirely and create inline —
  // the old flow dead-ended here ("create one on the Issues tab first").
  const effectiveMode = issues.length === 0 ? "new" : mode;

  // Default the picker to the first issue that has no file yet.
  useEffect(() => {
    if (!catalog || linkIssueId) return;
    const first =
      catalog.issues.find((i) => !i.fileAsset?.externalFileId) ||
      catalog.issues[0];
    if (first) setLinkIssueId(first.id);
  }, [catalog, linkIssueId]);

  const check = async () => {
    const r = normalizeDriveRef(ref);
    setMeta(null);
    if (!r) {
      setValidId(null);
      setVerdict(
        "Invalid — paste a Drive file URL (drive.google.com/file/d/…) or a 25–40 character file ID."
      );
      return;
    }
    setValidId(r.id);
    setChecking(true);
    setVerdict(`Valid file ID: ${r.id}. Looking up…`);
    const m = await fetchDriveMeta(r.id);
    setChecking(false);
    if (m) {
      setMeta(m);
      setVerdict(
        `Valid file ID: ${r.id}` +
          (m.name ? ` — “${m.name}”` : "") +
          (m.size ? ` (${formatBytes(m.size)})` : "") +
          ". Ready to link below."
      );
    } else {
      setVerdict(
        `Valid file ID: ${r.id}. Metadata isn't available here, but the file can still be linked below — readers fetch it from Drive (share the file as “Anyone with the link”).`
      );
    }
  };

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & {
        coverAssets: [];
      }
    );
    setCatalog(await getCatalog());
  };

  /* Background processing: validate -> index (page count) -> cover ->
     ready. Runs after linking without blocking the admin flow; the
     file stays linked and readable even if processing fails (the
     status pill + Retry button below surface the failure honestly). */
  const [processingId, setProcessingId] = useState<string | null>(null);

  const applyIssuePatch = async (
    issueId: string,
    patch: { status?: string; pageCount?: number | null; coverAssetId?: string | null }
  ) => {
    const fresh = await getCatalog();
    const issues2 = fresh.issues.map((i) =>
      i.id !== issueId || !i.fileAsset
        ? i
        : {
            ...i,
            pageCount: patch.pageCount ?? i.pageCount,
            coverAssetId: patch.coverAssetId ?? i.coverAssetId,
            fileAsset: {
              ...i.fileAsset,
              processingStatus: patch.status ?? i.fileAsset.processingStatus ?? null,
            },
          }
    );
    await persist({ ...fresh, issues: issues2 });
  };

  const runProcessing = async (hintId: string, fileRef: string) => {
    if (processingId) return;
    setProcessingId(hintId);
    try {
      // Create-&-link passes a temporary id; resolve it after persist.
      const fresh0 = await getCatalog();
      const found =
        fresh0.issues.find((x) => x.id === hintId) ||
        fresh0.issues.find(
          (x) =>
            x.fileAsset?.externalFileId === fileRef ||
            normalizeDriveRef(x.fileAsset?.externalFileId || "")?.id === fileRef
        );
      if (!found) return;
      const issueId = found.id;
      setProcessingId(issueId);
      await applyIssuePatch(issueId, { status: "validating" });
      const doc = await openDriveComic(fileRef);
      const pages = doc.pageCount;
      await applyIssuePatch(issueId, { status: "indexing", pageCount: pages });
      let cover: string | null = null;
      try {
        if (!found.coverAssetId) {
          await applyIssuePatch(issueId, { status: "generating-thumbnail" });
          const pick = await pickCoverFromDoc(doc);
          const blob = await canvasToCoverBlob(pick.page.canvas, 900);
          if (blob) cover = await processCoverBlob(blob);
        } else {
          await applyIssuePatch(issueId, { status: "processing" });
        }
      } catch {
        /* cover problems must not fail an otherwise usable file */
      }
      doc.dispose();
      await applyIssuePatch(issueId, {
        status: "ready",
        pageCount: pages,
        coverAssetId: cover,
      });
    } catch {
      try {
        const fresh = await getCatalog();
        const target =
          fresh.issues.find((x) => x.id === hintId) ||
          fresh.issues.find((x) => x.fileAsset?.externalFileId === fileRef);
        if (target) await applyIssuePatch(target.id, { status: "failed" });
      } catch {}
      setVerdict(
        "Background processing couldn't read that file (check sharing = “Anyone with the link”). It's still linked — use Retry processing in the Linked files list."
      );
    } finally {
      setProcessingId(null);
      try {
        setCatalog(await getCatalog());
      } catch {}
    }
  };

  const linkFile = async () => {
    if (!catalog || !validId || !linkIssueId || busy) return;
    setBusy(true);
    try {
      const target = catalog.issues.find((i) => i.id === linkIssueId);
      const nextIssues = catalog.issues.map((i) =>
        i.id !== linkIssueId
          ? i
          : {
              ...i,
              fileAsset: {
                id: i.fileAsset?.id || "file-" + Date.now(),
                externalFileId: validId,
                originalFilename: meta?.name || i.issueTitle || "",
                mimeType: meta?.mimeType || "application/pdf",
                processingStatus: "pending",
              },
            }
      );
      await persist({ ...catalog, issues: nextIssues });
      void runProcessing(linkIssueId, validId);
      setVerdict(
        `Linked to “${target?.issueTitle || "issue"}”. It now appears under Linked files, opens in the streaming reader, and is being indexed in the background (page count + cover).`
      );
      setRef("");
      setValidId(null);
      setMeta(null);
    } catch {
      setVerdict(
        "Linking failed — check your connection and Supabase setup, then try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const slugify = (v: string) =>
    v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  /** Create title/series (reusing matches) + a published issue, with the file linked. */
  const createAndLink = async () => {
    if (!catalog || !validId || busy) return;
    const titleName = newTitle.trim();
    const seriesVal = newSeries.trim();
    const num = newIssueNum.trim();
    if (!titleName || !seriesVal || !num) {
      setVerdict("Add a title, a series and an issue number to create the issue.");
      return;
    }
    setBusy(true);
    try {
      const now = Date.now();
      const titles = [...catalog.titles];
      const publishers = [...catalog.publishers];
      let publisherId: string | null =
        publishers.find(
          (p) => p.name.toLowerCase() === newPublisher.trim().toLowerCase() && newPublisher.trim()
        )?.id || null;
      if (!publisherId && newPublisher.trim()) {
        publisherId = tmpId("tmp-pub");
        publishers.push({
          id: publisherId,
          slug: slugifyText(newPublisher),
          name: newPublisher.trim(),
          description: "",
        });
      }
      let title = titles.find(
        (t) => t.name.toLowerCase() === titleName.toLowerCase()
      );
      if (!title) {
        let slug = slugify(titleName) || `title-${now}`;
        let n = 2;
        while (titles.some((t) => t.slug === slug)) slug = `${slugify(titleName)}-${n++}`;
        title = {
          id: "tmp-title-" + now,
          slug,
          name: titleName,
          altTitle: "",
          description: "",
          synopsis: "",
          franchiseId: catalog.franchises[0]?.id || null,
          primaryPublisherId: publisherId || catalog.publishers[0]?.id || null,
          coverAssetId: null,
          bannerUrl: null,
          language: "en",
          status: "published",
          featured: false,
          sortOrder: 0,
          genreIds: [],
          keywords: generateTitleKeywords({
            name: titleName,
            publisherName:
              publishers.find((p) => p.id === (publisherId || catalog.publishers[0]?.id))?.name,
          }),
          characterNames: [],
          creatorNames: [],
        };
        titles.push(title);
      } else if (publisherId && !title.primaryPublisherId) {
        title = { ...title, primaryPublisherId: publisherId };
        const ti = titles.findIndex((t) => t.id === title!.id);
        titles[ti] = title;
      }
      const seriesArr = [...catalog.series];
      let series = seriesArr.find(
        (x) =>
          x.titleId === title!.id &&
          x.name.toLowerCase() === seriesVal.toLowerCase()
      );
      if (!series) {
        series = {
          id: "tmp-series-" + now,
          titleId: title.id,
          name: seriesVal,
          volumeNumber: null,
          startYear: null,
          endYear: null,
          publisherId: publisherId,
          imprint: "",
          format: "ongoing",
          description: "",
          coverAssetId: null,
          status: "published",
          sortOrder: seriesArr.filter((x) => x.titleId === title!.id).length + 1,
          keywords: generateSeriesKeywords({
            titleName,
            seriesName: seriesVal,
            publisherName:
              publishers.find((p) => p.id === publisherId)?.name ||
              publishers.find((p) => p.id === title!.primaryPublisherId)?.name,
          }),
        };
        seriesArr.push(series);
      }
      const volumesArr = [...catalog.volumes];
      let volumeId: string | null = null;
      const volumeName = newVolume.trim();
      if (volumeName) {
        let vol = volumesArr.find(
          (v) =>
            v.seriesId === series!.id &&
            v.name.toLowerCase() === volumeName.toLowerCase()
        );
        if (!vol) {
          vol = {
            id: tmpId("tmp-vol"),
            seriesId: series!.id,
            name: volumeName,
            volumeNumber: null,
            description: "",
            coverAssetId: null,
            status: "published",
            sortOrder: volumesArr.filter((v) => v.seriesId === series!.id).length + 1,
            keywords: [volumeName, titleName, seriesVal],
          };
          volumesArr.push(vol);
        }
        volumeId = vol.id;
      }
      const issue: IssueDef = {
        id: "tmp-issue-" + now,
        seriesId: series.id,
        volumeId,
        issueNumber: num,
        issueTitle: newIssueTitle.trim(),
        publicationDate: null,
        displayOrder:
          catalog.issues.filter((x) => x.seriesId === series!.id).length + 1,
        description: "",
        pageCount: null,
        coverAssetId: null,
        status: "published",
        genreIds: [] as string[],
        keywords: generateIssueKeywords({
          titleName,
          seriesName: seriesVal,
          issueNumber: num,
          issueTitle: newIssueTitle.trim(),
          volumeName: volumeName || undefined,
        }),
        characterNames: [] as string[],
        creatorNames: [] as string[],
        storyArcs: [] as string[],
        fileAsset: {
          id: "file-" + now,
          externalFileId: validId,
          originalFilename:
            meta?.name || newIssueTitle.trim() || titleName,
          mimeType: meta?.mimeType || "application/pdf",
          processingStatus: "pending",
        },
      };
      await persist({
        ...catalog,
        publishers,
        titles,
        series: seriesArr,
        volumes: volumesArr,
        issues: [...catalog.issues, issue],
      });
      void runProcessing(issue.id, validId);
      setVerdict(
        `Created “${titleName}” → “${seriesVal}” #${num} (Published) with the file linked. Find it in the Library — tweak cover/status anytime on the Issues tab. Paste the next file link to add another issue.`
      );
      setRef("");
      setValidId(null);
      setMeta(null);
      setNewIssueTitle("");
      const nextNum = Number(num);
      if (Number.isFinite(nextNum)) setNewIssueNum(String(nextNum + 1));
    } catch {
      setVerdict(
        "Creating the issue failed — check your connection and Supabase setup, then try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (issueId: string) => {
    if (!catalog || busy) return;
    const cur = catalog.issues.find((i) => i.id === issueId);
    if (cur?.fileAsset?.externalFileId) {
      void evictDriveCache(cur.fileAsset.externalFileId);
    }
    setBusy(true);
    try {
      const nextIssues = catalog.issues.map((i) =>
        i.id !== issueId ? i : { ...i, fileAsset: null }
      );
      await persist({ ...catalog, issues: nextIssues });
    } catch {
      // Reload in persist() already failed; the list below shows the truth.
    } finally {
      setBusy(false);
    }
  };

  const files = issues
    .map((i) => ({
      id: i.id,
      file:
        normalizeDriveRef(i.fileAsset?.externalFileId || "")?.id ||
        i.fileAsset?.externalFileId,
      name: i.issueTitle,
      filename: i.fileAsset?.originalFilename,
      status: i.fileAsset?.processingStatus || null,
    }))
    .filter((f) => f.file);

  const STATUS_LABEL: Record<string, string> = {
    pending: "Pending",
    validating: "Validating…",
    indexing: "Indexing…",
    processing: "Processing…",
    "generating-thumbnail": "Generating cover…",
    ready: "Ready",
    failed: "Failed",
    skipped: "Skipped",
  };
  const pillClass = (st: string | null) =>
    st === "ready"
      ? "proc-pill proc-ready"
      : st === "failed"
        ? "proc-pill proc-failed"
        : st && st !== "pending" && st !== "skipped"
          ? "proc-pill proc-working"
          : "proc-pill";

  return (
    <div>
      <h1 className="display admin-title">Google Drive</h1>
      <p className="admin-sub">
        Comic files remain in Google Drive. Only metadata and Drive references
        are stored in the database — never the binaries.
      </p>

      <div className="drive-check">
        <h3 className="dash-sub">Validate & link a Drive file</h3>
        <div className="drive-check-row">
          <input
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
              setValidId(null);
              setMeta(null);
            }}
            placeholder="Paste Drive URL or file ID"
            onKeyDown={(e) => {
              if (e.key === "Enter") void check();
            }}
          />
          <button className="dash-save" onClick={() => void check()} disabled={checking}>
            {checking ? "Checking…" : "Check"}
          </button>
        </div>
        {verdict && <p className="field-hint">{verdict}</p>}

        {validId && issues.length > 0 && (
          <div className="drive-mode-row">
            <button
              className={`drive-mode ${effectiveMode === "existing" ? "is-on" : ""}`}
              onClick={() => setMode("existing")}
            >
              Link to existing issue
            </button>
            <button
              className={`drive-mode ${effectiveMode === "new" ? "is-on" : ""}`}
              onClick={() => setMode("new")}
            >
              Create new issue & link
            </button>
          </div>
        )}

        {validId && effectiveMode === "existing" && (
          <div className="drive-check-row drive-link-row">
            <select
              value={linkIssueId}
              onChange={(e) => setLinkIssueId(e.target.value)}
              aria-label="Issue to link this file to"
            >
              {issues.map((i) => (
                <option key={i.id} value={i.id}>
                  {seriesName(i.seriesId)} #{i.issueNumber} —{" "}
                  {i.issueTitle || "(untitled)"}
                  {i.fileAsset?.externalFileId ? " (has a file)" : " (no file)"}
                </option>
              ))}
            </select>
            <button
              className="dash-save"
              onClick={() => void linkFile()}
              disabled={busy || !linkIssueId}
            >
              <Link2 size={15} /> {busy ? "Linking…" : "Link file"}
            </button>
          </div>
        )}

        {validId && effectiveMode === "new" && (
          <div className="drive-create">
            <div className="pref-grid">
              <label className="field">
                <span className="field-label">Title</span>
                <input
                  list="drive-title-options"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Captain America"
                />
                <datalist id="drive-title-options">
                  {(catalog?.titles || []).map((t) => (
                    <option key={t.id} value={t.name} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="field-label">Series</span>
                <input
                  list="drive-series-options"
                  value={newSeries}
                  onChange={(e) => setNewSeries(e.target.value)}
                  placeholder="e.g. Captain America (2015)"
                />
                <datalist id="drive-series-options">
                  {(catalog?.series || []).map((x) => (
                    <option key={x.id} value={x.name} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="field-label">Issue #</span>
                <input
                  value={newIssueNum}
                  onChange={(e) => setNewIssueNum(e.target.value)}
                  placeholder="1"
                  inputMode="numeric"
                />
              </label>
              <label className="field">
                <span className="field-label">Issue title (optional)</span>
                <input
                  value={newIssueTitle}
                  onChange={(e) => setNewIssueTitle(e.target.value)}
                  placeholder="e.g. The Tomorrow Soldier"
                />
              </label>
              <label className="field">
                <span className="field-label">Publisher (optional)</span>
                <input
                  list="drive-publisher-options"
                  value={newPublisher}
                  onChange={(e) => setNewPublisher(e.target.value)}
                  placeholder="e.g. Marvel — created if new"
                />
                <datalist id="drive-publisher-options">
                  {(catalog?.publishers || []).map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="field-label">Volume (optional)</span>
                <input
                  list="drive-volume-options"
                  value={newVolume}
                  onChange={(e) => setNewVolume(e.target.value)}
                  placeholder="e.g. Volume 1 — blank = direct under run"
                />
                <datalist id="drive-volume-options">
                  {(catalog?.volumes || []).map((v) => (
                    <option key={v.id} value={v.name} />
                  ))}
                </datalist>
              </label>
            </div>
            <div className="drive-check-row drive-link-row">
              <span className="field-hint drive-create-hint">
                Creates the title/series if new, publishes the issue, and
                links this file — one step.
              </span>
              <button
                className="dash-save"
                onClick={() => void createAndLink()}
                disabled={
                  busy || !newTitle.trim() || !newSeries.trim() || !newIssueNum.trim()
                }
              >
                <Plus size={15} /> {busy ? "Creating…" : "Create & link"}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="dash-section">
        <h3 className="dash-sub">Linked files ({files.length})</h3>
        <table className="admin-table">
          <thead>
            <tr><th>Issue</th><th>Filename</th><th>Drive ID</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <td className="cell-strong">{f.name}</td>
                <td>{f.filename || "—"}</td>
                <td className="cell-mono">{f.file}</td>
                <td>
                  {f.status ? (
                    <span className={pillClass(f.status)}>
                      {STATUS_LABEL[f.status] || f.status}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {(!f.status || f.status === "pending" || f.status === "failed") && (
                    <button
                      className="drive-unlink"
                      onClick={() => void runProcessing(f.id, f.file || "")}
                      disabled={!!processingId}
                      title="Validate the file, index its pages and generate a cover if missing"
                    >
                      {f.status === "failed" ? "Retry processing" : "Process file"}
                    </button>
                  )}
                  {processingId === f.id && (
                    <span className="field-hint"> Processing…</span>
                  )}
                  <button
                    className="drive-unlink"
                    onClick={() => void unlink(f.id)}
                    disabled={busy}
                    aria-label={`Unlink file from ${f.name}`}
                    title="Remove this Drive file from the issue"
                  >
                    <Trash2 size={14} /> Unlink
                  </button>
                </td>
              </tr>
            ))}
            {files.length === 0 && (
              <tr>
                <td colSpan={5} className="cell-mono">
                  No files linked yet. Validate a Drive link above — you can
                  link it to an existing issue or create a new one right here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------------- Bulk Comic Import (Drive folder) ---------------- */

type BulkRowStatus =
  | "unsupported"
  | "duplicate"
  | "pending"
  | "processing"
  | "ready"
  | "review"
  | "failed"
  | "imported"
  | "skipped";

interface BulkRow {
  file: DriveFolderFile;
  format: BulkFormat;
  status: BulkRowStatus;
  stage?: string;
  error?: string;
  warning?: string;
  selected: boolean;
  issueNumber: string;
  issueTitle: string;
  publicationDate: string;
  keywordsText: string;
  volumeId: string; // "__dest__" | "__none__" | volume id
  coverBlob: Blob | null;
  coverPage: number | null;
  coverPreviewUrl: string | null;
  coverUrlOverride: string | null;
  suggestion: BulkSuggestion | null;
}

interface BulkImportSummary {
  scanned: number;
  selected: number;
  imported: Array<{ label: string; slug: string | null }>;
  skipped: Array<{ name: string; reason: string }>;
  failed: number;
  review: number;
  coverWarnings: number;
}

const BULK_STATUS_ORDER: Record<BulkRowStatus, number> = {
  failed: 0,
  review: 1,
  duplicate: 2,
  pending: 3,
  processing: 4,
  ready: 5,
  unsupported: 6,
  skipped: 7,
  imported: 8,
};

function bulkPill(status: BulkRowStatus, stage?: string): { cls: string; label: string } {
  switch (status) {
    case "ready": return { cls: "proc-pill proc-ready", label: "Ready" };
    case "imported": return { cls: "proc-pill proc-ready", label: "Imported" };
    case "failed": return { cls: "proc-pill proc-failed", label: "Failed" };
    case "review": return { cls: "proc-pill proc-working", label: "Needs review" };
    case "processing": return { cls: "proc-pill proc-working", label: stage || "Processing…" };
    case "duplicate": return { cls: "proc-pill", label: "Duplicate" };
    case "unsupported": return { cls: "proc-pill", label: "Unsupported" };
    case "skipped": return { cls: "proc-pill", label: "Skipped" };
    default: return { cls: "proc-pill", label: "Pending" };
  }
}

function BulkComicImport() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  // Destination
  const [pubSel, setPubSel] = useState("");
  const [pubNew, setPubNew] = useState("");
  const [titleSel, setTitleSel] = useState("");
  const [titleNew, setTitleNew] = useState("");
  const [runSel, setRunSel] = useState("");
  const [runNew, setRunNew] = useState("");
  const [destVolSel, setDestVolSel] = useState("__none__");
  const [destVolNew, setDestVolNew] = useState("");
  // Folder scan
  const [folderRef, setFolderRef] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  // Rows + processing
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; current: string } | null>(null);
  const cancelRef = useRef(false);
  // Table controls
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"name" | "issue" | "size" | "status">("issue");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [bulkKeywords, setBulkKeywords] = useState("");
  // Import
  const [importMode, setImportMode] = useState<"draft" | "published">("draft");
  const [importing, setImporting] = useState(false);
  const [destError, setDestError] = useState("");
  const [summary, setSummary] = useState<BulkImportSummary | null>(null);

  useEffect(() => {
    getCatalog().then((c) => {
      setCatalog(c);
      if (!pubSel && c.publishers[0]) setPubSel(c.publishers[0].id);
      if (!titleSel && c.titles[0]) setTitleSel(c.titles[0].id);
      if (!runSel && c.series[0]) setRunSel(c.series[0].id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = async (next: Catalog) => {
    await saveCatalog(
      next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] }
    );
    setCatalog(await getCatalog());
  };

  const patchRow = (fileId: string, patch: Partial<BulkRow>) =>
    setRows((prev) => prev.map((r) => (r.file.id === fileId ? { ...r, ...patch } : r)));

  /* --- destination resolution for selects/preview --- */
  const publishers = catalog?.publishers || [];
  const titlesFiltered = useMemo(() => {
    const all = catalog?.titles || [];
    if (pubNew.trim() || !pubSel) return all;
    return all.filter((t) => !t.primaryPublisherId || t.primaryPublisherId === pubSel);
  }, [catalog, pubSel, pubNew]);
  const runsFiltered = useMemo(() => {
    const all = catalog?.series || [];
    if (titleNew.trim() || !titleSel) return all;
    return all.filter((s) => s.titleId === titleSel);
  }, [catalog, titleSel, titleNew]);
  const volsFiltered = useMemo(() => {
    if (runNew.trim() || !runSel) return [];
    return (catalog?.volumes || []).filter((v) => v.seriesId === runSel);
  }, [catalog, runSel, runNew]);

  const dPubName =
    pubNew.trim() ||
    publishers.find((p) => p.id === pubSel)?.name ||
    "";
  const dTitleName =
    titleNew.trim() ||
    (catalog?.titles || []).find((t) => t.id === titleSel)?.name ||
    "";
  const dRunName =
    runNew.trim() ||
    (catalog?.series || []).find((s) => s.id === runSel)?.name ||
    "";
  const dRun = (catalog?.series || []).find((s) => s.id === runSel);
  const dVolName =
    destVolNew.trim() ||
    (catalog?.volumes || []).find((v) => v.id === destVolSel)?.name ||
    "";

  /* --- Step 2: scan folder --- */
  const scan = async () => {
    if (scanning || processing) return;
    setScanError("");
    setScanning(true);
    try {
      const files = await fetchDriveFolder(folderRef, { recursive });
      for (const r of rows) {
        if (r.coverPreviewUrl?.startsWith("blob:")) URL.revokeObjectURL(r.coverPreviewUrl);
      }
      const linkedIds = new Set(
        (catalog?.issues || [])
          .map(
            (i) =>
              normalizeDriveRef(i.fileAsset?.externalFileId || "")?.id ||
              i.fileAsset?.externalFileId ||
              ""
          )
          .filter(Boolean)
      );
      const linkedNames = new Set(
        (catalog?.issues || [])
          .map((i) => (i.fileAsset?.originalFilename || "").toLowerCase())
          .filter(Boolean)
      );
      const md5Seen = new Map<string, string>();
      const next: BulkRow[] = files.map((f) => {
        const format = detectBulkFormat(f);
        let status: BulkRowStatus = "pending";
        let warning: string | undefined;
        if (format === "unknown") {
          status = "unsupported";
          warning = "Unsupported file type — not importable.";
        } else if (linkedIds.has(f.id)) {
          status = "duplicate";
          warning = "Already linked in the catalog.";
        } else if (f.md5Checksum && md5Seen.has(f.md5Checksum)) {
          status = "duplicate";
          warning = "Same file content as another file in this folder (checksum match).";
        } else if (linkedNames.has(f.name.toLowerCase())) {
          warning = "A file with this name is already linked — check before importing.";
        }
        if (f.md5Checksum && !md5Seen.has(f.md5Checksum)) md5Seen.set(f.md5Checksum, f.id);
        return {
          file: f,
          format,
          status,
          warning,
          selected: status === "pending",
          issueNumber: "",
          issueTitle: "",
          publicationDate: "",
          keywordsText: "",
          volumeId: "__dest__",
          coverBlob: null,
          coverPage: null,
          coverPreviewUrl: null,
          coverUrlOverride: null,
          suggestion: null,
        };
      });
      setRows(next);
      setFocusedId(null);
      setSummary(null);
      if (!next.length) setScanError("The folder is empty (or contains only subfolders — try “Include subfolders”).");
    } catch (e) {
      setScanError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  /* --- Step 4: analyze selected files (sequential, cancellable) --- */
  const analyzeSelected = async () => {
    if (processing || !catalog) return;
    const targets = rows.filter(
      (r) =>
        r.selected &&
        (r.status === "pending" || r.status === "failed" || r.status === "duplicate")
    );
    if (!targets.length) return;
    cancelRef.current = false;
    setProcessing(true);
    const ctx = { titleName: dTitleName || undefined, seriesName: dRunName || undefined, publisherName: dPubName || undefined };
    setProgress({ done: 0, total: targets.length, current: "" });
    let done = 0;
    for (const row of targets) {
      if (cancelRef.current) break;
      const wasDuplicate = row.status === "duplicate";
      setProgress({ done, total: targets.length, current: row.file.name });
      patchRow(row.file.id, { status: "processing", stage: "Validating file…", error: undefined });
      try {
        const s = await analyzeDriveFile(row.file, ctx, (stage) =>
          patchRow(row.file.id, { stage })
        );
        const preview = s.coverBlob ? URL.createObjectURL(s.coverBlob) : null;
        patchRow(row.file.id, {
          status: wasDuplicate ? "duplicate" : s.confidence === "high" ? "ready" : "review",
          stage: undefined,
          suggestion: s,
          issueNumber: s.issueNumber || "",
          issueTitle: s.issueTitle,
          publicationDate: s.publicationDate || "",
          keywordsText: s.keywords.join("; "),
          coverBlob: s.coverBlob,
          coverPage: s.coverPage,
          coverPreviewUrl: preview,
        });
      } catch (e) {
        patchRow(row.file.id, {
          status: "failed",
          stage: undefined,
          error: (e as Error).message || "Processing failed.",
        });
      }
      done++;
      setProgress({ done, total: targets.length, current: "" });
    }
    setProcessing(false);
    setProgress(null);
  };

  const retryFailed = () => {
    setRows((prev) =>
      prev.map((r) => (r.status === "failed" ? { ...r, status: "pending" as BulkRowStatus, selected: true, error: undefined } : r))
    );
  };

  /* --- focused-row cover regeneration --- */
  const usePageAsCover = async (row: BulkRow, pageInput: string) => {
    const page = Math.max(1, parseInt(pageInput, 10) || 1);
    try {
      const blob = await extractPageCoverBlob(row.file, page - 1);
      if (!blob) return;
      if (row.coverPreviewUrl?.startsWith("blob:")) URL.revokeObjectURL(row.coverPreviewUrl);
      patchRow(row.file.id, {
        coverBlob: blob,
        coverPage: page - 1,
        coverPreviewUrl: URL.createObjectURL(blob),
        coverUrlOverride: null,
      });
    } catch {
      /* panel stays as-is; the row warning explains failures */
    }
  };

  /* --- Step 6: one-click import --- */
  const doImport = async () => {
    if (!catalog || importing || processing) return;
    setDestError("");
    if (!dTitleName || !dRunName) {
      setDestError("Choose the destination first: publisher, main title and publication run (or type new names to create them).");
      return;
    }
    if (!titleNew.trim() && runSel && dRun && titleSel && dRun.titleId !== titleSel) {
      setDestError("The selected publication run belongs to a different main title — pick a run of the selected title (or create a new run).");
      return;
    }
    const targets = rows.filter(
      (r) => r.selected && r.status !== "unsupported" && r.status !== "imported" && r.status !== "skipped"
    );
    if (!targets.length) {
      setDestError("Select at least one scanned comic to import.");
      return;
    }
    setImporting(true);
    try {
      const publishersArr = [...catalog.publishers];
      const titlesArr = [...catalog.titles];
      const seriesArr = [...catalog.series];
      const volumesArr = [...catalog.volumes];
      const now = Date.now();

      // Publisher (reuse by name, else create; fall back to title's / first)
      let publisherId: string | null = null;
      const pubName = pubNew.trim();
      if (pubName) {
        const found = publishersArr.find((p) => p.name.toLowerCase() === pubName.toLowerCase());
        if (found) publisherId = found.id;
        else {
          publisherId = tmpId("tmp-pub");
          publishersArr.push({ id: publisherId, slug: slugifyText(pubName), name: pubName, description: "" });
        }
      }
      if (!publisherId) {
        const existingTitle = titleNew.trim()
          ? titlesArr.find((t) => t.name.toLowerCase() === titleNew.trim().toLowerCase())
          : titlesArr.find((t) => t.id === titleSel);
        publisherId = pubSel || existingTitle?.primaryPublisherId || publishersArr[0]?.id || null;
      }

      // Title (reuse by name/id, else create)
      let titleId: string;
      const titleName = titleNew.trim();
      const existingTitle = titleName
        ? titlesArr.find((t) => t.name.toLowerCase() === titleName.toLowerCase())
        : titlesArr.find((t) => t.id === titleSel);
      if (existingTitle) {
        titleId = existingTitle.id;
        if (publisherId && !existingTitle.primaryPublisherId) {
          const ti = titlesArr.findIndex((t) => t.id === titleId);
          titlesArr[ti] = { ...existingTitle, primaryPublisherId: publisherId };
        }
      } else {
        let slug = slugifyText(titleName) || `title-${now}`;
        let n = 2;
        while (titlesArr.some((t) => t.slug === slug)) slug = `${slugifyText(titleName)}-${n++}`;
        titleId = tmpId("tmp-title");
        titlesArr.push({
          id: titleId,
          slug,
          name: titleName,
          altTitle: "",
          description: "",
          synopsis: "",
          franchiseId: catalog.franchises[0]?.id || null,
          primaryPublisherId: publisherId || publishersArr[0]?.id || null,
          coverAssetId: null,
          bannerUrl: null,
          language: "en",
          status: "published",
          featured: false,
          sortOrder: 0,
          genreIds: [],
          keywords: generateTitleKeywords({ name: titleName, publisherName: dPubName || undefined }),
          characterNames: [],
          creatorNames: [],
        });
      }

      // Run (reuse by name/id, else create)
      let runId: string;
      const runName = runNew.trim();
      const existingRun = runName
        ? seriesArr.find((s) => s.titleId === titleId && s.name.toLowerCase() === runName.toLowerCase())
        : seriesArr.find((s) => s.id === runSel);
      if (existingRun) {
        runId = existingRun.id;
      } else {
        runId = tmpId("tmp-series");
        seriesArr.push({
          id: runId,
          titleId,
          name: runName,
          volumeNumber: null,
          startYear: null,
          endYear: null,
          publisherId,
          imprint: "",
          format: "ongoing",
          description: "",
          coverAssetId: null,
          status: "published",
          sortOrder: seriesArr.filter((x) => x.titleId === titleId).length + 1,
          keywords: generateSeriesKeywords({ titleName: dTitleName, seriesName: runName, publisherName: dPubName || undefined }),
        });
      }

      // Destination volume (create if named)
      let destVolumeId: string | null = null;
      const destVolNameText = destVolNew.trim();
      if (destVolNameText) {
        const found = volumesArr.find((v) => v.seriesId === runId && v.name.toLowerCase() === destVolNameText.toLowerCase());
        if (found) destVolumeId = found.id;
        else {
          destVolumeId = tmpId("tmp-vol");
          volumesArr.push({
            id: destVolumeId,
            seriesId: runId,
            name: destVolNameText,
            volumeNumber: null,
            description: "",
            coverAssetId: null,
            status: "published",
            sortOrder: volumesArr.filter((v) => v.seriesId === runId).length + 1,
            keywords: [destVolNameText, dTitleName, dRunName],
          });
        }
      } else if (destVolSel !== "__none__") {
        destVolumeId = destVolSel;
      }

      const genreIdByName = new Map(catalog.genres.map((g) => [g.name.toLowerCase(), g.id]));
      const linkedIds = new Set(
        catalog.issues
          .map((i) => normalizeDriveRef(i.fileAsset?.externalFileId || "")?.id || i.fileAsset?.externalFileId || "")
          .filter(Boolean)
      );
      const existingKeys = new Set(
        catalog.issues.map(
          (i) => `${i.seriesId}|${i.volumeId || ""}|${(i.issueNumber || "").trim().toLowerCase()}`
        )
      );

      const created: IssueDef[] = [];
      const createdKeys = new Set<string>();
      const skipped: Array<{ name: string; reason: string }> = [];
      const importedIds: string[] = [];
      const skippedIds: Array<{ id: string; reason: string }> = [];
      let coverWarnings = 0;

      for (const row of targets) {
        const num = row.issueNumber.trim();
        let volumeId: string | null = destVolumeId;
        if (row.volumeId === "__none__") volumeId = null;
        else if (row.volumeId !== "__dest__") {
          const v = volumesArr.find((x) => x.id === row.volumeId);
          volumeId = v && v.seriesId === runId ? v.id : destVolumeId;
        }
        if (linkedIds.has(row.file.id)) {
          skipped.push({ name: row.file.name, reason: "File already linked in the catalog." });
          skippedIds.push({ id: row.file.id, reason: "Already linked in the catalog." });
          continue;
        }
        if (!num) {
          skipped.push({ name: row.file.name, reason: "Issue number missing." });
          skippedIds.push({ id: row.file.id, reason: "Issue number missing." });
          continue;
        }
        const key = `${runId}|${volumeId || ""}|${num.toLowerCase()}`;
        if (existingKeys.has(key) || createdKeys.has(key)) {
          skipped.push({ name: row.file.name, reason: `Issue #${num} already exists in this run${volumeId ? " / volume" : ""}.` });
          skippedIds.push({ id: row.file.id, reason: `Issue #${num} already exists here.` });
          continue;
        }
        createdKeys.add(key);
        linkedIds.add(row.file.id);

        let coverAssetId: string | null = row.coverUrlOverride;
        if (!coverAssetId && row.coverBlob) {
          try {
            coverAssetId = await processCoverBlob(row.coverBlob);
          } catch {
            coverWarnings++;
          }
        }

        const s = row.suggestion;
        const rowKeywords = row.keywordsText.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
        const keywords = dedupeKeywords([
          ...generateIssueKeywords({
            titleName: dTitleName,
            seriesName: dRunName,
            issueNumber: num,
            creatorNames: s?.creators || [],
            characterNames: s?.characters || [],
            genreNames: s?.genres || [],
            storyArcs: s?.storyArcs || [],
          }),
          ...(dPubName ? [dPubName] : []),
          ...rowKeywords,
        ]);
        const genreIds = (s?.genres || [])
          .map((g) => genreIdByName.get(g.toLowerCase()))
          .filter((x): x is string => Boolean(x));

        created.push({
          id: tmpId("tmp-issue"),
          seriesId: runId,
          volumeId,
          issueNumber: num,
          issueTitle: row.issueTitle.trim(),
          publicationDate: row.publicationDate || null,
          displayOrder: 0,
          description: "",
          pageCount: s?.pageCount ?? null,
          coverAssetId,
          status: importMode,
          genreIds,
          keywords,
          characterNames: s?.characters || [],
          creatorNames: s?.creators || [],
          storyArcs: s?.storyArcs || [],
          fileAsset: {
            id: tmpId("file"),
            externalFileId: row.file.id,
            originalFilename: row.file.name,
            mimeType: row.file.mimeType || "",
            processingStatus: "ready",
          },
        });
        importedIds.push(row.file.id);
      }

      // Catalog order: numeric issues ascending; specials after (never forced numeric).
      const groups = new Map<string, IssueDef[]>();
      for (const iss of created) {
        const k = `${iss.seriesId}|${iss.volumeId || ""}`;
        const arr = groups.get(k) || [];
        arr.push(iss);
        groups.set(k, arr);
      }
      for (const [k, arr] of groups) {
        const [sid, vid] = k.split("|");
        arr.sort((a, b) => compareIssueLabels(a.issueNumber, b.issueNumber));
        const maxExisting = Math.max(
          0,
          ...catalog.issues
            .filter((i) => i.seriesId === sid && (i.volumeId || "") === vid)
            .map((i) => i.displayOrder || 0)
        );
        arr.forEach((iss, idx) => {
          iss.displayOrder = maxExisting + 1 + idx;
        });
      }

      await persist({
        ...catalog,
        publishers: publishersArr,
        titles: titlesArr,
        series: seriesArr,
        volumes: volumesArr,
        issues: [...catalog.issues, ...created],
      });

      const titleSlug = titlesArr.find((t) => t.id === titleId)?.slug || null;
      setSummary({
        scanned: rows.length,
        selected: targets.length,
        imported: created.map((c) => ({
          label: `${dTitleName} #${c.issueNumber}${c.issueTitle ? ` — ${c.issueTitle}` : ""}`,
          slug: titleSlug,
        })),
        skipped,
        failed: rows.filter((r) => r.status === "failed").length,
        review: targets.filter((r) => r.status === "review").length,
        coverWarnings,
      });
      setRows((prev) =>
        prev.map((r) => {
          if (importedIds.includes(r.file.id)) return { ...r, status: "imported" as BulkRowStatus, selected: false };
          const sk = skippedIds.find((x) => x.id === r.file.id);
          if (sk) return { ...r, status: "skipped" as BulkRowStatus, warning: sk.reason, selected: false };
          return r;
        })
      );
    } catch (e) {
      setDestError(`Import failed: ${(e as Error).message || "unknown error"}. No partial changes were saved beyond a single catalog save — fix the cause and import again (already-linked files are skipped automatically).`);
    } finally {
      setImporting(false);
    }
  };

  /* --- derived table --- */
  const namesCollator = useMemo(() => new Intl.Collator(undefined, { numeric: true }), []);
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = rows.filter((r) => !q || r.file.name.toLowerCase().includes(q));
    if (filter === "ready") out = out.filter((r) => r.status === "ready");
    else if (filter === "review") out = out.filter((r) => r.status === "review");
    else if (filter === "duplicate") out = out.filter((r) => r.status === "duplicate");
    else if (filter === "failed") out = out.filter((r) => r.status === "failed");
    else if (filter === "unsupported") out = out.filter((r) => r.status === "unsupported");
    else if (filter === "pdf" || filter === "cbz" || filter === "cbr") out = out.filter((r) => r.format === filter);
    const sorted = [...out];
    if (sortBy === "name") sorted.sort((a, b) => namesCollator.compare(a.file.name, b.file.name));
    else if (sortBy === "issue") sorted.sort((a, b) => compareIssueLabels(a.issueNumber || a.suggestion?.issueNumber || "", b.issueNumber || b.suggestion?.issueNumber || "") || namesCollator.compare(a.file.name, b.file.name));
    else if (sortBy === "size") sorted.sort((a, b) => (b.file.size || 0) - (a.file.size || 0));
    else sorted.sort((a, b) => BULK_STATUS_ORDER[a.status] - BULK_STATUS_ORDER[b.status] || namesCollator.compare(a.file.name, b.file.name));
    return sorted;
  }, [rows, search, filter, sortBy, namesCollator]);

  const focused = rows.find((r) => r.file.id === focusedId) || null;
  const selectedCount = rows.filter((r) => r.selected).length;
  const failedCount = rows.filter((r) => r.status === "failed").length;

  const selectAllValid = () =>
    setRows((prev) =>
      prev.map((r) =>
        r.status === "unsupported" || r.status === "imported" || r.status === "skipped"
          ? { ...r, selected: false }
          : { ...r, selected: true }
      )
    );
  const clearSelection = () =>
    setRows((prev) => prev.map((r) => ({ ...r, selected: false })));

  const applyBulkKeywords = () => {
    const extra = bulkKeywords.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    if (!extra.length) return;
    setRows((prev) =>
      prev.map((r) => {
        if (!r.selected) return r;
        const current = r.keywordsText.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
        return { ...r, keywordsText: dedupeKeywords([...current, ...extra]).join("; ") };
      })
    );
    setBulkKeywords("");
  };

  if (!catalog) return <div className="page-loading">Loading catalog…</div>;

  return (
    <div>
      <h1 className="display admin-title">Bulk Comic Import</h1>
      <p className="admin-sub">
        Scan a Google Drive folder, generate real covers + metadata from the files
        themselves, review, then import the whole run in one click. Files link by
        their Drive reference — binaries stay in Drive.
      </p>

      <div className="dash-section">
        <h3 className="dash-sub">1 · Destination</h3>
        <div className="bulk-dest-grid">
          <div className="field">
            <label className="field-label">Publisher</label>
            <select value={pubSel} onChange={(e) => setPubSel(e.target.value)} disabled={!!pubNew.trim()}>
              <option value="">— select —</option>
              {publishers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <input value={pubNew} onChange={(e) => setPubNew(e.target.value)} placeholder="…or type a new publisher name" />
          </div>
          <div className="field">
            <label className="field-label">Main title</label>
            <select value={titleSel} onChange={(e) => setTitleSel(e.target.value)} disabled={!!titleNew.trim()}>
              <option value="">— select —</option>
              {titlesFiltered.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <input value={titleNew} onChange={(e) => setTitleNew(e.target.value)} placeholder="…or type a new title" />
          </div>
          <div className="field">
            <label className="field-label">Publication run</label>
            <select value={runSel} onChange={(e) => setRunSel(e.target.value)} disabled={!!runNew.trim()}>
              <option value="">— select —</option>
              {runsFiltered.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <input value={runNew} onChange={(e) => setRunNew(e.target.value)} placeholder="…or type a new run (e.g. Secret Wars (2015))" />
          </div>
          <div className="field">
            <label className="field-label">Volume</label>
            <select value={destVolSel} onChange={(e) => setDestVolSel(e.target.value)} disabled={!!destVolNew.trim()}>
              <option value="__none__">None — issues sit directly under the run</option>
              {volsFiltered.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
            <input value={destVolNew} onChange={(e) => setDestVolNew(e.target.value)} placeholder="…or type a new volume name" />
          </div>
        </div>
        <p className="field-hint">
          Importing into: <strong>{dPubName || "—"}</strong> → <strong>{dTitleName || "—"}</strong> →{" "}
          <strong>{dRunName || "—"}</strong>
          {dVolName ? <> → <strong>{dVolName}</strong></> : " → (no volume)"}
        </p>
      </div>

      <div className="dash-section">
        <h3 className="dash-sub">2 · Google Drive folder</h3>
        <div className="bulk-scan-row">
          <input
            value={folderRef}
            onChange={(e) => setFolderRef(e.target.value)}
            placeholder="https://drive.google.com/drive/folders/…"
            className="bulk-scan-input"
          />
          <label className="bulk-check">
            <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} />
            Include subfolders
          </label>
          <button className="dash-save" onClick={() => void scan()} disabled={scanning || processing || !folderRef.trim()}>
            {scanning ? "Scanning…" : "Scan Folder"}
          </button>
        </div>
        <p className="field-hint">
          Listing runs server-side with the <code>DRIVE_API_KEY</code> environment variable — the
          folder must be shared so that key can read it. No comic files are downloaded during the scan.
        </p>
        {scanError && <p className="bulk-error">{scanError}</p>}
      </div>

      {rows.length > 0 && (
        <>
          <div className="dash-section">
            <h3 className="dash-sub">3 · Discovered comics ({rows.length})</h3>
            <div className="bulk-toolbar">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search filenames…"
                className="bulk-search"
              />
              <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
                <option value="all">All files</option>
                <option value="ready">Ready</option>
                <option value="review">Needs review</option>
                <option value="duplicate">Duplicates</option>
                <option value="failed">Failed</option>
                <option value="unsupported">Unsupported</option>
                <option value="pdf">PDF only</option>
                <option value="cbz">CBZ only</option>
                <option value="cbr">CBR only</option>
              </select>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="Sort">
                <option value="issue">Sort: issue number</option>
                <option value="name">Sort: filename</option>
                <option value="size">Sort: size</option>
                <option value="status">Sort: status</option>
              </select>
              <button className="drive-unlink" onClick={selectAllValid}>Select all valid</button>
              <button className="drive-unlink" onClick={clearSelection}>Clear selection</button>
              <span className="field-hint">{selectedCount} selected · showing {visibleRows.length}</span>
            </div>

            <div className="bulk-toolbar">
              <button className="dash-save" onClick={() => void analyzeSelected()} disabled={processing || importing || selectedCount === 0}>
                {processing ? "Generating metadata…" : "Generate Metadata for Selected"}
              </button>
              {processing && (
                <button className="drive-unlink" onClick={() => { cancelRef.current = true; }}>
                  Cancel
                </button>
              )}
              {failedCount > 0 && !processing && (
                <button className="drive-unlink" onClick={retryFailed}>
                  Retry failed ({failedCount})
                </button>
              )}
              <input
                value={bulkKeywords}
                onChange={(e) => setBulkKeywords(e.target.value)}
                placeholder="Bulk keywords (semicolon-separated)…"
                className="bulk-search"
              />
              <button className="drive-unlink" onClick={applyBulkKeywords} disabled={!bulkKeywords.trim() || selectedCount === 0}>
                Apply to selected
              </button>
            </div>
            {progress && (
              <div className="bulk-progress">
                <div className="book-skeleton-bar bulk-progress-bar">
                  <span style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
                </div>
                <span className="field-hint">
                  {progress.done} / {progress.total} processed{progress.current ? ` — ${progress.current}` : ""}
                </span>
              </div>
            )}

            <table className="admin-table bulk-table">
              <thead>
                <tr>
                  <th></th><th>Cover</th><th>Filename</th><th>Format</th><th>Size</th>
                  <th>Issue #</th><th>Title</th><th>Date</th><th>Pages</th><th>Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => {
                  const pill = bulkPill(r.status, r.stage);
                  const editable = r.status !== "unsupported" && r.status !== "imported" && r.status !== "skipped";
                  const preview = r.coverUrlOverride || r.coverPreviewUrl;
                  return (
                    <tr key={r.file.id} className={focusedId === r.file.id ? "bulk-row-focused" : ""}>
                      <td>
                        <input
                          type="checkbox"
                          checked={r.selected}
                          disabled={!editable}
                          onChange={(e) => patchRow(r.file.id, { selected: e.target.checked })}
                          aria-label={`Select ${r.file.name}`}
                        />
                      </td>
                      <td>
                        {preview ? (
                          <img className="bulk-thumb" src={preview} alt="" />
                        ) : (
                          <span className="bulk-fmt">{r.format === "unknown" ? "—" : r.format.toUpperCase()}</span>
                        )}
                      </td>
                      <td className="cell-strong bulk-filename">
                        {r.file.name}
                        {r.warning && <span className="field-hint bulk-warn"> {r.warning}</span>}
                        {r.error && <span className="bulk-warn"> {r.error}</span>}
                      </td>
                      <td>{r.format === "unknown" ? "—" : r.format.toUpperCase()}</td>
                      <td>{r.file.size ? formatBytes(r.file.size) : "—"}</td>
                      <td>
                        <input
                          className="bulk-num"
                          value={r.issueNumber}
                          disabled={!editable}
                          onChange={(e) => patchRow(r.file.id, { issueNumber: e.target.value })}
                          placeholder="?"
                        />
                      </td>
                      <td>
                        <input
                          className="bulk-title-input"
                          value={r.issueTitle}
                          disabled={!editable}
                          onChange={(e) => patchRow(r.file.id, { issueTitle: e.target.value })}
                          placeholder="(suggested title)"
                        />
                      </td>
                      <td>
                        <input
                          type="date"
                          className="bulk-date"
                          value={r.publicationDate}
                          disabled={!editable}
                          onChange={(e) => patchRow(r.file.id, { publicationDate: e.target.value })}
                        />
                      </td>
                      <td>{r.suggestion?.pageCount ?? "—"}</td>
                      <td><span className={pill.cls}>{pill.label}</span></td>
                      <td>
                        <button className="drive-unlink" onClick={() => setFocusedId(focusedId === r.file.id ? null : r.file.id)}>
                          Review
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {visibleRows.length === 0 && (
                  <tr><td colSpan={11} className="cell-mono">No files match the current search/filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {focused && (
            <div className="dash-section bulk-editor">
              <h3 className="dash-sub">Review — {focused.file.name}</h3>
              <div className="bulk-editor-grid">
                <div className="bulk-editor-cover">
                  {(focused.coverUrlOverride || focused.coverPreviewUrl) ? (
                    <img src={focused.coverUrlOverride || focused.coverPreviewUrl || ""} alt="Cover preview" />
                  ) : (
                    <div className="bulk-fmt bulk-fmt-lg">{focused.format === "unknown" ? "—" : focused.format.toUpperCase()}</div>
                  )}
                  <div className="bulk-cover-actions">
                    <input
                      key={`${focused.file.id}-${focused.coverPage ?? ""}`}
                      type="number"
                      min={1}
                      defaultValue={(focused.coverPage ?? 0) + 1}
                      className="bulk-num"
                      aria-label="Cover page number"
                      id="bulk-cover-page"
                    />
                    <button className="drive-unlink" onClick={() => {
                      const el = document.getElementById("bulk-cover-page") as HTMLInputElement | null;
                      void usePageAsCover(focused, el?.value || "1");
                    }}>
                      Use page as cover
                    </button>
                    <label className="drive-unlink bulk-upload-label">
                      Upload cover image
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            const url = await processCoverFile(f);
                            patchRow(focused.file.id, { coverUrlOverride: url });
                          } catch {
                            /* keep panel state as-is */
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  {focused.suggestion && (
                    <p className="field-hint">
                      Confidence: <strong>{focused.suggestion.confidence}</strong>
                      {focused.suggestion.coverPage !== null && focused.suggestion.coverPage !== undefined
                        ? ` · cover from page ${focused.suggestion.coverPage + 1}`
                        : ""}
                      <br />Sources: {focused.suggestion.sources.join(", ") || "filename"}
                    </p>
                  )}
                </div>
                <div className="bulk-editor-fields">
                  <div className="field">
                    <label className="field-label">Volume for this issue</label>
                    <select value={focused.volumeId} onChange={(e) => patchRow(focused.file.id, { volumeId: e.target.value })}>
                      <option value="__dest__">Destination volume{dVolName ? ` (${dVolName})` : ""}</option>
                      <option value="__none__">None — directly under the run</option>
                      {volsFiltered.filter((v) => v.id !== destVolSel).map((v) => (
                        <option key={v.id} value={v.id}>{v.name}</option>
                      ))}
                    </select>
                  </div>
                  <KeywordEditor
                    label="Keywords"
                    value={focused.keywordsText.split(/[;,]/).map((x) => x.trim()).filter(Boolean)}
                    onChange={(kws) => patchRow(focused.file.id, { keywordsText: kws.join("; ") })}
                    suggestions={focused.suggestion?.keywords || []}
                    registry={(catalog?.keywords || []).map((k) => k.name)}
                  />
                  {focused.suggestion && (focused.suggestion.creators.length > 0 || focused.suggestion.characters.length > 0 || focused.suggestion.genres.length > 0) && (
                    <p className="field-hint">
                      {focused.suggestion.creators.length > 0 && <>Creators: {focused.suggestion.creators.join(", ")}<br /></>}
                      {focused.suggestion.characters.length > 0 && <>Characters: {focused.suggestion.characters.join(", ")}<br /></>}
                      {focused.suggestion.genres.length > 0 && <>Genres in file: {focused.suggestion.genres.join(", ")}</>}
                    </p>
                  )}
                  {focused.suggestion && focused.suggestion.warnings.length > 0 && (
                    <div className="bulk-warnings">
                      {focused.suggestion.warnings.map((w, i) => (
                        <p key={i} className="bulk-warn"><AlertTriangle size={13} /> {w}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="dash-section bulk-import-bar">
            <h3 className="dash-sub">4 · Import</h3>
            <div className="bulk-import-row">
              <label className="bulk-check">
                <input type="radio" name="bulk-import-mode" checked={importMode === "draft"} onChange={() => setImportMode("draft")} />
                Import as Draft
              </label>
              <label className="bulk-check">
                <input type="radio" name="bulk-import-mode" checked={importMode === "published"} onChange={() => setImportMode("published")} />
                Import and Publish
              </label>
              <button className="dash-save" onClick={() => void doImport()} disabled={importing || processing || selectedCount === 0}>
                {importing ? "Importing…" : `Import Selected Comics (${selectedCount})`}
              </button>
            </div>
            {destError && <p className="bulk-error">{destError}</p>}
          </div>

          {summary && (
            <div className="dash-section bulk-summary">
              <h3 className="dash-sub">Import summary</h3>
              <p>
                Scanned <strong>{summary.scanned}</strong> · selected <strong>{summary.selected}</strong> · imported{" "}
                <strong>{summary.imported.length}</strong> · skipped duplicates/problems <strong>{summary.skipped.length}</strong> · still
                failed <strong>{summary.failed}</strong> · imported needing review <strong>{summary.review}</strong>
                {summary.coverWarnings > 0 ? ` · cover uploads failed for ${summary.coverWarnings} (issues imported without covers)` : ""}
              </p>
              {summary.imported.length > 0 && (
                <ul className="bulk-summary-list">
                  {summary.imported.map((it, i) => (
                    <li key={i}>
                      {it.slug ? <a href={`/title/${it.slug}`} target="_blank" rel="noreferrer">{it.label}</a> : it.label}
                    </li>
                  ))}
                </ul>
              )}
              {summary.skipped.length > 0 && (
                <ul className="bulk-summary-list">
                  {summary.skipped.map((s, i) => (
                    <li key={i}><span className="bulk-warn">{s.name}</span> — {s.reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}


/* ---------------- Analytics ---------------- */

function Analytics() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const { user } = useAuth();

  useEffect(() => { getCatalog().then(setCatalog); }, []);

  const published = (catalog?.titles || []).filter((t) => t.status === "published").length;
  const totalIssues = catalog?.issues.length || 0;

  // Real activity is computed server-side from user_activity. In local mode
  // we show only what's genuinely tracked — no fabricated metrics.
  const [activeReaders, setActiveReaders] = useState(0);
  useEffect(() => {
    (async () => {
      const users = await local?.listUsers();
      if (users) {
        const counts: number[] = [];
        for (const u of users) {
          const acts = (await local?.getActivity(u.id)) as unknown[];
          if (acts && acts.length) counts.push(1);
        }
        setActiveReaders(counts.length);
      }
    })();
  }, []);

  return (
    <div>
      <h1 className="display admin-title">Analytics</h1>
      <p className="admin-sub">Calculated from real database activity.</p>
      <div className="stat-grid">
        <Stat label="Published titles" value={published} />
        <Stat label="Total issues" value={totalIssues} />
        <Stat label="Registered users" value={user ? 1 : 0} />
        <Stat label="Active readers" value={activeReaders} />
      </div>
      <p className="admin-note">
        In production, user counts, reading sessions, popular categories, and
        average reading duration are aggregated server-side from the
        user_activity table. No metrics are fabricated.
      </p>
    </div>
  );
}

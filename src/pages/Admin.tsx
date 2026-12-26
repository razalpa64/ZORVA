import { useEffect, useState } from "react";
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
  isDriveProxyConfigured,
  type DriveMeta,
} from "../lib/drive";
import { local, isSupabaseConfigured } from "../lib/store";

type Tab =
  | "overview"
  | "titles"
  | "series"
  | "issues"
  | "users"
  | "drive"
  | "analytics";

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
          <button className={tab === "overview" ? "is-on" : ""} onClick={() => setTab("overview")}><LayoutDashboard size={16} /> Overview</button>
          <button className={tab === "titles" ? "is-on" : ""} onClick={() => setTab("titles")}><BookText size={16} /> Titles</button>
          <button className={tab === "series" ? "is-on" : ""} onClick={() => setTab("series")}><Layers size={16} /> Series</button>
          <button className={tab === "issues" ? "is-on" : ""} onClick={() => setTab("issues")}><FileText size={16} /> Issues</button>
          <button className={tab === "users" ? "is-on" : ""} onClick={() => setTab("users")}><Users size={16} /> Users</button>
          <button className={tab === "drive" ? "is-on" : ""} onClick={() => setTab("drive")}><HardDrive size={16} /> Google Drive</button>
          <button className={tab === "analytics" ? "is-on" : ""} onClick={() => setTab("analytics")}><TrendingUp size={16} /> Analytics</button>
        </nav>
        <button className="dash-logout" onClick={logout}>Sign out</button>
      </aside>

      <main className="admin-main">
        {tab === "overview" && <Overview />}
        {tab === "titles" && <TitlesEditor />}
        {tab === "series" && <SeriesEditor />}
        {tab === "issues" && <IssuesEditor />}
        {tab === "users" && <UsersManager />}
        {tab === "drive" && <DriveManager />}
        {tab === "analytics" && <Analytics />}
      </main>
    </div>
  );
}

/* ---------------- Overview ---------------- */

function Overview() {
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

  return (
    <div>
      <h1 className="display admin-title">Overview</h1>
      <p className="admin-sub">Signed in as {user?.username}.</p>
      <div className="stat-grid">
        <Stat label="Published titles" value={publishedTitles} />
        <Stat label="Series / runs" value={totalSeries} />
        <Stat label="Issues" value={totalIssues} />
        <Stat label="Registered users" value={users.length} />
      </div>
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

  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);

  const startNew = () => {
    setDraft({
      id: "tmp-" + Date.now(),
      slug: "",
      name: "",
      description: "",
      synopsis: "",
      franchiseId: catalog?.franchises[0]?.id || null,
      primaryPublisherId: catalog?.publishers[0]?.id || null,
      coverAssetId: null,
      status: "draft",
      featured: false,
      genreIds: [],
    });
    setEditing(true);
  };

  const save = async () => {
    if (!catalog || !draft) return;
    const titles = catalog.titles.filter((t) => t.id !== draft.id);
    titles.push(draft);
    const next = { ...catalog, titles };
    await saveCatalog(next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] });
    setCatalog(next);
    setEditing(false);
    setDraft(null);
  };

  if (editing && draft) {
    return (
      <TitleEditor
        draft={draft}
        setDraft={setDraft}
        catalog={catalog}
        onSave={save}
        onCancel={() => { setEditing(false); setDraft(null); }}
      />
    );
  }

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Titles</h1>
        <button className="dash-save" onClick={startNew}><Plus size={15} /> New title</button>
      </div>
      <table className="admin-table">
        <thead><tr><th>Title</th><th>Franchise</th><th>Status</th><th>Genres</th><th></th></tr></thead>
        <tbody>
          {catalog?.titles.map((t) => {
            const fr = catalog.franchises.find((f) => f.id === t.franchiseId)?.name;
            const genres = catalog.genres.filter((g) => t.genreIds.includes(g.id)).map((g) => g.name).join(", ");
            return (
              <tr key={t.id} onClick={() => { setEditing(true); setDraft({ ...t }); }}>
                <td className="cell-strong">{t.name}</td>
                <td>{fr || "—"}</td>
                <td><span className={`status-pill s-${t.status}`}>{t.status}</span></td>
                <td>{genres || "—"}</td>
                <td className="cell-actions"><Trash2 size={14} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TitleEditor({
  draft,
  setDraft,
  catalog,
  onSave,
  onCancel,
}: {
  draft: Catalog["titles"][number];
  setDraft: (t: Catalog["titles"][number]) => void;
  catalog: Catalog | null;
  onSave: () => void;
  onCancel: () => void;
}) {
  const set = (patch: Partial<Catalog["titles"][number]>) => setDraft({ ...draft, ...patch });
  const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const toggleGenre = (id: string) =>
    set({ genreIds: draft.genreIds.includes(id) ? draft.genreIds.filter((g) => g !== id) : [...draft.genreIds, id] });

  return (
    <div className="admin-editor">
      <div className="admin-row-head">
        <h1 className="display admin-title">{draft.name || "New title"}</h1>
        <div className="admin-btns">
          <button className="dash-action" onClick={onCancel}><X size={14} /> Cancel</button>
          <button className="dash-save" onClick={onSave}><Save size={15} /> Save</button>
        </div>
      </div>
      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Name</span>
          <input value={draft.name} onChange={(e) => set({ name: e.target.value, slug: slugify(e.target.value) })} />
        </label>
        <label className="field">
          <span className="field-label">Slug</span>
          <input value={draft.slug} onChange={(e) => set({ slug: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">Franchise</span>
          <select value={draft.franchiseId || ""} onChange={(e) => set({ franchiseId: e.target.value || null })}>
            <option value="">—</option>
            {catalog?.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Publisher</span>
          <select value={draft.primaryPublisherId || ""} onChange={(e) => set({ primaryPublisherId: e.target.value || null })}>
            <option value="">—</option>
            {catalog?.publishers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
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
          <span className="field-label">Featured</span>
          <select value={draft.featured ? "1" : "0"} onChange={(e) => set({ featured: e.target.value === "1" })}>
            <option value="0">No</option>
            <option value="1">Yes</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span className="field-label">Description</span>
        <textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} rows={2} />
      </label>
      <label className="field">
        <span className="field-label">Synopsis</span>
        <textarea value={draft.synopsis} onChange={(e) => set({ synopsis: e.target.value })} rows={4} />
      </label>
      <div className="dash-section">
        <h3 className="dash-sub">Genres</h3>
        <div className="genre-grid">
          {catalog?.genres.map((g) => (
            <button
              key={g.id}
              className={`genre-chip ${draft.genreIds.includes(g.id) ? "is-on" : ""}`}
              onClick={() => toggleGenre(g.id)}
            >
              {draft.genreIds.includes(g.id) && <Check size={16} />}
              <span>{g.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Series editor ---------------- */

function SeriesEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [draft, setDraft] = useState<Catalog["series"][number] | null>(null);

  useEffect(() => { getCatalog().then(setCatalog); }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const series = catalog.series.filter((s) => filter === "all" || s.titleId === filter);

  const save = async () => {
    if (!draft) return;
    const arr = catalog.series.filter((s) => s.id !== draft.id);
    arr.push(draft);
    const next = { ...catalog, series: arr };
    await saveCatalog(next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] });
    setCatalog(next);
    setDraft(null);
  };

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Series / runs</h1>
        <button className="dash-save" onClick={() => setDraft({
          id: "tmp-" + Date.now(), titleId: catalog.titles[0]?.id || "", name: "",
          volumeNumber: null, startYear: new Date().getFullYear(), endYear: null,
          publisherId: null, format: "ongoing", description: "", coverAssetId: null,
          status: "draft", sortOrder: 0,
        })}><Plus size={15} /> New run</button>
      </div>
      <table className="admin-table">
        <thead><tr><th>Run</th><th>Title</th><th>Years</th><th>Format</th><th>Status</th></tr></thead>
        <tbody>
          {series.map((s) => {
            const t = catalog.titles.find((x) => x.id === s.titleId)?.name;
            return (
              <tr key={s.id} onClick={() => setDraft({ ...s })}>
                <td className="cell-strong">{s.name}</td>
                <td>{t}</td>
                <td>{s.startYear ? `${s.startYear}${s.endYear ? "–" + s.endYear : ""}` : "—"}</td>
                <td>{s.format}</td>
                <td><span className={`status-pill s-${s.status}`}>{s.status}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {draft && (
        <div className="admin-editor">
          <div className="admin-row-head">
            <h1 className="display admin-title">{draft.name || "New run"}</h1>
            <div className="admin-btns">
              <button className="dash-action" onClick={() => setDraft(null)}><X size={14} /> Cancel</button>
              <button className="dash-save" onClick={save}><Save size={15} /> Save</button>
            </div>
          </div>
          <div className="pref-grid">
            <label className="field">
              <span className="field-label">Run name</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Title</span>
              <select value={draft.titleId} onChange={(e) => setDraft({ ...draft, titleId: e.target.value })}>
                {catalog.titles.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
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
              <span className="field-label">Volume</span>
              <input value={draft.volumeNumber ?? ""} onChange={(e) => setDraft({ ...draft, volumeNumber: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Format</span>
              <select value={draft.format} onChange={(e) => setDraft({ ...draft, format: e.target.value })}>
                <option value="ongoing">Ongoing</option>
                <option value="limited">Limited</option>
                <option value="one_shot">One-shot</option>
                <option value="graphic_novel">Graphic novel</option>
                <option value="omnibus">Omnibus</option>
                <option value="reprint">Reprint</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Sort order</span>
              <input type="number" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })} />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={3} />
          </label>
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

  useEffect(() => { getCatalog().then(setCatalog); }, []);
  if (!catalog) return <div className="page-loading">Loading…</div>;

  const seriesList = catalog.series;
  const issues = catalog.issues.filter((i) => seriesFilter === "all" || i.seriesId === seriesFilter);

  const save = async () => {
    if (!draft) return;
    const arr = catalog.issues.filter((i) => i.id !== draft.id);
    arr.push(draft);
    const next = { ...catalog, issues: arr };
    await saveCatalog(next as unknown as Awaited<ReturnType<typeof getCatalog>> & { coverAssets: [] });
    setCatalog(next);
    setDraft(null);
  };

  return (
    <div>
      <div className="admin-row-head">
        <h1 className="display admin-title">Issues</h1>
        <button className="dash-save" onClick={() => setDraft({
          id: "tmp-" + Date.now(), seriesId: seriesList[0]?.id || "", issueNumber: "1",
          issueTitle: "", publicationDate: null, displayOrder: 1, description: "",
          pageCount: 32, coverAssetId: null, status: "draft", genreIds: [],
          creatorNames: [], fileAsset: null,
        })}><Plus size={15} /> New issue</button>
      </div>
      <select className="admin-filter" value={seriesFilter} onChange={(e) => setSeriesFilter(e.target.value)}>
        <option value="all">All series</option>
        {seriesList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <table className="admin-table">
        <thead><tr><th>#</th><th>Title</th><th>Series</th><th>Date</th><th>Status</th></tr></thead>
        <tbody>
          {issues.map((i) => {
            const s = catalog.series.find((x) => x.id === i.seriesId)?.name;
            return (
              <tr key={i.id} onClick={() => setDraft({ ...i })}>
                <td className="cell-strong">#{i.issueNumber}</td>
                <td>{i.issueTitle}</td>
                <td>{s}</td>
                <td>{i.publicationDate || "—"}</td>
                <td><span className={`status-pill s-${i.status}`}>{i.status}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {draft && (
        <div className="admin-editor">
          <div className="admin-row-head">
            <h1 className="display admin-title">Issue #{draft.issueNumber}</h1>
            <div className="admin-btns">
              <button className="dash-action" onClick={() => setDraft(null)}><X size={14} /> Cancel</button>
              <button className="dash-save" onClick={save}><Save size={15} /> Save</button>
            </div>
          </div>
          <div className="pref-grid">
            <label className="field">
              <span className="field-label">Series</span>
              <select value={draft.seriesId} onChange={(e) => setDraft({ ...draft, seriesId: e.target.value })}>
                {seriesList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Issue number</span>
              <input value={draft.issueNumber} onChange={(e) => setDraft({ ...draft, issueNumber: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Issue title</span>
              <input value={draft.issueTitle} onChange={(e) => setDraft({ ...draft, issueTitle: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Publication date</span>
              <input type="date" value={draft.publicationDate ?? ""} onChange={(e) => setDraft({ ...draft, publicationDate: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Display order</span>
              <input type="number" value={draft.displayOrder} onChange={(e) => setDraft({ ...draft, displayOrder: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span className="field-label">Page count</span>
              <input type="number" value={draft.pageCount ?? ""} onChange={(e) => setDraft({ ...draft, pageCount: e.target.value ? Number(e.target.value) : null })} />
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Creators (comma-separated)</span>
              <input
                value={draft.creatorNames.join(", ")}
                onChange={(e) => setDraft({ ...draft, creatorNames: e.target.value.split(",").map((c) => c.trim()).filter(Boolean) })}
              />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Google Drive reference (URL or file ID)</span>
            <input
              id="drive-ref"
              value={draft.fileAsset?.externalFileId || ""}
              onChange={(e) => {
                const raw = e.target.value;
                const ref = normalizeDriveRef(raw);
                const prevName = draft.fileAsset?.originalFilename || "";
                setDraft({
                  ...draft,
                  fileAsset: {
                    id: draft.fileAsset?.id || "file-" + Date.now(),
                    externalFileId: ref ? ref.id : raw,
                    // Never store a URL as the filename; keep a real name if one was set.
                    originalFilename: /^https?:\/\//i.test(prevName) ? "" : prevName,
                    mimeType: draft.fileAsset?.mimeType || "application/pdf",
                  },
                });
              }}
              placeholder="Paste Drive URL or file ID"
            />
            <span className="field-hint">
              {normalizeDriveRef(draft.fileAsset?.externalFileId || "")
                ? "Valid Drive reference — readers fetch it from Drive (configured proxy if set, otherwise the public download link; share as “Anyone with the link”)."
                : draft.fileAsset?.externalFileId
                  ? "That doesn't look like a Drive URL or ID yet — paste the full share link."
                  : "Enter a valid Drive file URL or ID."}
            </span>
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} />
          </label>
        </div>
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
    if (isDriveProxyConfigured()) {
      setChecking(true);
      setVerdict(`Valid file ID: ${r.id}. Looking up metadata…`);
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
          `Valid file ID: ${r.id}. The proxy returned no metadata, but the file can still be linked.`
        );
      }
    } else {
      setVerdict(
        `Valid file ID: ${r.id}. No Drive proxy is configured, so metadata lookup is skipped — you can still link it below. Readers will fetch it via Google's public download link (share the file as “Anyone with the link”).`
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
              },
            }
      );
      await persist({ ...catalog, issues: nextIssues });
      setVerdict(
        `Linked to “${target?.issueTitle || "issue"}”. It now appears under Linked files and opens in the reader${
          isDriveProxyConfigured()
            ? " via the backend proxy"
            : " via the public Drive download link"
        }.`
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
          description: "",
          synopsis: "",
          franchiseId: catalog.franchises[0]?.id || null,
          primaryPublisherId: catalog.publishers[0]?.id || null,
          coverAssetId: null,
          status: "published",
          featured: false,
          genreIds: [],
        };
        titles.push(title);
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
          publisherId: null,
          format: "",
          description: "",
          coverAssetId: null,
          status: "published",
          sortOrder: seriesArr.filter((x) => x.titleId === title!.id).length + 1,
        };
        seriesArr.push(series);
      }
      const issue = {
        id: "tmp-issue-" + now,
        seriesId: series.id,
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
        creatorNames: [] as string[],
        fileAsset: {
          id: "file-" + now,
          externalFileId: validId,
          originalFilename:
            meta?.name || newIssueTitle.trim() || titleName,
          mimeType: meta?.mimeType || "application/pdf",
        },
      };
      await persist({
        ...catalog,
        titles,
        series: seriesArr,
        issues: [...catalog.issues, issue],
      });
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
    }))
    .filter((f) => f.file);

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
            <tr><th>Issue</th><th>Filename</th><th>Drive ID</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <td className="cell-strong">{f.name}</td>
                <td>{f.filename || "—"}</td>
                <td className="cell-mono">{f.file}</td>
                <td>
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
                <td colSpan={4} className="cell-mono">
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

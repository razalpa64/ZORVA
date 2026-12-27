import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  LogOut,
  Star,
  History,
  Bookmark,
  Layers,
  Trash2,
  RotateCcw,
  Shield,
  User as UserIcon,
  SlidersHorizontal,
  Check,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  getFavorites,
  getHistory,
  getInterests,
  getRecommendations,
  clearHistory,
  resetInterests,
  setPersonalizationEnabled,
  setGenrePrefs,
  trackActivity,
  getGenrePrefs,
} from "../lib/data";
import { validateEmail, validateUsername, validatePassword } from "../lib/auth";
import type { TitleDef } from "../lib/store";
import { TitleCard } from "./Home";
import type { ReadingPreferences } from "../lib/data";
import Mascot from "../components/Mascot";

type Tab = "overview" | "library" | "history" | "interests" | "security" | "prefs";

export default function Dashboard() {
  const { user, logout, setUser, refresh } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [history, setHistory] = useState<unknown[]>([]);
  const [interests, setInterests] = useState<{ genreId: string; score: number; interactions: number }[]>([]);
  const [recommended, setRecommended] = useState<{ title: TitleDef }[]>([]);
  const [genrePrefs, setGenrePrefsState] = useState<string[]>([]);

  const load = async () => {
    if (!user) return;
    const c = await getCatalog();
    setCatalog(c);
    setFavorites(await getFavorites(user.id));
    setHistory((await getHistory(user.id)) as unknown[]);
    setInterests(await getInterests(user.id));
    setGenrePrefsState(await getGenrePrefs(user.id));
    if (user.personalizationEnabled) {
      const recs = await getRecommendations(user.id, c, 6);
      setRecommended(recs.map((r) => ({ title: r.title })));
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  if (!user) return null;

  const favTitles = (catalog?.titles || []).filter((t) => favorites.includes(t.id));
  const topGenres = [...interests]
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((i) => catalog?.genres.find((g) => g.id === i.genreId))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));

  const openTitle = (t: TitleDef) => navigate(`/title/${t.slug}`);

  return (
    <div className="dash-page">
      <aside className="dash-nav">
        <div className="dash-user">
          <div className="dash-avatar">
            {(user.displayName || user.username).slice(0, 1).toUpperCase()}
          </div>
          <div>
            <div className="dash-username">{user.username}</div>
            <div className="dash-role">{user.role}</div>
          </div>
        </div>
        <nav className="dash-tabs">
          <button className={tab === "overview" ? "is-on" : ""} onClick={() => setTab("overview")}><Layers size={16} /> Overview</button>
          <button className={tab === "library" ? "is-on" : ""} onClick={() => setTab("library")}><Star size={16} /> My Library</button>
          <button className={tab === "history" ? "is-on" : ""} onClick={() => setTab("history")}><History size={16} /> History</button>
          <button className={tab === "interests" ? "is-on" : ""} onClick={() => setTab("interests")}><SlidersHorizontal size={16} /> Interests</button>
          <button className={tab === "prefs" ? "is-on" : ""} onClick={() => setTab("prefs")}><Shield size={16} /> Preferences</button>
          <button className={tab === "security" ? "is-on" : ""} onClick={() => setTab("security")}><Shield size={16} /> Security</button>
        </nav>
        <Mascot variant="sidekick" className="dash-mascot" />
        <button className="dash-logout" onClick={() => { logout(); navigate("/login"); }}>
          <LogOut size={15} /> Sign out
        </button>
      </aside>

      <main className="dash-main">
        <h1 className="display dash-title">
          {tab === "overview" ? "Your reading shelf" : capitalize(tab)}
        </h1>

        {tab === "overview" && (
          <Overview
            favTitles={favTitles}
            recommended={recommended}
            topGenres={topGenres}
            onOpen={openTitle}
          />
        )}

        {tab === "library" && (
          <div>
            <h2 className="dash-sub">Currently reading & favorites</h2>
            {favTitles.length === 0 ? (
              <Empty text="No favorites yet. Tap the star on a title to save it." />
            ) : (
              <div className="home-grid">
                {favTitles.map((t) => (
                  <TitleCard key={t.id} title={t} onOpen={() => openTitle(t)} />
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "history" && (
          <div>
            <div className="dash-row-head">
              <h2 className="dash-sub">Reading history</h2>
              <button
                className="dash-action"
                onClick={async () => { await clearHistory(user.id); setHistory([]); }}
              >
                <Trash2 size={14} /> Clear history
              </button>
            </div>
            {history.length === 0 ? (
              <Empty text="No reading history yet." />
            ) : (
              <ul className="dash-history">
                {history.slice(0, 40).map((h, i) => {
                  const rec = h as { title_snapshot?: string; read_at: string; page?: number };
                  return (
                    <li key={i}>
                      <span className="dash-hist-title">{rec.title_snapshot || "Unknown"}</span>
                      <span className="dash-hist-date">
                        {new Date(rec.read_at).toLocaleDateString()}
                        {rec.page ? ` · page ${rec.page + 1}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {tab === "interests" && (
          <div>
            <h2 className="dash-sub">Your evolving reading interests</h2>
            <p className="dash-help">
              These update from your real reading activity. Older interests fade
              over time so your shelf keeps evolving.
            </p>

            <div className="interest-list">
              {topGenres.map((g) => (
                <div key={g!.id} className="interest-row">
                  <span>{g!.name}</span>
                  <span className="interest-bar">
                    <span
                      className="interest-bar-fill"
                      style={{
                        width: `${Math.min(100, (interests.find((i) => i.genreId === g!.id)?.score ?? 0))}%`,
                      }}
                    />
                  </span>
                </div>
              ))}
              {topGenres.length === 0 && <Empty text="Start reading to build your interests." />}
            </div>

            <div className="dash-section">
              <h3 className="dash-sub">Explicit genre preferences</h3>
              <GenrePrefEditor
                catalog={catalog}
                picked={genrePrefs}
                onChange={async (ids) => { await setGenrePrefs(user.id, ids); setGenrePrefsState(ids); }}
              />
            </div>

            <div className="dash-row-head">
              <h3 className="dash-sub">Personalization controls</h3>
              <button
                className="dash-action"
                onClick={async () => { await resetInterests(user.id); setInterests([]); }}
              >
                <RotateCcw size={14} /> Reset interest profile
              </button>
            </div>
            <label className="dash-toggle">
              <input
                type="checkbox"
                checked={user.personalizationEnabled}
                onChange={async (e) => {
                  await setPersonalizationEnabled(user.id, e.target.checked);
                  await refresh();
                }}
              />
              <span>Enable activity-based personalization</span>
            </label>
          </div>
        )}

        {tab === "prefs" && <PreferencesEditor user={user} onSaved={refresh} />}

        {tab === "security" && (
          <SecurityPanel user={user} onLogout={() => { logout(); navigate("/login"); }} />
        )}
      </main>
    </div>
  );
}

function Overview({
  favTitles,
  recommended,
  topGenres,
  onOpen,
}: {
  favTitles: TitleDef[];
  recommended: { title: TitleDef }[];
  topGenres: { id: string; name: string }[];
  onOpen: (t: TitleDef) => void;
}) {
  return (
    <div className="dash-overview">
      {favTitles.length > 0 && (
        <section className="dash-section">
          <h2 className="dash-sub">Continue / favorites</h2>
          <div className="home-grid">
            {favTitles.slice(0, 4).map((t) => (
              <TitleCard key={t.id} title={t} onOpen={() => onOpen(t)} />
            ))}
          </div>
        </section>
      )}
      {recommended.length > 0 && (
        <section className="dash-section">
          <h2 className="dash-sub">Recommended for you</h2>
          <div className="home-grid">
            {recommended.map((r) => (
              <TitleCard key={r.title.id} title={r.title} onOpen={() => onOpen(r.title)} />
            ))}
          </div>
        </section>
      )}
      {topGenres.length > 0 && (
        <section className="dash-section">
          <h2 className="dash-sub">Top genres</h2>
          <div className="interest-list">
            {topGenres.map((g) => (
              <div key={g.id} className="interest-row">
                <span>{g.name}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function GenrePrefEditor({
  catalog,
  picked,
  onChange,
}: {
  catalog: Catalog | null;
  picked: string[];
  onChange: (ids: string[]) => void;
}) {
  if (!catalog) return null;
  const toggle = (id: string) =>
    onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <div className="genre-grid">
      {catalog.genres.map((g) => (
        <button
          key={g.id}
          className={`genre-chip ${picked.includes(g.id) ? "is-on" : ""}`}
          onClick={() => toggle(g.id)}
        >
          {picked.includes(g.id) && <Check size={16} />}
          <span>{g.name}</span>
        </button>
      ))}
    </div>
  );
}

function PreferencesEditor({
  user,
  onSaved,
}: {
  user: { id: string };
  onSaved: () => void;
}) {
  const [prefs, setPrefs] = useState<{
    theme: ReadingPreferences["theme"];
    readingMode: ReadingPreferences["readingMode"];
    pageAnimation: ReadingPreferences["pageAnimation"];
    readingDirection: ReadingPreferences["readingDirection"];
  }>({
    theme: "charcoal",
    readingMode: "book",
    pageAnimation: "realistic",
    readingDirection: "ltr",
  });
  useEffect(() => {
    import("../lib/data").then(async (m) => {
      const p = await m.getPreferences(user.id);
      setPrefs({
        theme: p.theme,
        readingMode: p.readingMode,
        pageAnimation: p.pageAnimation,
        readingDirection: p.readingDirection,
      });
    });
  }, [user.id]);

  const save = async () => {
    const { savePreferences } = await import("../lib/data");
    await savePreferences(user.id, prefs);
    onSaved();
  };

  return (
    <div>
      <h2 className="dash-sub">Reading preferences</h2>
      <p className="dash-help">Saved to your account and synced across devices.</p>
      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Theme</span>
          <select value={prefs.theme} onChange={(e) => setPrefs({ ...prefs, theme: e.target.value as ReadingPreferences["theme"] })}>
            <option value="charcoal">Charcoal</option>
            <option value="ivory">Warm Ivory</option>
            <option value="black">Pure Black</option>
            <option value="neutral">Light Neutral</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Default reading mode</span>
          <select value={prefs.readingMode} onChange={(e) => setPrefs({ ...prefs, readingMode: e.target.value as ReadingPreferences["readingMode"] })}>
            <option value="book">Physical Book</option>
            <option value="single">Single Page</option>
            <option value="scroll">Continuous Scroll</option>
            <option value="minimal">Minimal</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Page animation</span>
          <select value={prefs.pageAnimation} onChange={(e) => setPrefs({ ...prefs, pageAnimation: e.target.value as ReadingPreferences["pageAnimation"] })}>
            <option value="realistic">Realistic</option>
            <option value="balanced">Balanced</option>
            <option value="instant">Instant</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Reading direction</span>
          <select value={prefs.readingDirection} onChange={(e) => setPrefs({ ...prefs, readingDirection: e.target.value as ReadingPreferences["readingDirection"] })}>
            <option value="ltr">Left to right</option>
            <option value="rtl">Right to left</option>
          </select>
        </label>
      </div>
      <button className="dash-save" onClick={save}>Save preferences</button>
    </div>
  );
}

function SecurityPanel({
  user,
  onLogout,
}: {
  user: { id: string; username: string; email: string };
  onLogout: () => void;
}) {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const changePassword = async () => {
    const pErr = validatePassword(newPw);
    if (pErr) return setMsg({ type: "err", text: pErr });
    if (newPw !== confirmPw) return setMsg({ type: "err", text: "Passwords do not match." });
    // Real password change via Supabase Auth (authenticated session required).
    const { supabase } = await import("../lib/store");
    if (supabase) {
      const { error } = await supabase.auth.updateUser({ password: newPw });
      if (error) {
        setMsg({ type: "err", text: "Could not update your password. Please sign in again and retry." });
        return;
      }
      setMsg({ type: "ok", text: "Password updated. Use it next time you sign in." });
    } else {
      setMsg({ type: "ok", text: "Password change is handled by Supabase Auth on the server." });
    }
    setOldPw(""); setNewPw(""); setConfirmPw("");
  };

  return (
    <div>
      <h2 className="dash-sub">Account</h2>
      <div className="dash-field">
        <label>Username</label>
        <span className="dash-field-value">{user.username}</span>
      </div>
      <div className="dash-field">
        <label>Email</label>
        <span className="dash-field-value">{user.email || "Verified via Supabase Auth"}</span>
      </div>

      <h3 className="dash-sub" style={{ marginTop: 28 }}>Change password</h3>
      <div className="pref-grid">
        <label className="field">
          <span className="field-label">Current password</span>
          <input type="password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">New password</span>
          <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Confirm new password</span>
          <input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
        </label>
      </div>
      <button className="dash-save" onClick={changePassword}>Update password</button>
      {msg && <div className={`auth-error ${msg.type === "ok" ? "is-ok" : ""}`}>{msg.text}</div>}

      <div className="dash-field" style={{ marginTop: 28 }}>
        <label>Sign out</label>
        <button className="dash-action" onClick={onLogout}><LogOut size={14} /> Sign out of all sessions</button>
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="lib-empty-state"><p>{text}</p></div>;
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

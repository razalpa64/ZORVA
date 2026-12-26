import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { getCatalog, setGenrePrefs, trackActivity } from "../lib/data";
import { setSession } from "../lib/auth";
import { local } from "../lib/store";
import type { Catalog } from "../lib/data";

/**
 * Onboarding: a new reader picks their favorite genres. This seeds the
 * interest profile before enough reading data exists, so the homepage has
 * an initial understanding rather than being empty.
 */
export default function Onboarding() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Load genres once.
  if (!catalog && user) {
    getCatalog().then(setCatalog);
  }

  const toggle = (id: string) => {
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length >= 6 ? p : [...p, id]
    );
  };

  const finish = async () => {
    if (!user) return;
    setBusy(true);
    await setGenrePrefs(user.id, picked);
    for (const g of picked) {
      trackActivity(user.id, { eventType: "explored", genreId: g, value: 2 });
    }
    if (local) {
      const u = await local.updateProfile(user.id, { onboardingCompleted: true });
      if (u) {
        const fresh = { ...user, onboardingCompleted: true };
        setUser(fresh);
        await setSession(fresh);
      } else {
        setUser({ ...user, onboardingCompleted: true });
      }
    } else {
      setUser({ ...user, onboardingCompleted: true });
    }
    setBusy(false);
    navigate("/");
  };

  if (!catalog) return <div className="onboard-loading">Loading genres…</div>;

  return (
    <div className="onboard-shell">
      <div className="onboard-inner">
        <div className="onboard-head">
          <h1 className="display">What do you like to read?</h1>
          <p className="onboard-sub">
            Pick a few genres to personalize your shelf. You can change these anytime.
          </p>
        </div>

        <div className="genre-grid">
          {catalog.genres.map((g) => {
            const on = picked.includes(g.id);
            return (
              <button
                key={g.id}
                className={`genre-chip ${on ? "is-on" : ""}`}
                onClick={() => toggle(g.id)}
              >
                {on && <Check size={16} />}
                <span>{g.name}</span>
              </button>
            );
          })}
        </div>

        <div className="onboard-foot">
          <span className="onboard-count">{picked.length} selected</span>
          <button className="onboard-next" onClick={finish} disabled={busy || picked.length === 0}>
            {busy ? "Setting up…" : "Continue"}
            {!busy && <ArrowRight size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}

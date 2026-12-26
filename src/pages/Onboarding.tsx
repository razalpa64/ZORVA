import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { getCatalog, setGenrePrefs, trackActivity } from "../lib/data";
import { completeOnboarding } from "../lib/auth";
import type { Catalog } from "../lib/data";

/**
 * Onboarding: a new reader picks favorite genres. This seeds the interest
 * profile before enough reading data exists, so the homepage has an
 * initial understanding rather than being empty.
 */
export default function Onboarding() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) getCatalog().then(setCatalog);
  }, [user]);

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
    await completeOnboarding(user.id);
    setUser({ ...user, onboardingCompleted: true });
    setBusy(false);
    navigate("/");
  };

  if (!catalog) return <div className="onboard-loading">Loading genres…</div>;

  return (
    <div className="onboard-shell">
      <div className="onboard-inner">
        <div className="onboard-head">
          <span className="sticker st-lemon" style={{ transform: "rotate(-3deg)", marginBottom: 20 }}>
            Step one — your tastes
          </span>
          <h1>
            Pick your
            <br />
            <span className="serif-it">poison.</span>
          </h1>
          <p className="onboard-sub">
            Choose a few genres and ZORVA will start shaping your shelf around
            what you actually like. You can change everything later.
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
                aria-pressed={on}
              >
                {on && <Check size={16} strokeWidth={3} />}
                <span>{g.name}</span>
              </button>
            );
          })}
        </div>

        <div className="onboard-foot">
          <span className="onboard-count">
            {picked.length} selected — up to 6
          </span>
          <button
            className="onboard-next"
            onClick={finish}
            disabled={busy || (picked.length === 0 && catalog.genres.length > 0)}
          >
            {busy
              ? "Setting up…"
              : catalog.genres.length === 0
                ? "Skip for now"
                : "Build my shelf"}
            {!busy && <ArrowRight size={17} />}
          </button>
        </div>
      </div>
    </div>
  );
}

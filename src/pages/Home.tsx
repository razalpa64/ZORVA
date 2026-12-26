import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Play,
  Star,
  TrendingUp,
  Sparkles,
  Compass,
  BookOpen,
  ChevronRight,
  Clock,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  getRecommendations,
  getRelatedTitles,
  getTopGenres,
  getExploreGenres,
  getFavorites,
  getHistory,
  getIssuesForSeries,
  trackActivity,
} from "../lib/data";
import type { GenreDef, TitleDef } from "../lib/store";

interface SectionProps {
  title: string;
  icon?: React.ReactNode;
  onMore?: () => void;
  children: React.ReactNode;
}

function Section({ title, icon, onMore, children }: SectionProps) {
  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2 className="home-section-title">
          {icon && <span className="home-section-icon">{icon}</span>}
          {title}
        </h2>
        {onMore && (
          <button className="home-more" onClick={onMore}>
            View all <ChevronRight size={14} />
          </button>
        )}
      </div>
      <div className="home-row">{children}</div>
    </section>
  );
}

export default function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [recommended, setRecommended] = useState<
    { title: TitleDef; score: number; reason: string }[]
  >([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [history, setHistory] = useState<
    Array<{ titleId?: string; title_snapshot?: string; page?: number; read_at: number }>
  >([]);

  useEffect(() => {
    (async () => {
      const c = await getCatalog();
      setCatalog(c);
      if (user) {
        setFavorites(await getFavorites(user.id));
        setHistory((await getHistory(user.id)) as typeof history);
        if (user.personalizationEnabled) {
          const recs = await getRecommendations(user.id, c, 8);
          setRecommended(recs);
        }
      }
    })();
  }, [user]);

  const publishedTitles = useMemo(
    () => (catalog?.titles || []).filter((t) => t.status === "published"),
    [catalog]
  );

  const recentAdded = useMemo(
    () => [...publishedTitles].sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, 6),
    [publishedTitles]
  );

  const related = useMemo(() => {
    if (!user || !catalog) return [];
    const readIds = new Set<string>();
    history.forEach((h) => h.titleId && readIds.add(h.titleId));
    favorites.forEach((id) => readIds.add(id));
    return getRelatedTitles(catalog, [...readIds], 6);
  }, [catalog, history, favorites, user]);

  const [topGenres, setTopGenres] = useState<GenreDef[]>([]);
  const [exploreGenres, setExploreGenres] = useState<GenreDef[]>([]);
  useEffect(() => {
    if (!user || !catalog) return;
    if (!user.personalizationEnabled) { setTopGenres([]); setExploreGenres([]); return; }
    Promise.all([
      getTopGenres(user.id, catalog, 4),
      getExploreGenres(user.id, catalog, 3),
    ]).then(([t, e]) => { setTopGenres(t); setExploreGenres(e); });
  }, [user, catalog]);

  const continueList = useMemo(() => {
    if (!user || !catalog) return [];
    return history
      .filter((h) => h.titleId)
      .slice(0, 6)
      .map((h) => {
        const title = catalog.titles.find((t) => t.id === h.titleId);
        return { title, page: h.page ?? 0, at: h.read_at };
      })
      .filter((x) => x.title);
  }, [history, catalog, user]);

  const openTitle = (title: TitleDef) => {
    if (!user) {
      navigate("/login");
      return;
    }
    trackActivity(user.id, { eventType: "opened", titleId: title.id });
    navigate(`/title/${title.slug}`);
  };
  const openTitleId = (titleId: string) => {
    const t = catalog?.titles.find((x) => x.id === titleId);
    if (t) openTitle(t);
  };

  if (!catalog) return <div className="page-loading">Loading your shelf…</div>;

  const favTitles = catalog.titles.filter((t) => favorites.includes(t.id));

  return (
    <div className="home-page">
      {/* Hero / featured */}
      <div className="home-hero">
        <div className="home-hero-text">
          <span className="home-eyebrow">
            <Sparkles size={14} /> {user ? "Welcome back" : "Folio"}
          </span>
          <h1 className="display home-hero-title">
            {user?.displayName || user?.username || "Your comic library"}
          </h1>
          <p className="home-hero-sub">
            {user
              ? "Your shelf adapts to what you read."
              : "A reading experience that feels like a real book."}
          </p>
          {user && continueList.length > 0 && (
            <button
              className="home-hero-cta"
              onClick={() => continueList[0] && openTitleId(continueList[0].title!.id)}
            >
              <Play size={16} /> Continue reading
            </button>
          )}
        </div>
        <div className="home-hero-art">
          {recommended[0]?.title && (
            <button
              className="home-hero-card"
              onClick={() => openTitle(recommended[0].title)}
            >
              <CoverImage titleId={recommended[0].title.coverAssetId} name={recommended[0].title.name} />
              <span className="home-hero-card-name display">
                {recommended[0].title.name}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Continue Reading */}
      {user && continueList.length > 0 && (
        <Section title="Continue Reading" icon={<Clock size={16} />}>
          {continueList.map(({ title, page }) => (
            <TitleCard
              key={title!.id}
              title={title!}
              progress={Math.min(1, page / 32)}
              onOpen={() => openTitle(title!)}
            />
          ))}
        </Section>
      )}

      {/* Recommended For You */}
      {user && user.personalizationEnabled && recommended.length > 0 && (
        <Section title="Recommended For You" icon={<Sparkles size={16} />}>
          {recommended.map(({ title, reason }) => (
            <TitleCard key={title.id} title={title} reason={reason} onOpen={() => openTitle(title)} />
          ))}
        </Section>
      )}

      {/* Because You Read */}
      {user && related.length > 0 && (
        <Section title="Because You Read…" icon={<BookOpen size={16} />}>
          {related.map((title) => (
            <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
          ))}
        </Section>
      )}

      {/* Your Favorite Genres */}
      {user && topGenres.length > 0 && (
        <Section title="Your Favorite Genres" icon={<Star size={16} />}>
          {topGenres.map((g) => {
            const titles = publishedTitles.filter((t) => t.genreIds.includes(g.id));
            return (
              <GenreCard
                key={g.id}
                name={g.name}
                count={titles.length}
                onOpen={() => navigate(`/genre/${g.id}`)}
              />
            );
          })}
        </Section>
      )}

      {/* Recently Added */}
      <Section title="Recently Added">
        {recentAdded.map((title) => (
          <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
        ))}
      </Section>

      {/* Trending — real activity, not fabricated */}
      {user && (
        <Section title="Trending" icon={<TrendingUp size={16} />}>
          {[...publishedTitles]
            .sort((a, b) => {
              const aHits = history.filter((h) => h.titleId === a.id).length;
              const bHits = history.filter((h) => h.titleId === b.id).length;
              return bHits - aHits || Number(b.featured) - Number(a.featured);
            })
            .slice(0, 6)
            .map((title) => (
              <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
            ))}
        </Section>
      )}

      {/* Explore Something New */}
      {user && user.personalizationEnabled && exploreGenres.length > 0 && (
        <Section title="Explore Something New" icon={<Compass size={16} />}>
          {exploreGenres.map((g) => (
            <GenreCard
              key={g.id}
              name={g.name}
              count={publishedTitles.filter((t) => t.genreIds.includes(g.id)).length}
              onOpen={() => navigate(`/genre/${g.id}`)}
            />
          ))}
        </Section>
      )}

      {/* Your Collection / Favorites */}
      {user && favTitles.length > 0 && (
        <Section title="Your Collection" icon={<Star size={16} />}>
          {favTitles.map((title) => (
            <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
          ))}
        </Section>
      )}

      {/* Browse all */}
      <Section title="Browse all" icon={<BookOpen size={16} />} onMore={() => navigate("/library")}>
        {publishedTitles.map((title) => (
          <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
        ))}
      </Section>

      <footer className="home-foot">
        <Link to="/library" className="home-foot-link">Full library</Link>
        <span className="home-foot-sep">·</span>
        <Link to={user ? "/dashboard" : "/login"} className="home-foot-link">
          {user ? "Account" : "Sign in"}
        </Link>
      </footer>
    </div>
  );
}

/* ---------------- Cover image (placeholder gradient; real covers from storage) ---------------- */

export function CoverImage({ titleId, name, large, small }: { titleId: string | null; name: string; large?: boolean; small?: boolean }) {
  // Real covers resolve from cover_assets storage. Until uploaded, we render
  // a deterministic warm gradient so the UI never shows a broken image.
  const hue = (titleId || name).split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const c1 = `hsl(${(hue * 7) % 60 + 20}, 35%, 30%)`;
  const c2 = `hsl(${(hue * 13) % 60 + 10}, 40%, 18%)`;
  return (
    <div className={`cover-art ${large ? "large" : ""} ${small ? "small" : ""}`} style={{ background: `linear-gradient(145deg, ${c1}, ${c2})` }}>
      <span className="cover-art-label">{name}</span>
    </div>
  );
}

export function TitleCard({
  title,
  progress,
  reason,
  onOpen,
}: {
  title: TitleDef;
  progress?: number;
  reason?: string;
  onOpen: () => void;
}) {
  return (
    <button className="title-card" onClick={onOpen}>
      <div className="title-card-cover">
        <CoverImage titleId={title.coverAssetId} name={title.name} />
        {progress !== undefined && (
          <span className="title-card-progress">
            <span className="title-card-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
        )}
      </div>
      <div className="title-card-meta">
        <span className="title-card-name">{title.name}</span>
        {reason && <span className="title-card-reason">{reason}</span>}
        <span className="title-card-read">
          <Play size={12} /> Read
        </span>
      </div>
    </button>
  );
}

export function GenreCard({
  name,
  count,
  onOpen,
}: {
  name: string;
  count: number;
  onOpen: () => void;
}) {
  return (
    <button className="genre-card" onClick={onOpen}>
      <span className="genre-card-name">{name}</span>
      <span className="genre-card-count">{count} title{count === 1 ? "" : "s"}</span>
    </button>
  );
}

export { getIssuesForSeries };

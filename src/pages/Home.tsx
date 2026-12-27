import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Asterisk,
  BookOpen,
  Play,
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
import Marquee from "../components/Marquee";
import Reveal from "../components/Reveal";
import OpenLocalButton from "../components/OpenLocalButton";
import Mascot from "../components/Mascot";

interface SectionProps {
  index: number;
  title: React.ReactNode;
  serif?: string;
  onMore?: () => void;
  children: React.ReactNode;
}

function Section({ index, title, serif, onMore, children }: SectionProps) {
  return (
    <Reveal>
      <section className="home-section">
        <div className="home-section-head">
          <h2 className="home-section-title">
            <span className="sec-index">({String(index).padStart(2, "0")})</span>
            {title}
            {serif && <span className="sec-serif">{serif}</span>}
          </h2>
          {onMore && (
            <button className="home-more" onClick={onMore}>
              There’s more <ArrowRight size={14} />
            </button>
          )}
        </div>
        {children}
      </section>
    </Reveal>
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

  const featured = useMemo(
    () =>
      publishedTitles.find((t) => t.featured) ||
      recommended[0]?.title ||
      publishedTitles[0],
    [publishedTitles, recommended]
  );

  const recentAdded = useMemo(
    () => [...publishedTitles].sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, 8),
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
    if (!user.personalizationEnabled) {
      setTopGenres([]);
      setExploreGenres([]);
      return;
    }
    Promise.all([
      getTopGenres(user.id, catalog, 4),
      getExploreGenres(user.id, catalog, 3),
    ]).then(([t, e]) => {
      setTopGenres(t);
      setExploreGenres(e);
    });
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

  if (!catalog) return <div className="page-loading">Opening your shelf</div>;

  const favTitles = catalog.titles.filter((t) => favorites.includes(t.id));
  const issueCount = catalog.issues.filter((i) => i.status === "published").length;
  const heroSecond =
    publishedTitles.find((t) => t.id !== featured?.id) || featured;

  // Section numbering counts only sections that actually render.
  let sec = 0;
  const nextSec = () => ++sec;

  return (
    <div>
      <div className="home-page">
        {/* ── Hero ─────────────────────────────────────────────── */}
        <div className="home-hero">
          <div>
            <Reveal>
              <div className="home-eyebrow-row">
                <span className="sticker st-lemon" style={{ transform: "rotate(-3deg)" }}>
                  <Asterisk size={13} strokeWidth={3} /> Comic reader
                </span>
                <span className="sticker st-cream" style={{ transform: "rotate(2deg)" }}>
                  No funny business
                </span>
              </div>
            </Reveal>
            <Reveal delay={90}>
              <h1 className="home-hero-title">
                Read it
                <br />
                like a <span className="serif-it">book.</span>
              </h1>
            </Reveal>
            <Reveal delay={170}>
              <p className="home-hero-sub">
                {user
                  ? `Welcome back, ${user.displayName || user.username}. Your shelf keeps
                     adapting to what you actually read — real page turns, synced progress.`
                  : `ZORVA is a reading room for comics: a real physical-book page-turn
                     engine, your own PDF / CBZ / CBR files, and a library that grows
                     one real story at a time.`}
              </p>
            </Reveal>
            <Reveal delay={240}>
              <div className="home-hero-actions">
                {user && continueList[0] ? (
                  <button
                    className="btn-pill"
                    onClick={() => openTitleId(continueList[0].title!.id)}
                  >
                    <Play size={16} /> Continue reading
                  </button>
                ) : user ? (
                  <Link to="/library" className="btn-pill">
                    <BookOpen size={16} /> Browse the library
                  </Link>
                ) : (
                  <Link to="/register" className="btn-pill">
                    Create your shelf <ArrowRight size={16} />
                  </Link>
                )}
                <OpenLocalButton className="btn-pill ghost" label="Open a comic file" />
              </div>
              <p className="home-hero-note">
                PDF · CBZ · CBR — opens in your browser, uploads nothing
              </p>
            </Reveal>
          </div>

          <Reveal delay={180}>
            <div
              className="home-hero-art"
              aria-hidden={!featured}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty(
                  "--px",
                  (((e.clientX - r.left) / r.width) - 0.5).toFixed(3)
                );
                e.currentTarget.style.setProperty(
                  "--py",
                  (((e.clientY - r.top) / r.height) - 0.5).toFixed(3)
                );
              }}
              onPointerLeave={(e) => {
                e.currentTarget.style.setProperty("--px", "0");
                e.currentTarget.style.setProperty("--py", "0");
              }}
            >
              {featured ? (
                <>
                  <button
                    className="hero-tile hero-tile-main"
                    onClick={() => openTitle(featured)}
                    aria-label={`Open ${featured.name}`}
                  >
                    <CoverImage titleId={featured.coverAssetId} name={featured.name} large />
                  </button>
                  {heroSecond && (
                    <button
                      className="hero-tile hero-tile-second"
                      onClick={() => openTitle(heroSecond)}
                      aria-label={`Open ${heroSecond.name}`}
                    >
                      <CoverImage titleId={heroSecond.coverAssetId} name={heroSecond.name} />
                    </button>
                  )}
                </>
              ) : (
                <div className="hero-tile hero-tile-blank">
                  <span className="blank-cap">Your shelf here</span>
                  <span className="blank-z">
                    ZORVA
                    <br />✳
                  </span>
                  <span className="blank-cap">Est. with your first comic</span>
                </div>
              )}
              <span className="sticker st-orange hero-sticker s1">Real page turns</span>
              <span className="sticker st-sky hero-sticker s2">Progress synced</span>
              <span className="sticker st-rose hero-sticker s3">PDF · CBZ · CBR</span>
              <Mascot variant="sidekick" className="hero-sidekick" />
              <Mascot
                variant="hero"
                className="hero-mascot"
                bubble="Hi! Pick a panel!"
                eager
              />
            </div>
          </Reveal>
        </div>
      </div>

      <Marquee
        items={[
          "Pow! Read it like a book",
          "Bam — real page turns",
          "Zoom! Your shelf, synced",
          "Wham! Every page earns its turn",
        ]}
        ariaLabel="ZORVA — pow, read it like a book; bam, real page turns"
      />

      <div className="home-page">
        {/* ── Real counts ──────────────────────────────────────── */}
        <Reveal>
          <div className="home-stats" style={{ marginTop: 44 }}>
            <div className="home-stat">
              <span className="home-stat-num">
                {publishedTitles.length}
                <em>.</em>
              </span>
              <span className="home-stat-cap">Published titles</span>
            </div>
            <div className="home-stat">
              <span className="home-stat-num">
                {issueCount}
                <em>.</em>
              </span>
              <span className="home-stat-cap">Issues to read</span>
            </div>
            <div className="home-stat">
              <span className="home-stat-num">
                {catalog.genres.length}
                <em>.</em>
              </span>
              <span className="home-stat-cap">Genres on the shelf</span>
            </div>
            <div className="home-stat">
              <span className="home-stat-num">
                {favorites.length}
                <em>.</em>
              </span>
              <span className="home-stat-cap">In your collection</span>
            </div>
          </div>
        </Reveal>

        {/* ── Empty shelf (honest state) ───────────────────────── */}
        {publishedTitles.length === 0 && (
          <Reveal>
            <div className="shelf-empty" style={{ marginTop: 8 }}>
              <Mascot variant="sidekick" className="empty-mascot" />
              <span className="sticker st-sky" style={{ transform: "rotate(-2deg)" }}>
                The plot thickens
              </span>
              <h2>
                The shelf is empty<span className="serif-it">. For now.</span>
              </h2>
              <p>
                No stories have been published here yet — and ZORVA won’t pretend
                otherwise. Open one of your own comics below, or check back when
                new issues land.
              </p>
              <OpenLocalButton label="Open your first comic" />
            </div>
          </Reveal>
        )}

        {/* ── Personal rails ───────────────────────────────────── */}
        {user && continueList.length > 0 && (
          <Section index={nextSec()} title="Continue reading" serif="pick up where you left off">
            <div className="home-row">
              {continueList.map(({ title, page }) => (
                <TitleCard
                  key={title!.id}
                  title={title!}
                  progress={Math.min(1, page / 32)}
                  onOpen={() => openTitle(title!)}
                />
              ))}
            </div>
          </Section>
        )}

        {user && user.personalizationEnabled && recommended.length > 0 && (
          <Section index={nextSec()} title="Recommended for you" serif="based on real reading">
            <div className="home-row">
              {recommended.map(({ title, reason }) => (
                <TitleCard key={title.id} title={title} reason={reason} onOpen={() => openTitle(title)} />
              ))}
            </div>
          </Section>
        )}

        {user && related.length > 0 && (
          <Section index={nextSec()} title="Because you read…" serif="more like that">
            <div className="home-row">
              {related.map((title) => (
                <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
              ))}
            </div>
          </Section>
        )}

        {/* ── Catalog rails ────────────────────────────────────── */}
        {publishedTitles.length > 0 && (
          <Section
            index={nextSec()}
            title="Recently added"
            serif="fresh off the press"
            onMore={() => navigate("/library")}
          >
            <div className="home-row">
              {recentAdded.map((title) => (
                <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
              ))}
            </div>
          </Section>
        )}

        {(() => {
          const usedPubIds = new Set<string>();
          for (const t of publishedTitles) if (t.primaryPublisherId) usedPubIds.add(t.primaryPublisherId);
          for (const sr of catalog.series) if (sr.publisherId) usedPubIds.add(sr.publisherId);
          const pubs = catalog.publishers.filter((p) => usedPubIds.has(p.id));
          if (pubs.length === 0) return null;
          return (
            <Section index={nextSec()} title="Browse by publisher" serif="the imprints behind the shelf">
              <div className="publisher-strip">
                {pubs.map((p) => {
                  const titleCount = publishedTitles.filter(
                    (t) =>
                      t.primaryPublisherId === p.id ||
                      catalog.series.some((sr) => sr.titleId === t.id && sr.publisherId === p.id)
                  ).length;
                  return (
                    <button
                      key={p.id}
                      className="publisher-chip-card"
                      onClick={() => navigate(`/publisher/${p.id}`)}
                    >
                      <span className="publisher-chip-name">{p.name}</span>
                      <span className="publisher-chip-count">
                        {titleCount} main title{titleCount === 1 ? "" : "s"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Section>
          );
        })()}

        {user && favTitles.length > 0 && (
          <Section index={nextSec()} title="Your collection" serif="the keepers">
            <div className="home-row">
              {favTitles.map((title) => (
                <TitleCard key={title.id} title={title} onOpen={() => openTitle(title)} />
              ))}
            </div>
          </Section>
        )}

        {/* ── Genres ───────────────────────────────────────────── */}
        <Section index={nextSec()} title="Browse by craving" serif="pick a genre" onMore={() => navigate("/library")}>
          <Reveal>
            <div className="genre-strip">
              {(user && topGenres.length > 0
                ? topGenres
                : catalog.genres
              ).map((g) => (
                <GenreCard
                  key={g.id}
                  name={g.name}
                  count={publishedTitles.filter((t) => t.genreIds.includes(g.id)).length}
                  onOpen={() => navigate(`/genre/${g.id}`)}
                />
              ))}
            </div>
          </Reveal>
        </Section>

        {user && user.personalizationEnabled && exploreGenres.length > 0 && (
          <Section index={nextSec()} title="Something new" serif="step outside your loop">
            <div className="genre-strip">
              {exploreGenres.map((g) => (
                <GenreCard
                  key={g.id}
                  name={g.name}
                  count={publishedTitles.filter((t) => t.genreIds.includes(g.id)).length}
                  onOpen={() => navigate(`/genre/${g.id}`)}
                />
              ))}
            </div>
          </Section>
        )}

        {/* ── How it works ─────────────────────────────────────── */}
        <Section index={nextSec()} title="How ZORVA works" serif="three steps, zero fuss">
          <div className="steps">
            <div className="step-card">
              <span className="step-num">01</span>
              <h3>Open a file</h3>
              <p>
                Drop in a PDF, CBZ or CBR from your device — it opens right in
                the browser. Library issues stream from secure storage the
                same way.
              </p>
            </div>
            <div className="step-card">
              <span className="step-num">02</span>
              <h3>Turn real pages</h3>
              <p>
                A curved-spine book with artwork on both sides of every turn.
                Drag, tap, swipe or use the keyboard — left-to-right or
                right-to-left.
              </p>
            </div>
            <div className="step-card">
              <span className="step-num">03</span>
              <h3>Shelf remembers</h3>
              <p>
                Progress, bookmarks and preferences sync to your account, so
                the story is waiting exactly where you left it — on any device.
              </p>
            </div>
          </div>
        </Section>

        {/* ── Manifesto ────────────────────────────────────────── */}
        <Reveal className="on-dark">
          <div className="manifesto">
            <Asterisk className="m-star" size={220} strokeWidth={1.4} />
            <Mascot
              variant="hero"
              className="manifesto-mascot"
              bubble="No dust. All drama."
            />
            <h2>
              Good looks.
              <br />
              <span className="serif-it" style={{ fontSize: "1.12em" }}>Real</span> page turns.
            </h2>
            <p>
              ZORVA treats reading like the physical thing it is — weight,
              shadow, spine and all — without the dust. Make an account and
              your shelf starts learning what you love.
            </p>
            {user ? (
              <Link to="/library" className="btn-pill on-accent">
                Back to the shelves <ArrowRight size={16} />
              </Link>
            ) : (
              <Link to="/register" className="btn-pill on-accent">
                Start reading free <ArrowRight size={16} />
              </Link>
            )}
          </div>
        </Reveal>
      </div>
    </div>
  );
}

/* ---------------- Cover image ---------------- */

export function CoverImage({
  titleId,
  name,
  large,
  small,
}: {
  titleId: string | null;
  name: string;
  large?: boolean;
  small?: boolean;
}) {
  // Real covers resolve to a public https URL (see data.ts mapper).
  // Anything else renders a designed placeholder with the real title —
  // never a broken image, never someone else's artwork.
  const isUrl = typeof titleId === "string" && /^(https?:|data:image)/i.test(titleId);
  const hue = (titleId || name).split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const c1 = `hsl(${(hue * 7) % 60 + 18}, 42%, 34%)`;
  const c2 = `hsl(${(hue * 13) % 60 + 8}, 46%, 20%)`;
  return (
    <div
      className={`cover-art ${large ? "large" : ""} ${small ? "small" : ""}`}
      style={{
        background: isUrl ? "#171410" : `linear-gradient(150deg, ${c1}, ${c2})`,
      }}
    >
      {isUrl && <img src={titleId} alt="" loading="lazy" />}
      {!isUrl && <span className="cover-art-label">{name}</span>}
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
            <span
              className="title-card-progress-fill"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </span>
        )}
      </div>
      <div className="title-card-meta">
        <span className="title-card-name">{title.name}</span>
        {reason && <span className="title-card-reason">{reason}</span>}
        <span className="title-card-read">
          <Play size={11} /> Open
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
      <span className="genre-card-count">
        {count} title{count === 1 ? "" : "s"}
      </span>
    </button>
  );
}

export { getIssuesForSeries };

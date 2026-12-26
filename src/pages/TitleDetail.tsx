import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Play,
  Star,
  BookOpen,
  Users,
  Tag,
  Calendar,
  SearchX,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  getPublisherForTitle,
  getRelatedTitles,
  getSeriesForTitle,
  getIssuesForSeries,
  getFavorites,
  toggleFavorite,
  trackActivity,
} from "../lib/data";
import { CoverImage, TitleCard } from "./Home";
import { RunCard } from "./CatalogHierarchy";
import Breadcrumbs from "../components/Breadcrumbs";
import Reveal from "../components/Reveal";

export default function TitleDetail() {
  const { slug } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [fav, setFav] = useState(false);

  useEffect(() => {
    (async () => {
      const c = await getCatalog();
      setCatalog(c);
      if (user) {
        const t = c.titles.find((x) => x.slug === slug);
        setFav(!!t && (await getFavorites(user.id)).includes(t.id));
      }
    })();
  }, [slug, user]);

  const title = useMemo(
    () => (catalog ? catalog.titles.find((t) => t.slug === slug) : undefined),
    [catalog, slug]
  );

  const series = useMemo(
    () => (title && catalog ? getSeriesForTitle(catalog, title.id) : []),
    [catalog, title]
  );

  if (!catalog) return <div className="page-loading">Finding that title</div>;

  if (!title) {
    return (
      <div className="page-loading">
        <SearchX size={34} />
        <p>Title not found.</p>
        <Link to="/library" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>
    );
  }

  const franchise = catalog.franchises.find((f) => f.id === title.franchiseId);
  const publisher = getPublisherForTitle(catalog, title);
  const genres = catalog.genres.filter((g) => title.genreIds.includes(g.id));
  const publishedSeries = series.filter((s) => s.status === "published");
  const firstIssue = publishedSeries
    .map((s) => getIssuesForSeries(catalog, s.id).find((i) => i.status === "published"))
    .find(Boolean);
  const related = getRelatedTitles(catalog, [title.id], 6);

  const openIssue = (issueId: string) => {
    if (!user) return navigate("/login");
    trackActivity(user.id, { eventType: "opened", titleId: title.id });
    navigate(`/read/${issueId}`);
  };

  const toggleFav = async () => {
    if (!user) return navigate("/login");
    const next = await toggleFavorite(user.id, title.id);
    setFav(next);
    if (next) trackActivity(user.id, { eventType: "favorite", titleId: title.id });
  };

  const startReading = () => {
    if (firstIssue) openIssue(firstIssue.id);
  };

  return (
    <div className="title-page">
      <div className="title-page-back">
        <Link to="/library" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>
      <Breadcrumbs
        items={[
          { label: "Library", to: "/library" },
          ...(publisher
            ? [{ label: publisher.name, to: `/publisher/${publisher.id}` }]
            : []),
          { label: title.name },
        ]}
      />

      {/* Hero */}
      <header
        className="title-hero"
        style={
          title.bannerUrl
            ? { backgroundImage: `linear-gradient(rgba(23,20,16,0.72), rgba(23,20,16,0.88)), url(${title.bannerUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
            : undefined
        }
      >
        <Reveal>
          <div className="title-hero-cover">
            <CoverImage titleId={title.coverAssetId} name={title.name} large />
          </div>
        </Reveal>
        <Reveal delay={100}>
          <div className="title-hero-body">
            <span className="title-eyebrow">
              {franchise?.name || "Title"} {publisher ? `· ${publisher.name}` : ""}
            </span>
            <h1 className="title-hero-name">{title.name}</h1>
            {title.altTitle && <p className="title-hero-alt">aka {title.altTitle}</p>}
            <p className="title-hero-desc">{title.description}</p>

            <div className="title-tags">
              {genres.map((g) => (
                <Link key={g.id} to={`/genre/${g.id}`} className="title-tag">
                  <Tag size={12} /> {g.name}
                </Link>
              ))}
            </div>

            {title.keywords.length > 0 && (
              <div className="title-tags">
                {title.keywords.slice(0, 12).map((k) => (
                  <Link key={k} to={`/library?q=${encodeURIComponent(k)}`} className="title-tag">
                    <Tag size={12} /> {k}
                  </Link>
                ))}
              </div>
            )}

            <div className="title-actions">
              <button className="title-cta" onClick={startReading} disabled={!firstIssue}>
                <Play size={16} /> {firstIssue ? "Start reading" : "No issues yet"}
              </button>
              <button
                className={`title-fav ${fav ? "is-on" : ""}`}
                onClick={toggleFav}
                aria-label={fav ? "Remove from favorites" : "Add to favorites"}
              >
                <Star size={20} className={fav ? "is-on" : ""} />
              </button>
              {fav && (
                <span className="sticker st-rose" style={{ transform: "rotate(-3deg)" }}>
                  In your collection
                </span>
              )}
            </div>
          </div>
        </Reveal>
      </header>

      {/* Synopsis */}
      {title.synopsis && (
        <section className="title-block">
          <h2 className="title-block-title">Synopsis</h2>
          <p className="title-block-text">{title.synopsis}</p>
        </section>
      )}

      {/* Metadata */}
      <section className="title-block">
        <h2 className="title-block-title">Details</h2>
        <div className="title-meta-grid">
          {franchise && (
            <div className="title-meta">
              <span className="title-meta-label">
                <BookOpen size={14} /> Franchise
              </span>
              <span className="title-meta-value">{franchise.name}</span>
            </div>
          )}
          {publisher && (
            <div className="title-meta">
              <span className="title-meta-label">
                <Users size={14} /> Publisher
              </span>
              <span className="title-meta-value">{publisher.name}</span>
            </div>
          )}
          <div className="title-meta">
            <span className="title-meta-label">
              <Calendar size={14} /> Runs
            </span>
            <span className="title-meta-value">
              {series.length} publication run{series.length === 1 ? "" : "s"}
            </span>
          </div>
          {title.language && (
            <div className="title-meta">
              <span className="title-meta-label">Language</span>
              <span className="title-meta-value">{title.language.toUpperCase()}</span>
            </div>
          )}
          {title.creatorNames.length > 0 && (
            <div className="title-meta">
              <span className="title-meta-label">Creators</span>
              <span className="title-meta-value">{title.creatorNames.join(", ")}</span>
            </div>
          )}
          {title.characterNames.length > 0 && (
            <div className="title-meta">
              <span className="title-meta-label">
                <Users size={14} /> Characters
              </span>
              <span className="title-meta-value">{title.characterNames.join(", ")}</span>
            </div>
          )}
        </div>
      </section>

      {/* Available versions — each run has its own page, issues never mix */}
      <section className="title-block">
        <h2 className="title-block-title">Available versions</h2>
        <p className="title-block-sub">
          Every publication run keeps its own volumes and reading order.
          Open a run to browse its volumes and issues.
        </p>

        {publishedSeries.length === 0 ? (
          <div className="lib-empty-state">
            <p>No publication runs published yet.</p>
          </div>
        ) : (
          <div className="run-card-grid">
            {publishedSeries.map((s) => (
              <RunCard key={s.id} catalog={catalog} series={s} />
            ))}
          </div>
        )}
      </section>

      {related.length > 0 && (
        <section className="title-block">
          <h2 className="title-block-title">Related titles</h2>
          <div className="home-grid">
            {related.map((t) => (
              <TitleCard key={t.id} title={t} onOpen={() => navigate(`/title/${t.slug}`)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

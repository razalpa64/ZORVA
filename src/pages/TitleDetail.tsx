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
  getSeriesForTitle,
  getIssuesForSeries,
  getFavorites,
  toggleFavorite,
  trackActivity,
} from "../lib/data";
import { CoverImage } from "./Home";
import Reveal from "../components/Reveal";

export default function TitleDetail() {
  const { slug } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [fav, setFav] = useState(false);
  const [activeSeries, setActiveSeries] = useState<string | null>(null);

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

  useEffect(() => {
    if (series.length && !activeSeries) setActiveSeries(series[0].id);
  }, [series, activeSeries]);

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

  const issues = activeSeries ? getIssuesForSeries(catalog, activeSeries) : [];
  const franchise = catalog.franchises.find((f) => f.id === title.franchiseId);
  const publisher = catalog.publishers.find((p) => p.id === title.primaryPublisherId);
  const genres = catalog.genres.filter((g) => title.genreIds.includes(g.id));
  const activeRun = series.find((s) => s.id === activeSeries);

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
    if (issues[0]) openIssue(issues[0].id);
  };

  return (
    <div className="title-page">
      <div className="title-page-back">
        <Link to="/library" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>

      {/* Hero */}
      <header className="title-hero">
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
            <p className="title-hero-desc">{title.description}</p>

            <div className="title-tags">
              {genres.map((g) => (
                <Link key={g.id} to={`/genre/${g.id}`} className="title-tag">
                  <Tag size={12} /> {g.name}
                </Link>
              ))}
            </div>

            <div className="title-actions">
              <button className="title-cta" onClick={startReading} disabled={issues.length === 0}>
                <Play size={16} /> {issues.length === 0 ? "No issues yet" : "Start reading"}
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
        </div>
      </section>

      {/* Available versions — separate runs, never mixed */}
      <section className="title-block">
        <h2 className="title-block-title">Available versions</h2>
        <p className="title-block-sub">
          Each publication run is kept separate with its own issues and reading order.
        </p>

        <div className="version-tabs">
          {series.map((s) => (
            <button
              key={s.id}
              className={`version-tab ${activeSeries === s.id ? "is-on" : ""}`}
              onClick={() => setActiveSeries(s.id)}
            >
              <span className="version-tab-name">{s.name}</span>
              <span className="version-tab-year">
                {s.startYear ?? "—"}
                {s.endYear ? `–${s.endYear}` : ""}
              </span>
            </button>
          ))}
        </div>

        {activeSeries && activeRun && (
          <div className="version-run" key={activeRun.id}>
            <div className="version-run-head">
              <CoverImage titleId={activeRun.coverAssetId} name={activeRun.name} small />
              <div>
                <h3 className="version-run-name">{activeRun.name}</h3>
                <p className="version-run-desc">{activeRun.description}</p>
                <span className="version-run-format">
                  {activeRun.format} {activeRun.startYear ? `· ${activeRun.startYear}` : ""}
                </span>
              </div>
            </div>

            {issues.length === 0 ? (
              <div className="lib-empty-state">
                <p>No issues published in this run yet.</p>
              </div>
            ) : (
              <div className="issue-grid">
                {issues.map((issue, idx) => {
                  const seriesGenres = catalog.genres.filter((g) =>
                    issue.genreIds.includes(g.id)
                  );
                  return (
                    <button
                      key={issue.id}
                      className="issue-card"
                      style={{ animationDelay: `${idx * 60}ms` }}
                      onClick={() => openIssue(issue.id)}
                    >
                      <div className="issue-cover">
                        <CoverImage
                          titleId={issue.coverAssetId}
                          name={`${activeRun.name} #${issue.issueNumber}`}
                        />
                        <span className="issue-num">#{issue.issueNumber}</span>
                      </div>
                      <div className="issue-meta">
                        <span className="issue-title">{issue.issueTitle}</span>
                        <span className="issue-sub">
                          {issue.pageCount ? `${issue.pageCount} pages` : ""}
                          {issue.publicationDate ? ` · ${issue.publicationDate}` : ""}
                        </span>
                        {issue.creatorNames.length > 0 && (
                          <span className="issue-creators">
                            {issue.creatorNames.join(", ")}
                          </span>
                        )}
                        {seriesGenres.length > 0 && (
                          <span className="issue-genres">
                            {seriesGenres.map((g) => g.name).join(" · ")}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

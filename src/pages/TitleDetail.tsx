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
      if (user) setFav((await getFavorites(user.id)).includes(slugTitle(c, slug)?.id || ""));
    })();
  }, [slug, user]);

  const title = useMemo(
    () => (catalog ? catalog.titles.find((t) => t.slug === slug) : undefined),
    [catalog, slug]
  );

  const series = useMemo(
    () => (title ? getSeriesForTitle(catalog!, title.id) : []),
    [catalog, title]
  );

  useEffect(() => {
    if (series.length && !activeSeries) setActiveSeries(series[0].id);
  }, [series, activeSeries]);

  if (!catalog || !title) {
    return (
      <div className="page-loading">
        <p>Title not found.</p>
        <Link to="/" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>
    );
  }

  const issues = activeSeries ? getIssuesForSeries(catalog, activeSeries) : [];
  const franchise = catalog.franchises.find((f) => f.id === title.franchiseId);
  const publisher = catalog.publishers.find((p) => p.id === title.primaryPublisherId);
  const genres = catalog.genres.filter((g) => title.genreIds.includes(g.id));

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
        <Link to="/" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>

      {/* Hero */}
      <header className="title-hero">
        <div className="title-hero-cover">
          <CoverImage titleId={title.coverAssetId} name={title.name} large />
        </div>
        <div className="title-hero-body">
          <span className="title-eyebrow">
            {franchise?.name || "Title"} {publisher ? `· ${publisher.name}` : ""}
          </span>
          <h1 className="display title-hero-name">{title.name}</h1>
          <p className="title-hero-desc">{title.description}</p>

          <div className="title-tags">
            {genres.map((g) => (
              <Link key={g.id} to={`/genre/${g.id}`} className="title-tag">
                <Tag size={12} /> {g.name}
              </Link>
            ))}
          </div>

          <div className="title-actions">
            <button className="title-cta" onClick={startReading}>
              <Play size={16} /> Start reading
            </button>
            <button
              className={`title-fav ${fav ? "is-on" : ""}`}
              onClick={toggleFav}
              aria-label="Favorite"
            >
              <Star size={18} className={fav ? "is-on" : ""} />
            </button>
          </div>
        </div>
      </header>

      {/* Synopsis */}
      <section className="title-block">
        <h2 className="title-block-title display">Synopsis</h2>
        <p className="title-block-text">{title.synopsis}</p>
      </section>

      {/* Metadata */}
      <section className="title-block">
        <h2 className="title-block-title display">Details</h2>
        <div className="title-meta-grid">
          {franchise && (
            <div className="title-meta">
              <span className="title-meta-label"><BookOpen size={14} /> Franchise</span>
              <span className="title-meta-value">{franchise.name}</span>
            </div>
          )}
          {publisher && (
            <div className="title-meta">
              <span className="title-meta-label"><Users size={14} /> Publisher</span>
              <span className="title-meta-value">{publisher.name}</span>
            </div>
          )}
          <div className="title-meta">
            <span className="title-meta-label"><Calendar size={14} /> Runs</span>
            <span className="title-meta-value">{series.length} publication run{series.length === 1 ? "" : "s"}</span>
          </div>
        </div>
      </section>

      {/* Available versions — separate runs, never mixed */}
      <section className="title-block">
        <h2 className="title-block-title display">Available versions</h2>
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

        {activeSeries && (
          <div className="version-run">
            {(() => {
              const s = series.find((x) => x.id === activeSeries)!;
              return (
                <>
                  <div className="version-run-head">
                    <CoverImage titleId={s.coverAssetId} name={s.name} small />
                    <div>
                      <h3 className="display version-run-name">{s.name}</h3>
                      <p className="version-run-desc">{s.description}</p>
                      <span className="version-run-format">
                        {s.format} {s.startYear ? `· ${s.startYear}` : ""}
                      </span>
                    </div>
                  </div>

                  <div className="issue-grid">
                    {issues.map((issue) => {
                      const seriesGenres = catalog.genres.filter((g) =>
                        issue.genreIds.includes(g.id)
                      );
                      return (
                        <button
                          key={issue.id}
                          className="issue-card"
                          onClick={() => openIssue(issue.id)}
                        >
                          <div className="issue-cover">
                            <CoverImage titleId={issue.coverAssetId} name={`${s.name} #${issue.issueNumber}`} />
                            <span className="issue-num">#{issue.issueNumber}</span>
                          </div>
                          <div className="issue-meta">
                            <span className="issue-title">{issue.issueTitle}</span>
                            <span className="issue-sub">
                              {issue.pageCount ? `${issue.pageCount} pages` : ""}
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
                </>
              );
            })()}
          </div>
        )}
      </section>
    </div>
  );
}

function slugTitle(c: Catalog, slug?: string) {
  return c.titles.find((t) => t.slug === slug);
}

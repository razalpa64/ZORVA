import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Calendar,
  Layers,
  Play,
  SearchX,
  Tag,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  countIssuesForSeries,
  countIssuesForVolume,
  getCatalog,
  getDirectIssuesForSeries,
  getIssuesForSeries,
  getIssuesForVolume,
  getPublisherForSeries,
  getPublisherForTitle,
  getSeriesById,
  getTitleForSeries,
  getTitlesForPublisher,
  getVolumeById,
  getVolumesForSeries,
  trackActivity,
} from "../lib/data";
import type { IssueDef, SeriesDef, TitleDef, VolumeDef } from "../lib/store";
import { CoverImage, TitleCard } from "./Home";
import Reveal from "../components/Reveal";
import Breadcrumbs from "../components/Breadcrumbs";

function NotFound({ what }: { what: string }) {
  return (
    <div className="page-loading">
      <SearchX size={34} />
      <p>{what} not found.</p>
      <Link to="/library" className="back-link">
        <ArrowLeft size={15} /> Back to library
      </Link>
    </div>
  );
}

function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    void getCatalog().then(setCatalog);
  }, []);
  return catalog;
}

function useOpenIssue(title: TitleDef | null) {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (issueId: string) => {
    if (!user) return navigate("/login");
    if (title) trackActivity(user.id, { eventType: "opened", titleId: title.id });
    navigate(`/read/${issueId}`);
  };
}

export function IssueCard({
  issue,
  catalog,
  onOpen,
  delay = 0,
}: {
  issue: IssueDef;
  catalog: Catalog;
  onOpen: (id: string) => void;
  delay?: number;
}) {
  const genres = catalog.genres.filter((g) => issue.genreIds.includes(g.id));
  const sub = [
    issue.pageCount ? `${issue.pageCount} pages` : "",
    issue.publicationDate || "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      className="issue-card"
      style={{ animationDelay: `${delay}ms` }}
      onClick={() => onOpen(issue.id)}
    >
      <div className="issue-cover">
        <CoverImage
          titleId={issue.coverAssetId}
          name={issue.issueTitle ? `#${issue.issueNumber} ${issue.issueTitle}` : `#${issue.issueNumber}`}
        />
        <span className="issue-num">#{issue.issueNumber}</span>
      </div>
      <div className="issue-meta">
        <span className="issue-title">{issue.issueTitle || `Issue #${issue.issueNumber}`}</span>
        {sub && <span className="issue-sub">{sub}</span>}
        {issue.description && <span className="issue-desc">{issue.description}</span>}
        {issue.creatorNames.length > 0 && (
          <span className="issue-creators">{issue.creatorNames.join(", ")}</span>
        )}
        {genres.length > 0 && (
          <span className="issue-genres">{genres.map((g) => g.name).join(" · ")}</span>
        )}
        {!issue.fileAsset?.externalFileId && (
          <span className="issue-sub">File not linked yet</span>
        )}
      </div>
    </button>
  );
}

function KeywordChips({ keywords }: { keywords: string[] }) {
  if (!keywords.length) return null;
  return (
    <div className="title-tags">
      {keywords.slice(0, 14).map((k) => (
        <Link key={k} to={`/library?q=${encodeURIComponent(k)}`} className="title-tag">
          <Tag size={12} /> {k}
        </Link>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Publisher hub — /publisher/:publisherId                             */
/* ------------------------------------------------------------------ */

export function PublisherPage() {
  const { publisherId } = useParams();
  const catalog = useCatalog();
  const navigate = useNavigate();

  const publisher = useMemo(
    () => catalog?.publishers.find((p) => p.id === publisherId),
    [catalog, publisherId]
  );
  const titles = useMemo(
    () =>
      catalog && publisher
        ? getTitlesForPublisher(catalog, publisher.id).filter(
            (t) => t.status === "published"
          )
        : [],
    [catalog, publisher]
  );
  const runs = useMemo(() => {
    if (!catalog || !publisher) return [];
    const titleIds = new Set(titles.map((t) => t.id));
    return catalog.series.filter(
      (s) =>
        s.status === "published" &&
        (s.publisherId === publisher.id || titleIds.has(s.titleId))
    );
  }, [catalog, publisher, titles]);

  if (!catalog) return <div className="page-loading">Opening the publisher…</div>;
  if (!publisher) return <NotFound what="Publisher" />;

  return (
    <div className="title-page">
      <div className="title-page-back">
        <Link to="/library" className="back-link">
          <ArrowLeft size={15} /> Back to library
        </Link>
      </div>
      <Breadcrumbs
        items={[{ label: "Library", to: "/library" }, { label: publisher.name }]}
      />

      <header className="title-hero">
        <Reveal>
          <div className="title-hero-body">
            <span className="title-eyebrow">
              <Building2 size={14} style={{ verticalAlign: "-2px" }} /> Publisher
            </span>
            <h1 className="title-hero-name">{publisher.name}</h1>
            {publisher.description && (
              <p className="title-hero-desc">{publisher.description}</p>
            )}
            <div className="title-meta-grid" style={{ marginTop: 8 }}>
              <div className="title-meta">
                <span className="title-meta-label">
                  <BookOpen size={14} /> Main titles
                </span>
                <span className="title-meta-value">{titles.length}</span>
              </div>
              <div className="title-meta">
                <span className="title-meta-label">
                  <Layers size={14} /> Publication runs
                </span>
                <span className="title-meta-value">{runs.length}</span>
              </div>
            </div>
          </div>
        </Reveal>
      </header>

      {titles.length > 0 && (
        <section className="title-block">
          <h2 className="title-block-title">Main titles</h2>
          <div className="home-grid">
            {titles.map((t) => (
              <TitleCard key={t.id} title={t} onOpen={() => navigate(`/title/${t.slug}`)} />
            ))}
          </div>
        </section>
      )}

      {runs.length > 0 && (
        <section className="title-block">
          <h2 className="title-block-title">Publication runs</h2>
          <div className="run-card-grid">
            {runs.map((s) => (
              <RunCard key={s.id} catalog={catalog} series={s} />
            ))}
          </div>
        </section>
      )}

      {titles.length === 0 && runs.length === 0 && (
        <div className="lib-empty-state">
          <p>
            <strong>Nothing published here yet.</strong> When this publisher's
            titles land in ZORVA they'll appear on this page.
          </p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shared run card                                                     */
/* ------------------------------------------------------------------ */

export function RunCard({ catalog, series }: { catalog: Catalog; series: SeriesDef }) {
  const title = catalog.titles.find((t) => t.id === series.titleId);
  const issueCount = countIssuesForSeries(catalog, series.id);
  const years = series.startYear
    ? `${series.startYear}${series.endYear ? `–${series.endYear}` : ""}`
    : "";
  return (
    <Link to={`/run/${series.id}`} className="run-card">
      <div className="run-card-cover">
        <CoverImage titleId={series.coverAssetId} name={series.name} />
      </div>
      <div className="run-card-body">
        <span className="run-card-title">{series.name}</span>
        {title && <span className="run-card-sub">from {title.name}</span>}
        <span className="run-card-sub">
          {[years, series.format, `${issueCount} issue${issueCount === 1 ? "" : "s"}`]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {series.description && <span className="run-card-desc">{series.description}</span>}
      </div>
    </Link>
  );
}

/* ------------------------------------------------------------------ */
/* Publication run page — /run/:seriesId                               */
/* ------------------------------------------------------------------ */

export function RunPage() {
  const { seriesId } = useParams();
  const catalog = useCatalog();
  const series = useMemo(
    () => (catalog && seriesId ? getSeriesById(catalog, seriesId) : undefined),
    [catalog, seriesId]
  );
  const title = useMemo(
    () => (catalog && seriesId ? getTitleForSeries(catalog, seriesId) : null),
    [catalog, seriesId]
  );
  const openIssue = useOpenIssue(title);

  const volumes = useMemo(
    () => (catalog && series ? getVolumesForSeries(catalog, series.id) : []),
    [catalog, series]
  );
  const directIssues = useMemo(
    () => (catalog && series ? getDirectIssuesForSeries(catalog, series.id) : []),
    [catalog, series]
  );
  const allIssues = useMemo(
    () => (catalog && series ? getIssuesForSeries(catalog, series.id) : []),
    [catalog, series]
  );
  const publisher = useMemo(
    () => (catalog && series ? getPublisherForSeries(catalog, series) : null),
    [catalog, series]
  );

  if (!catalog) return <div className="page-loading">Opening that run…</div>;
  if (!series) return <NotFound what="Publication run" />;

  const years = series.startYear
    ? `${series.startYear}${series.endYear ? `–${series.endYear}` : ""}`
    : null;
  const firstIssue = allIssues.find((i) => i.status === "published") || allIssues[0];
  const crumbItems = [
    { label: "Library", to: "/library" },
    ...(publisher
      ? [{ label: publisher.name, to: `/publisher/${publisher.id}` }]
      : []),
    ...(title ? [{ label: title.name, to: `/title/${title.slug}` }] : []),
    { label: series.name },
  ];

  return (
    <div className="title-page">
      <div className="title-page-back">
        {title ? (
          <Link to={`/title/${title.slug}`} className="back-link">
            <ArrowLeft size={15} /> {title.name}
          </Link>
        ) : (
          <Link to="/library" className="back-link">
            <ArrowLeft size={15} /> Back to library
          </Link>
        )}
      </div>
      <Breadcrumbs items={crumbItems} />

      <header className="title-hero">
        <Reveal>
          <div className="title-hero-cover">
            <CoverImage titleId={series.coverAssetId} name={series.name} large />
          </div>
        </Reveal>
        <Reveal delay={100}>
          <div className="title-hero-body">
            <span className="title-eyebrow">
              Publication run{title ? ` · ${title.name}` : ""}
              {publisher ? ` · ${publisher.name}` : ""}
              {series.imprint ? ` · ${series.imprint}` : ""}
            </span>
            <h1 className="title-hero-name">{series.name}</h1>
            {series.description && <p className="title-hero-desc">{series.description}</p>}
            <KeywordChips keywords={series.keywords} />
            <div className="title-actions">
              <button
                className="title-cta"
                onClick={() => firstIssue && openIssue(firstIssue.id)}
                disabled={!firstIssue}
              >
                <Play size={16} /> {firstIssue ? "Start reading" : "No issues yet"}
              </button>
            </div>
          </div>
        </Reveal>
      </header>

      <section className="title-block">
        <h2 className="title-block-title">Details</h2>
        <div className="title-meta-grid">
          {publisher && (
            <div className="title-meta">
              <span className="title-meta-label">
                <Building2 size={14} /> Publisher
              </span>
              <span className="title-meta-value">
                <Link to={`/publisher/${publisher.id}`}>{publisher.name}</Link>
                {series.imprint ? ` · ${series.imprint}` : ""}
              </span>
            </div>
          )}
          {years && (
            <div className="title-meta">
              <span className="title-meta-label">
                <Calendar size={14} /> Years
              </span>
              <span className="title-meta-value">{years}</span>
            </div>
          )}
          <div className="title-meta">
            <span className="title-meta-label">
              <Layers size={14} /> Format
            </span>
            <span className="title-meta-value">{series.format || "—"}</span>
          </div>
          <div className="title-meta">
            <span className="title-meta-label">
              <BookOpen size={14} /> Issues
            </span>
            <span className="title-meta-value">
              {allIssues.length} issue{allIssues.length === 1 ? "" : "s"} in {volumes.length}{" "}
              volume{volumes.length === 1 ? "" : "s"}
            </span>
          </div>
          {title && title.creatorNames.length > 0 && (
            <div className="title-meta">
              <span className="title-meta-label">Creators</span>
              <span className="title-meta-value">{title.creatorNames.join(", ")}</span>
            </div>
          )}
          {title && title.characterNames.length > 0 && (
            <div className="title-meta">
              <span className="title-meta-label">Characters</span>
              <span className="title-meta-value">{title.characterNames.join(", ")}</span>
            </div>
          )}
        </div>
      </section>

      {volumes.length > 0 && (
        <section className="title-block">
          <h2 className="title-block-title">Volumes</h2>
          <div className="run-card-grid">
            {volumes.map((v) => (
              <VolumeCard key={v.id} catalog={catalog} volume={v} />
            ))}
          </div>
        </section>
      )}

      {directIssues.length > 0 && (
        <section className="title-block">
          <h2 className="title-block-title">
            {volumes.length > 0 ? "Issues in this run" : "Issues"}
          </h2>
          <div className="issue-grid">
            {directIssues.map((issue, idx) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                catalog={catalog}
                onOpen={openIssue}
                delay={idx * 60}
              />
            ))}
          </div>
        </section>
      )}

      {allIssues.length === 0 && (
        <div className="lib-empty-state">
          <p>
            <strong>No issues published in this run yet.</strong> When they
            land in ZORVA they'll show up here, volume by volume.
          </p>
        </div>
      )}
    </div>
  );
}

export function VolumeCard({ catalog, volume }: { catalog: Catalog; volume: VolumeDef }) {
  const count = countIssuesForVolume(catalog, volume.id);
  return (
    <Link to={`/volume/${volume.id}`} className="run-card">
      <div className="run-card-cover">
        <CoverImage titleId={volume.coverAssetId} name={volume.name} />
      </div>
      <div className="run-card-body">
        <span className="run-card-title">{volume.name}</span>
        <span className="run-card-sub">
          {`${count} issue${count === 1 ? "" : "s"}`}
        </span>
        {volume.description && <span className="run-card-desc">{volume.description}</span>}
      </div>
    </Link>
  );
}

/* ------------------------------------------------------------------ */
/* Volume page — /volume/:volumeId                                     */
/* ------------------------------------------------------------------ */

export function VolumePage() {
  const { volumeId } = useParams();
  const catalog = useCatalog();
  const volume = useMemo(
    () => (catalog && volumeId ? getVolumeById(catalog, volumeId) : undefined),
    [catalog, volumeId]
  );
  const series = useMemo(
    () => (catalog && volume ? getSeriesById(catalog, volume.seriesId) : undefined),
    [catalog, volume]
  );
  const title = useMemo(
    () => (catalog && series ? getTitleForSeries(catalog, series.id) : null),
    [catalog, series]
  );
  const publisher = useMemo(
    () => (catalog && series ? getPublisherForSeries(catalog, series) : null),
    [catalog, series]
  );
  const issues = useMemo(
    () => (catalog && volume ? getIssuesForVolume(catalog, volume.id) : []),
    [catalog, volume]
  );
  const openIssue = useOpenIssue(title);

  if (!catalog) return <div className="page-loading">Opening that volume…</div>;
  if (!volume) return <NotFound what="Volume" />;

  const firstIssue = issues.find((i) => i.status === "published") || issues[0];
  const crumbItems = [
    { label: "Library", to: "/library" },
    ...(publisher ? [{ label: publisher.name, to: `/publisher/${publisher.id}` }] : []),
    ...(title ? [{ label: title.name, to: `/title/${title.slug}` }] : []),
    ...(series ? [{ label: series.name, to: `/run/${series.id}` }] : []),
    { label: volume.name },
  ];

  return (
    <div className="title-page">
      <div className="title-page-back">
        {series ? (
          <Link to={`/run/${series.id}`} className="back-link">
            <ArrowLeft size={15} /> {series.name}
          </Link>
        ) : (
          <Link to="/library" className="back-link">
            <ArrowLeft size={15} /> Back to library
          </Link>
        )}
      </div>
      <Breadcrumbs items={crumbItems} />

      <header className="title-hero">
        <Reveal>
          <div className="title-hero-cover">
            <CoverImage titleId={volume.coverAssetId} name={volume.name} large />
          </div>
        </Reveal>
        <Reveal delay={100}>
          <div className="title-hero-body">
            <span className="title-eyebrow">
              Volume{series ? ` · ${series.name}` : ""}
              {volume.volumeNumber ? ` · Vol. ${volume.volumeNumber}` : ""}
            </span>
            <h1 className="title-hero-name">{volume.name}</h1>
            {volume.description && <p className="title-hero-desc">{volume.description}</p>}
            <KeywordChips keywords={volume.keywords} />
            <div className="title-actions">
              <button
                className="title-cta"
                onClick={() => firstIssue && openIssue(firstIssue.id)}
                disabled={!firstIssue}
              >
                <Play size={16} /> {firstIssue ? "Start reading" : "No issues yet"}
              </button>
            </div>
          </div>
        </Reveal>
      </header>

      <section className="title-block">
        <h2 className="title-block-title">
          Issues ({issues.length})
        </h2>
        {issues.length === 0 ? (
          <div className="lib-empty-state">
            <p>
              <strong>No issues in this volume yet.</strong> They'll appear
              here as soon as they're published.
            </p>
          </div>
        ) : (
          <div className="issue-grid">
            {issues.map((issue, idx) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                catalog={catalog}
                onOpen={openIssue}
                delay={idx * 60}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

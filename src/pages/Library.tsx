import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Building2, Search, SearchX } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { Catalog, getCatalog, trackActivity } from "../lib/data";
import { searchCatalog } from "../lib/search";
import type { IssueDef, SeriesDef, TitleDef } from "../lib/store";
import { CoverImage, TitleCard } from "./Home";
import { IssueCard } from "./CatalogHierarchy";
import Reveal from "../components/Reveal";
import OpenLocalButton from "../components/OpenLocalButton";
import Mascot from "../components/Mascot";

/**
 * The library is the catalog's front door:
 *   • no query  → published main titles, filterable by genre/publisher
 *   • a query   → hierarchy-aware grouped results (titles, runs,
 *                 issues) from lib/search — "secret wars 2015 #3"
 *                 lands on the exact issue.
 */
export default function Library() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get("q") || "";
  const [query, setQuery] = useState(initialQ);
  const [genre, setGenre] = useState<string>("all");
  const [publisher, setPublisher] = useState<string>("all");
  const navigate = useNavigate();
  const { user } = useAuth();

  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);

  // Keyword chips elsewhere link here with ?q= — keep the box in sync.
  useEffect(() => {
    setQuery(searchParams.get("q") || "");
  }, [searchParams]);

  const published = useMemo(
    () => (catalog?.titles || []).filter((t) => t.status === "published"),
    [catalog]
  );

  const publisherOptions = useMemo(() => {
    if (!catalog) return [];
    const used = new Set<string>();
    for (const t of published) if (t.primaryPublisherId) used.add(t.primaryPublisherId);
    for (const s of catalog.series) if (s.publisherId) used.add(s.publisherId);
    return catalog.publishers.filter((p) => used.has(p.id));
  }, [catalog, published]);

  const matchesGenre = (t: TitleDef) => genre === "all" || t.genreIds.includes(genre);
  const matchesPublisher = (t: TitleDef) => {
    if (publisher === "all") return true;
    if (t.primaryPublisherId === publisher) return true;
    return (catalog?.series || []).some(
      (s) => s.titleId === t.id && s.publisherId === publisher
    );
  };

  const results = useMemo(() => {
    if (!catalog || !query.trim()) return null;
    const r = searchCatalog(catalog, query, { publishedOnly: true });
    return {
      titles: r.titles.filter((h) => matchesGenre(h.title) && matchesPublisher(h.title)),
      series: r.series.filter((h) => {
        const t = h.title;
        return (
          (!t || matchesGenre(t)) &&
          (!t || matchesPublisher(t)) &&
          (publisher === "all" || h.series.publisherId === publisher || matchesPublisher(t!))
        );
      }),
      issues: r.issues.filter((h) => {
        const t = h.title;
        return (
          (!t || matchesGenre(t)) &&
          (publisher === "all" ||
            h.series?.publisherId === publisher ||
            (!!t && matchesPublisher(t)))
        );
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, query, genre, publisher]);

  const filtered = useMemo(() => {
    if (results) return [];
    return published
      .filter(matchesGenre)
      .filter(matchesPublisher)
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [published, genre, publisher, results]);

  const open = (t: TitleDef) => {
    if (user) trackActivity(user.id, { eventType: "search", titleId: t.id });
    navigate(`/title/${t.slug}`);
  };

  const openIssue = (issue: IssueDef) => {
    if (!user) return navigate("/login");
    const sId = issue.seriesId;
    const series = catalog?.series.find((x) => x.id === sId);
    const title = series
      ? catalog!.titles.find((t) => t.id === series.titleId)
      : undefined;
    if (title) trackActivity(user.id, { eventType: "opened", titleId: title.id });
    navigate(`/read/${issue.id}`);
  };

  const hasQuery = query.trim().length > 0;
  const noHits =
    results &&
    results.titles.length === 0 &&
    results.series.length === 0 &&
    results.issues.length === 0;

  return (
    <div className="library-page">
      <Reveal>
        <div className="library-head">
          <div>
            <span className="sticker st-rose" style={{ transform: "rotate(-2deg)", marginBottom: 16 }}>
              Very convenient
            </span>
            <h1>
              The library<span style={{ color: "var(--accent)" }}>✳</span>
            </h1>
          </div>
          <Mascot variant="hero" className="library-mascot" />
          <Link to="/" className="back-link">
            <ArrowLeft size={15} /> Home
          </Link>
        </div>
      </Reveal>

      <Reveal delay={80}>
        <div className="library-controls">
          <div className="library-search">
            <Search size={18} />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                const next = new URLSearchParams(searchParams);
                if (e.target.value.trim()) next.set("q", e.target.value);
                else next.delete("q");
                setSearchParams(next, { replace: true });
              }}
              placeholder="Search titles, runs, issues, keywords… try “secret wars #3”"
              aria-label="Search the library"
            />
          </div>
          <div className="library-genres">
            <button
              className={`lib-genre ${genre === "all" ? "is-on" : ""}`}
              onClick={() => setGenre("all")}
            >
              All
            </button>
            {catalog?.genres.map((g) => (
              <button
                key={g.id}
                className={`lib-genre ${genre === g.id ? "is-on" : ""}`}
                onClick={() => setGenre(g.id)}
              >
                {g.name}
              </button>
            ))}
          </div>
          {publisherOptions.length > 0 && (
            <div className="library-genres library-publishers">
              <button
                className={`lib-genre ${publisher === "all" ? "is-on" : ""}`}
                onClick={() => setPublisher("all")}
              >
                <Building2 size={12} /> All publishers
              </button>
              {publisherOptions.map((p) => (
                <button
                  key={p.id}
                  className={`lib-genre ${publisher === p.id ? "is-on" : ""}`}
                  onClick={() => setPublisher(p.id)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </Reveal>

      {!catalog ? (
        <div className="page-loading">Loading the stacks</div>
      ) : hasQuery ? (
        noHits ? (
          <Reveal>
            <div className="lib-empty-state">
              <SearchX size={30} />
              <p>
                No titles, runs or issues match “{query}”. Try fewer words, a
                different year, or “#” plus an issue number.
              </p>
            </div>
          </Reveal>
        ) : (
          <div className="search-groups">
            {results!.titles.length > 0 && (
              <section className="title-block">
                <h2 className="title-block-title">Main titles</h2>
                <div className="home-grid">
                  {results!.titles.map(({ title }) => (
                    <TitleCard key={title.id} title={title} onOpen={() => open(title)} />
                  ))}
                </div>
              </section>
            )}
            {results!.series.length > 0 && (
              <section className="title-block">
                <h2 className="title-block-title">Publication runs</h2>
                <div className="search-hit-list">
                  {results!.series.map(({ series, title }) => (
                    <SearchSeriesRow
                      key={series.id}
                      series={series}
                      title={title}
                      onOpen={() => navigate(`/run/${series.id}`)}
                    />
                  ))}
                </div>
              </section>
            )}
            {results!.issues.length > 0 && catalog && (
              <section className="title-block">
                <h2 className="title-block-title">Issues</h2>
                <div className="issue-grid">
                  {results!.issues.map(({ issue }, idx) => (
                    <IssueCard
                      key={issue.id}
                      issue={issue}
                      catalog={catalog}
                      onOpen={() => openIssue(issue)}
                      delay={idx * 40}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )
      ) : filtered.length === 0 ? (
        <Reveal>
          <div className="lib-empty-state">
            <SearchX size={30} />
            {published.length === 0 ? (
              <>
                <p>
                  <strong>Nothing here yet.</strong> No titles have been published
                  to ZORVA yet. Your own comics are very welcome, though:
                </p>
                <OpenLocalButton label="Open a comic from your device" />
              </>
            ) : (
              <p>No titles match those filters. Try clearing a genre or publisher.</p>
            )}
          </div>
        </Reveal>
      ) : (
        <div className="home-grid">
          {filtered.map((t) => (
            <TitleCard key={t.id} title={t} onOpen={() => open(t)} />
          ))}
        </div>
      )}

      <Reveal>
        <div
          className="shelf-empty"
          style={{ marginTop: 44, padding: "36px 28px" }}
        >
          <h2 style={{ fontSize: "clamp(1.3rem,2.6vw,1.9rem)" }}>
            Got a comic <span className="serif-it">of your own?</span>
          </h2>
          <p style={{ margin: 0 }}>
            PDF, CBZ or CBR — it opens instantly in the book reader and never
            leaves your device.
          </p>
          <OpenLocalButton className="btn-pill ghost" label="Open a comic file" />
        </div>
      </Reveal>
    </div>
  );
}

function SearchSeriesRow({
  series,
  title,
  onOpen,
}: {
  series: SeriesDef;
  title: TitleDef | null;
  onOpen: () => void;
}) {
  const years = series.startYear
    ? `${series.startYear}${series.endYear ? `–${series.endYear}` : ""}`
    : "";
  return (
    <button className="search-hit" onClick={onOpen}>
      <span className="search-hit-cover">
        <CoverImage titleId={series.coverAssetId} name={series.name} small />
      </span>
      <span className="search-hit-body">
        <span className="search-hit-title">{series.name}</span>
        <span className="search-hit-sub">
          {[title?.name, years, series.format].filter(Boolean).join(" · ")}
        </span>
        {series.description && <span className="search-hit-desc">{series.description}</span>}
      </span>
    </button>
  );
}

/** Genre landing page. */
export function GenrePage() {
  const { genreId } = useParams();
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);
  const genre = catalog?.genres.find((g) => g.id === genreId);
  const titles = (catalog?.titles || []).filter(
    (t) => t.status === "published" && t.genreIds.includes(genreId || "")
  );
  return (
    <div className="library-page">
      <Reveal>
        <div className="library-head">
          <div>
            <span className="sticker st-sky" style={{ transform: "rotate(2deg)", marginBottom: 16 }}>
              Genre shelf
            </span>
            <h1>{genre?.name || "Genre"}</h1>
          </div>
          <Link to="/" className="back-link">
            <ArrowLeft size={15} /> Home
          </Link>
        </div>
      </Reveal>
      <p className="library-sub">
        {titles.length} title{titles.length === 1 ? "" : "s"} in this genre.
      </p>
      {titles.length === 0 ? (
        <div className="lib-empty-state" style={{ marginTop: 30 }}>
          <p>
            <strong>Quiet shelf.</strong> Nothing published in {genre?.name || "this genre"} yet.
            Check back soon — or open one of your own comics.
          </p>
          <OpenLocalButton label="Open a comic file" />
        </div>
      ) : (
        <div className="home-grid" style={{ marginTop: 30 }}>
          {titles.map((t) => (
            <TitleCard key={t.id} title={t} onOpen={() => navigate(`/title/${t.slug}`)} />
          ))}
        </div>
      )}
    </div>
  );
}

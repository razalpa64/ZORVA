import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Search, SearchX } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { Catalog, getCatalog, trackActivity } from "../lib/data";
import type { TitleDef } from "../lib/store";
import { TitleCard } from "./Home";
import Reveal from "../components/Reveal";
import OpenLocalButton from "../components/OpenLocalButton";

export default function Library() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState<string>("all");
  const navigate = useNavigate();
  const { user } = useAuth();

  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);

  const published = useMemo(
    () => (catalog?.titles || []).filter((t) => t.status === "published"),
    [catalog]
  );

  const filtered = useMemo(() => {
    return published
      .filter((t) => genre === "all" || t.genreIds.includes(genre))
      .filter((t) => {
        if (!query.trim()) return true;
        const q = query.toLowerCase();
        return (
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [published, query, genre]);

  const open = (t: TitleDef) => {
    if (user) trackActivity(user.id, { eventType: "search", titleId: t.id });
    navigate(`/title/${t.slug}`);
  };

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
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles…"
              aria-label="Search titles"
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
        </div>
      </Reveal>

      {!catalog ? (
        <div className="page-loading">Loading the stacks</div>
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
              <p>No titles match that search. Try another word — or another craving.</p>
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

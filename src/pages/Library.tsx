import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Search, ArrowLeft, SlidersHorizontal } from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import {
  Catalog,
  getCatalog,
  trackActivity,
} from "../lib/data";
import type { TitleDef } from "../lib/store";
import { TitleCard } from "./Home";

export default function Library() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState<string>("all");
  const navigate = useNavigate();
  const { user } = useAuth();

  useEffect(() => {
    getCatalog().then(setCatalog);
  }, []);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    return catalog.titles
      .filter((t) => t.status === "published")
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
  }, [catalog, query, genre]);

  const open = (t: TitleDef) => {
    if (user) trackActivity(user.id, { eventType: "search", titleId: t.id });
    navigate(`/title/${t.slug}`);
  };

  return (
    <div className="library-page">
      <div className="library-head">
        <h1 className="display">Library</h1>
        <Link to="/" className="back-link">
          <ArrowLeft size={15} /> Home
        </Link>
      </div>

      <div className="library-controls">
        <div className="library-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles…"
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

      {filtered.length === 0 ? (
        <div className="lib-empty-state">
          <SlidersHorizontal size={28} />
          <p>No titles match your search.</p>
        </div>
      ) : (
        <div className="home-grid">
          {filtered.map((t) => (
            <TitleCard key={t.id} title={t} onOpen={() => open(t)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Genre landing page. */
export function GenrePage() {
  const { genreId } = useParams();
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
      <div className="library-head">
        <h1 className="display">{genre?.name || "Genre"}</h1>
        <Link to="/" className="back-link">
          <ArrowLeft size={15} /> Home
        </Link>
      </div>
      <p className="library-sub">{titles.length} title{titles.length === 1 ? "" : "s"} in this genre.</p>
      <div className="home-grid">
        {titles.map((t) => (
          <TitleCard key={t.id} title={t} onOpen={() => (window.location.href = `/title/${t.slug}`)} />
        ))}
      </div>
    </div>
  );
}

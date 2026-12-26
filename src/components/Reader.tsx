import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  X,
  List,
  SlidersHorizontal,
  Star,
  Maximize,
  Minimize,
  EyeOff,
  Eye,
} from "lucide-react";
import { PageCache, sampleAspect } from "../lib/pageCache";
import { getProgress, setProgress, addBookmark, removeBookmark, getBookmarks, Bookmark } from "../lib/storage";
import { totalSpreads } from "../lib/spread";
import BookCanvas, { type BookCanvasHandle } from "./BookCanvas";
import SinglePageMode from "./SinglePageMode";
import ScrollMode from "./ScrollMode";
import ProgressBar from "./ProgressBar";
import SettingsPanel from "./SettingsPanel";
import PageGrid from "./PageGrid";

export type ReadingMode = "book" | "single" | "scroll" | "minimal";
export type Quality = "realistic" | "balanced" | "instant";
export type Dir = "ltr" | "rtl";

export interface ReaderProps {
  id: string;
  pageCache: PageCache;
  pageCount: number;
  title: string;
  initialSpread: number;
  onClose: () => void;
}

const PAPER_THEMES: Record<string, string> = {
  ivory: "#efe7d8",
  charcoal: "#15130f",
  black: "#000000",
  neutral: "#e7e2d8",
};

export default function Reader(props: ReaderProps) {
  const { id, pageCache, pageCount, title, initialSpread, onClose } = props;

  // Phones start in single-page mode (never force a tiny spread onto a
  // narrow screen); anyone can still switch to Book in settings.
  const [mode, setMode] = useState<ReadingMode>(() =>
    typeof window !== "undefined" && window.innerWidth < 640 ? "single" : "book"
  );
  // Respect the OS reduced-motion preference by defaulting to instant turns.
  const [quality, setQuality] = useState<Quality>(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "realistic"
  );
  const [dir, setDir] = useState<Dir>("ltr");
  const [bg, setBg] = useState<"ivory" | "charcoal" | "black" | "neutral">("charcoal");
  const [k, setK] = useState(Math.min(initialSpread, Math.max(0, totalSpreads(pageCount) - 1)));
  const [page, setPage] = useState(0);
  const [showUI, setShowUI] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [active, setActive] = useState(true);
  const hideTimer = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<BookCanvasHandle>(null);
  const [uiHidden, setUiHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await shellRef.current?.requestFullscreen();
      }
    } catch {
      /* fullscreen unavailable (iframe perms etc.) — reading continues */
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUiHidden(false);
    };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // load preferences + progress + bookmarks
  useEffect(() => {
    (async () => {
      const p = await getProgress(id);
      if (p) {
        setDir(p.dir);
      }
      setBookmarks(await getBookmarks(id));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const paper = PAPER_THEMES[bg];

  const showControls = useCallback(() => {
    setShowUI(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (mode === "minimal") setShowUI(false);
    }, 2600);
  }, [mode]);

  useEffect(() => {
    showControls();
  }, [showControls]);

  // persist progress (debounced via a small trailing effect)
  useEffect(() => {
    const t = window.setTimeout(() => {
      setProgress(id, { mode, spreadIndex: k, page: page, dir, ts: Date.now() });
    }, 500);
    return () => window.clearTimeout(t);
  }, [k, page, mode, dir, id]);

  const onProgress = useCallback(
    (p: number) => {
      setPage(p);
    },
    []
  );

  // aspect ratio for the book
  const [ar, setAr] = useState<number>(0.6667);
  useEffect(() => {
    sampleAspect(pageCache, pageCount).then(setAr);
  }, [pageCache, pageCount]);

  const toggleFav = useCallback(
    async (pageIdx: number, e: React.MouseEvent) => {
      e.stopPropagation();
      const existing = bookmarks.find((b) => b.page === pageIdx);
      if (existing) {
        const list = await removeBookmark(id, existing.createdAt);
        setBookmarks(list);
      } else {
        const list = await addBookmark(id, {
          page: pageIdx,
          title: `Page ${pageIdx + 1}`,
          createdAt: Date.now(),
        });
        setBookmarks(list);
      }
    },
    [bookmarks, id]
  );

  const themeStyle = {
    background: bg === "charcoal" || bg === "black" ? `var(--color-char)` : bg === "neutral" ? "#e7e2d8" : "#efe7d8",
    color: bg === "charcoal" || bg === "black" ? "#efe7d8" : "#1c1a17",
  };

  const topBar = (
    <div className={`reader-bar ${showUI && !uiHidden ? "is-visible" : ""}`}>
      <button className="rb-icon" onClick={onClose} aria-label="Close reader">
        <X size={18} />
      </button>
      <div className="rb-title">
        <span className="rb-title-main">{title}</span>
        <span className="rb-title-sub">
          {mode === "book" ? `Spread ${k + 1} / ${totalSpreads(pageCount)}` : `Page ${page + 1} / ${pageCount}`}
        </span>
      </div>
      <div className="rb-actions">
        <button
          className="rb-icon"
          onClick={() => setUiHidden(true)}
          aria-label="Hide controls (tap centre of page to bring them back)"
          title="Hide controls"
        >
          <EyeOff size={18} />
        </button>
        <button
          className={`rb-icon ${isFullscreen ? "is-active" : ""}`}
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
          title={isFullscreen ? "Exit full screen" : "Full screen"}
        >
          {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
        <button className="rb-icon" onClick={() => setShowGrid(true)} aria-label="Page navigator">
          <List size={18} />
        </button>
        <button className="rb-icon" onClick={() => setShowSettings(true)} aria-label="Settings">
          <SlidersHorizontal size={18} />
        </button>
      </div>
    </div>
  );

  const nav = (
    <div className={`reader-nav ${showUI && !uiHidden ? "is-visible" : ""}`}>
      <button
        className="rb-nav"
        onClick={() => {
          if (mode === "book" || mode === "minimal") bookRef.current?.turn(false);
          else setPage((p) => Math.max(0, p - 1));
        }}
        aria-label="Previous"
      >
        <ChevronLeft size={26} />
      </button>
      <ProgressBar
        value={mode === "book" ? k + 1 : page + 1}
        max={mode === "book" ? totalSpreads(pageCount) : pageCount}
      />
      <button
        className="rb-nav"
        onClick={() => {
          if (mode === "book" || mode === "minimal") bookRef.current?.turn(true);
          else setPage((p) => Math.min(pageCount - 1, p + 1));
        }}
        aria-label="Next"
      >
        <ChevronRight size={26} />
      </button>
    </div>
  );

  return (
    <div
      ref={shellRef}
      className={`reader-shell ${uiHidden ? "ui-hidden" : ""}`}
      style={themeStyle}
      data-theme={bg}
      onMouseMove={(e) => {
        showControls();
        // Moving the mouse to the very top edge reveals hidden chrome.
        if (uiHidden && e.clientY < 72) setUiHidden(false);
      }}
      onClick={showControls}
      onPointerDown={showControls}
    >
      {topBar}

      <div className="reader-stage" style={{ position: "relative" }}>
          {mode === "book" || mode === "minimal" ? (
            <BookCanvas
              ref={bookRef}
              key={mode}
              onCenterTap={() => setUiHidden((h) => !h)}
              pageCache={pageCache}
              pageCount={pageCount}
              k={k}
              setK={setK}
              dir={dir}
              paper={paper}
              quality={quality === "instant" ? "balanced" : quality}
              instant={quality === "instant"}
              ar={ar}
              onProgress={onProgress}
              onRequestPrefetch={(indices) => pageCache.prefetch(indices)}
            />
          ) : null}

        {mode === "single" && (
          <SinglePageMode
            pageCache={pageCache}
            pageCount={pageCount}
            page={page}
            setPage={setPage}
            dir={dir}
            paper={paper}
            bg={bg}
            quality={quality}
            onProgress={(p) => setPage(p)}
          />
        )}

        {mode === "scroll" && (
          <ScrollMode pageCache={pageCache} pageCount={pageCount} paper={paper} dir={dir} bg={bg} />
        )}

        {/* page bookmark button in book/single modes */}
        {(mode === "book" || mode === "single") && showUI && !uiHidden && (
          <button
            className="reader-bm"
            onClick={(e) => toggleFav(mode === "book" ? k * 2 : page, e)}
            aria-label="Bookmark this page"
          >
            <Star size={16} className={bookmarks.length ? "is-on" : ""} />
          </button>
        )}
      </div>

      {nav}

      {uiHidden && (
        <button
          className="reader-show-btn"
          onClick={() => setUiHidden(false)}
          aria-label="Show controls"
        >
          <Eye size={15} /> Show controls
        </button>
      )}

      {showSettings && (
        <SettingsPanel
          mode={mode}
          setMode={setMode}
          quality={quality}
          setQuality={setQuality}
          dir={dir}
          setDir={setDir}
          bg={bg}
          setBg={setBg}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showGrid && (
        <PageGrid
          pageCache={pageCache}
          pageCount={pageCount}
          current={mode === "book" ? k : page}
          onPick={(idx) => {
            if (mode === "book") setK(Math.floor(idx / 2));
            else setPage(idx);
            setShowGrid(false);
          }}
          onClose={() => setShowGrid(false)}
        />
      )}
    </div>
  );
}

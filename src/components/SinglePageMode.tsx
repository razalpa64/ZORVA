import { useEffect, useRef, useState } from "react";
import { PageCache } from "../lib/pageCache";
import { drawPageArt } from "../lib/book";

interface Props {
  pageCache: PageCache;
  pageCount: number;
  page: number;
  setPage: (p: number) => void;
  dir: "ltr" | "rtl";
  paper: string;
  bg: "ivory" | "charcoal" | "black" | "neutral";
  quality: "realistic" | "balanced" | "instant";
  onProgress?: (p: number) => void;
}

/** Single page with a light crossfade; respects RTL navigation direction. */
export default function SinglePageMode(props: Props) {
  const { pageCache, pageCount, page, setPage, dir } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    (async () => {
      const p = await pageCache.ensure(page);
      if (cancelled || !p || !canvasRef.current || !wrapRef.current) return;
      const el = wrapRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const rect = el.getBoundingClientRect();
      const c = canvasRef.current;
      c.width = Math.round(rect.width * dpr);
      c.height = Math.round(rect.height * dpr);
      const ctx = c.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawPageArt(ctx, 0, 0, rect.width, rect.height, p, "#000000");
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [page, pageCache]);

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setPage(dir === "rtl" ? Math.max(0, page - 1) : Math.min(pageCount - 1, page + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPage(dir === "rtl" ? Math.min(pageCount - 1, page + 1) : Math.max(0, page - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPage, page, pageCount, dir]);

  const next = () => setPage(dir === "rtl" ? Math.max(0, page - 1) : Math.min(pageCount - 1, page + 1));
  const back = () => setPage(dir === "rtl" ? Math.min(pageCount - 1, page + 1) : Math.max(0, page - 1));

  return (
    <div
      className="single-stage"
      ref={wrapRef}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const rel = (e.clientX - r.left) / r.width;
        if (rel > 0.68) next();
        else if (rel < 0.32) back();
      }}
      style={{ touchAction: "pan-y" }}
    >
      <canvas ref={canvasRef} className="single-canvas" style={{ opacity: loaded ? 1 : 0 }} />
      {!loaded && <div className="single-loading">Decoding page…</div>}
      {/* tap zones for clarity on touch */}
      <div className="single-zone left" onClick={(e) => { e.stopPropagation(); back(); }} />
      <div className="single-zone right" onClick={(e) => { e.stopPropagation(); next(); }} />
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BLANK,
  drawBookFrame,
  FrameState,
  Layout,
  PageProvider,
  Quality,
  TurnState,
} from "../lib/book";
import { PageCache } from "../lib/pageCache";
import {
  clampSpread,
  getSpread,
  totalSpreads,
  turnPages,
} from "../lib/spread";

export interface BookCanvasProps {
  pageCache: PageCache;
  pageCount: number;
  /** spread index (0 = cover spread) */
  k: number;
  setK: (k: number) => void;
  dir: "ltr" | "rtl";
  paper: string;
  quality: Quality;
  /** when false, page-turn animation is skipped and the view jumps */
  instant: boolean;
  /** page aspect ratio (width / height) used to shape the book */
  ar: number;
  onProgress?: (page: number, spread: number) => void;
  onRequestPrefetch?: (indices: number[]) => void;
  onPreloadProgress?: (stage: "loaded" | "decoded", prog: number) => void;
  containerRef?: React.RefObject<HTMLDivElement>;
}

interface Drag {
  active: boolean;
  startX: number;
  startY: number;
  startTime: number;
  axis: "x" | "y" | null;
  progress: number;
}

const DRAG_SLOP = 6;

export default function BookCanvas(props: BookCanvasProps) {
  const {
    pageCache,
    pageCount,
    k,
    setK,
    dir,
    paper,
    quality,
    instant,
    ar,
    onProgress,
    onRequestPrefetch,
  } = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dprRef = useRef(1);
  const layoutRef = useRef<Layout | null>(null);
  const providerRef = useRef<PageProvider | null>(null);

  const [turn, setTurn] = useState<TurnState | null>(null);
  const [ready, setReady] = useState(false);
  const dragRef = useRef<Drag>({
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: null,
    progress: 0,
  });
  const rafRef = useRef<number | null>(null);
  const animKRef = useRef<number>(k);
  animKRef.current = k;

  /* -------------------------------------------------------------- provider */
  const buildProvider = useCallback((): PageProvider => {
    return (index) => {
      if (index === BLANK) return null;
      return pageCache.get(index);
    };
  }, [pageCache]);

  /* ------------------------------------------------------------- layout --- */
  const computeLayout = useCallback((): Layout => {
    const el = wrapRef.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    dprRef.current = dpr;
    const cssW = el.clientWidth;
    const cssH = el.clientHeight;

    // Stable book geometry derived from a single page aspect ratio.
    const rawAr = ar > 0 ? ar : 0.6667;
    const bookW = Math.min(cssW * 0.94, cssH * 1.02);
    const bookH = Math.min(
      cssH * 0.94,
      bookW / (2 * rawAr)
    );
    const usedW = Math.min(bookW, cssW * 0.94);
    const pageW = usedW / 2;
    const pageH = Math.min(bookH, usedW / (2 * rawAr));
    const realBookW = pageW * 2;
    const bookX = (cssW - realBookW) / 2;
    const bookY = (cssH - pageH) / 2;
    return {
      dpr,
      cssW,
      cssH,
      pageW,
      pageH,
      bookX,
      bookY,
    };
  }, [ar]);

  const applyLayout = useCallback(() => {
    const layout = computeLayout();
    layoutRef.current = layout;
    const c = canvasRef.current!;
    c.width = Math.round(layout.cssW * layout.dpr);
    c.height = Math.round(layout.cssH * layout.dpr);
    c.style.width = layout.cssW + "px";
    c.style.height = layout.cssH + "px";
    const ctx = c.getContext("2d")!;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    renderFrame();
  }, [computeLayout]);

  /* --------------------------------------------------------------- render */
  const renderFrame = useCallback(() => {
    const ctx = canvasRef.current?.getContext("2d");
    const layout = layoutRef.current;
    if (!ctx || !layout) return;
    const spread = getSpread(animKRef.current, pageCount, dir);
    // While a page is turning, the body underneath should show the pages that
    // the turning sheet is revealing/covering — not the target spread.
    const frame: FrameState = {
      layout,
      leftIndex: turn ? turn.underLeft : spread.L,
      rightIndex: turn ? turn.underRight : spread.R,
      turn: turn || undefined,
      paper,
      quality,
    };
    providerRef.current = providerRef.current ?? buildProvider();
    drawBookFrame(ctx, frame, providerRef.current);
  }, [buildProvider, dir, pageCount, paper, quality, turn]);

  /* -------------------------------------------------------- animation ---- */
  const animStart = useRef<{ from: number; to: number; t0: number; dur: number } | null>(null);

  const startTurn = useCallback(
    (forward: boolean) => {
      if (turn) return;
      if (instant) {
        const next = clampSpread(k + (forward ? 1 : -1), pageCount);
        if (next === k) return;
        animKRef.current = next;
        setK(next);
        return;
      }
      const info = turnPages(k, pageCount, dir, forward);
      if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1) return;
      if (info.front === BLANK || info.back === BLANK) {
        // near the very end / start with a blank — just jump cleanly
        animKRef.current = info.destK;
        setK(info.destK);
        return;
      }
      const st: TurnState = {
        side: info.side,
        p: 0,
        front: info.front,
        back: info.back,
        underLeft: info.underLeft,
        underRight: info.underRight,
      };
      setTurn(st);
      animStart.current = {
        from: 0,
        to: 1,
        t0: performance.now(),
        dur: 620,
      };
      // Commit the destination spread once mid-turn so the underlying page
      // flips to the next page underneath.
      window.setTimeout(() => {
        animKRef.current = info.destK;
        setK(info.destK);
      }, 240);
    },
    [instant, k, pageCount, dir, turn]
  );

  useEffect(() => {
    const tick = (t: number) => {
      const start = animStart.current;
      if (!start || !turn) {
        rafRef.current = requestAnimationFrame(tick);
        renderFrame();
        return;
      }
      const prog = Math.min(1, (t - start.t0) / start.dur);
      const eased = prog < 0.5 ? 4 * prog * prog * prog : 1 - Math.pow(-2 * prog + 2, 3) / 2;
      setTurn({ ...turn, p: eased });
      renderFrame();
      if (prog >= 1) {
        animStart.current = null;
        setTurn(null);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [turn, renderFrame]);

  /* ------------------------------------------------------------ decode ---- */
  const [pageError, setPageError] = useState<string | null>(null);

  const loadSpread = useCallback(
    async (target: number) => {
      const spread = getSpread(target, pageCount, dir);
      const want = [spread.L, spread.R].filter((i) => i !== BLANK);
      // prefetch neighbours
      const nb = getSpread(target + 1, pageCount, dir);
      const fwd = [nb.L, nb.R].filter((i) => i !== BLANK);
      const pb = getSpread(Math.max(0, target - 1), pageCount, dir);
      const back = [pb.L, pb.R].filter((i) => i !== BLANK);
      const all = [...want, ...fwd, ...back];
      const settled = await Promise.allSettled(
        all.map((i) => pageCache.ensure(i))
      );
      const wantFailed = want.some((idx) => {
        const pos = all.indexOf(idx);
        return pos >= 0 && settled[pos].status === "rejected";
      });
      setPageError(
        wantFailed
          ? "This page couldn't be decoded. The file may be corrupted or in an unsupported format."
          : null
      );
      renderFrame();
      onProgress?.(spread.R !== BLANK ? spread.R : spread.L, target);
      onRequestPrefetch?.(all);
    },
    [pageCache, pageCount, dir, renderFrame, onProgress, onRequestPrefetch]
  );

  useEffect(() => {
    setReady(false);
    let cancelled = false;
    (async () => {
      await loadSpread(k);
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [k, loadSpread]);

  /* -------------------------------------------------------------- resize */
  useEffect(() => {
    // Initial layout — without this the canvas never gets sized or drawn.
    applyLayout();
    const raf = requestAnimationFrame(() => applyLayout());
    const onResize = () => applyLayout();
    window.addEventListener("resize", onResize);
    const wrap = wrapRef.current;
    const ro =
      wrap && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => applyLayout())
        : null;
    ro?.observe(wrap!);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [applyLayout]);

  // Re-layout (and redraw) when the sampled aspect ratio arrives/changes.
  useEffect(() => {
    applyLayout();
  }, [ar, applyLayout]);

  useEffect(() => {
    providerRef.current = buildProvider();
    renderFrame();
  }, [buildProvider, renderFrame]);

  /* ------------------------------------------------------------- pointers */
  const onPointerDown = (e: React.PointerEvent) => {
    if (turn) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    dragRef.current = {
      active: true,
      startX: x,
      startY: y,
      startTime: performance.now(),
      axis: null,
      progress: 0,
    };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d.active) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const dx = x - d.startX;
    const dy = y - d.startY;
    if (!d.axis) {
      if (Math.abs(dx) > DRAG_SLOP || Math.abs(dy) > DRAG_SLOP) {
        d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
    }
    if (d.axis === "x") {
      const w = rect.width;
      const clamped = Math.max(-1, Math.min(1, dx / (w * 0.5)));
      d.progress = clamped;
      renderLiveDrag(clamped);
    }
  };

  const renderLiveDrag = (prog: number) => {
    const ctx = canvasRef.current?.getContext("2d");
    const layout = layoutRef.current;
    if (!ctx || !layout) return;
    const forward = prog > 0;
    const absP = Math.min(1, Math.abs(prog));
    // Lift amount: 0 = flat on origin, 1 = fully lifted.
    const info = forward
      ? turnPages(animKRef.current, pageCount, dir, true)
      : turnPages(animKRef.current, pageCount, dir, false);
    // The body underneath always shows the under-pages (same mapping as the
    // animated turn), so there is no visual pop between drag and rest.
    const frame: FrameState = {
      layout,
      leftIndex: info.underLeft,
      rightIndex: info.underRight,
      turn: {
        side: forward ? "right" : "left",
        p: absP,
        front: info.front,
        back: info.back,
        underLeft: info.underLeft,
        underRight: info.underRight,
      },
      paper,
      quality,
    };
    providerRef.current = providerRef.current ?? buildProvider();
    drawBookFrame(ctx, frame, providerRef.current);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d.active) return;
    d.active = false;
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const w = rect.width;
    const dx = x - d.startX;
    // tap (no real drag) — click to turn
    const moved = Math.abs(dx);
    if (moved < 12) {
      // tap: right side forward, left side back
      const rel = x / w;
      if (rel > 0.72) startTurn(true);
      else if (rel < 0.28) startTurn(false);
      renderFrame();
      return;
    }
    if (d.progress >= 0.35) startTurn(true);
    else if (d.progress <= -0.35) startTurn(false);
    else renderFrame();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        startTurn(dir === "rtl" ? false : true);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        startTurn(dir === "rtl" ? true : false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startTurn, dir]);

  return (
    <div ref={wrapRef} className="book-stage">
      <canvas
        ref={canvasRef}
        className="book-canvas"
        style={{ touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      {!ready && !pageError && <div className="book-loading">Opening book…</div>}
      {ready && pageError && (
        <div className="reader-error" role="alert">
          <p>{pageError}</p>
          <button
            className="reader-error-btn"
            onClick={() => {
              setReady(false);
              void loadSpread(k);
            }}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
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
  /** tap on the centre of the book (toggle reader chrome) */
  onCenterTap?: () => void;
}

export interface BookCanvasHandle {
  /** Animated turn in reading order (forward=true → next spread). */
  turn: (forward: boolean) => void;
}

interface Drag {
  active: boolean;
  startX: number;
  startY: number;
  startTime: number;
  axis: "x" | "y" | null;
  forward: boolean;
  progress: number;
}

const DRAG_SLOP = 8;

const BookCanvas = forwardRef<BookCanvasHandle, BookCanvasProps>(
  function BookCanvas(props, ref) {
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
      onCenterTap,
    } = props;

    const wrapRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const dprRef = useRef(1);
    const layoutRef = useRef<Layout | null>(null);
    const providerRef = useRef<PageProvider | null>(null);

    const [turn, setTurn] = useState<TurnState | null>(null);
    const [ready, setReady] = useState(false);
    const [pageError, setPageError] = useState<string | null>(null);
    const dragRef = useRef<Drag>({
      active: false,
      startX: 0,
      startY: 0,
      startTime: 0,
      axis: null,
      forward: true,
      progress: 0,
    });
    const rafRef = useRef<number | null>(null);
    const animKRef = useRef<number>(k);
    animKRef.current = k;
    const wheelAccRef = useRef<{ acc: number; last: number }>({ acc: 0, last: 0 });

    /* -------------------------------------------------------------- provider */
    const buildProvider = useCallback((): PageProvider => {
      return (index) => {
        if (index === BLANK) return null;
        return pageCache.get(index);
      };
    }, [pageCache]);

    /* --------------------------------------------------------------- layout */
    // Fit the two-page spread to ~98% of the stage on BOTH axes — the book
    // should fill the screen edge-to-edge, not float in a sea of black.
    const computeLayout = useCallback((): Layout => {
      const el = wrapRef.current!;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      dprRef.current = dpr;
      const cssW = Math.max(1, el.clientWidth);
      const cssH = Math.max(1, el.clientHeight);

      const rawAr = ar > 0 ? ar : 0.6667;
      const availW = cssW * 0.985;
      const availH = cssH * 0.985;
      const pageH = Math.min(availH, availW / (2 * rawAr));
      const pageW = pageH * rawAr;
      const bookX = (cssW - pageW * 2) / 2;
      const bookY = (cssH - pageH) / 2;
      return { dpr, cssW, cssH, pageW, pageH, bookX, bookY };
    }, [ar]);

    const applyLayout = useCallback(() => {
      if (!wrapRef.current || !canvasRef.current) return;
      const layout = computeLayout();
      layoutRef.current = layout;
      const c = canvasRef.current;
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

    /* ------------------------------------------------------------ animation */
    const animStart = useRef<{ from: number; to: number; t0: number; dur: number } | null>(null);

    const startTurn = useCallback(
      (forward: boolean) => {
        if (turn) return;
        const info = turnPages(k, pageCount, dir, forward);
        if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1) return;
        if (instant) {
          const next = clampSpread(info.destK, pageCount);
          if (next === k) return;
          animKRef.current = next;
          setK(next);
          return;
        }
        if (info.front === BLANK || info.back === BLANK) {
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
        window.setTimeout(() => {
          animKRef.current = info.destK;
          setK(info.destK);
        }, 240);
      },
      [instant, k, pageCount, dir, turn, setK]
    );

    // External controls (reader prev/next buttons) animate exactly like a
    // drag on the page itself — no more instant jump-cuts.
    useImperativeHandle(ref, () => ({
      turn: (forward: boolean) => startTurn(forward),
    }), [startTurn]);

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

    /* --------------------------------------------------------------- decode */
    const loadSpread = useCallback(
      async (target: number) => {
        const spread = getSpread(target, pageCount, dir);
        const want = [spread.L, spread.R].filter((i) => i !== BLANK);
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

    /* --------------------------------------------------------------- resize */
    useEffect(() => {
      applyLayout();
      const raf = requestAnimationFrame(() => applyLayout());
      const onResize = () => applyLayout();
      window.addEventListener("resize", onResize);
      const wrap = wrapRef.current;
      const ro =
        wrap && typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(() => applyLayout())
          : null;
      if (wrap) ro?.observe(wrap);
      return () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
        ro?.disconnect();
      };
    }, [applyLayout]);

    useEffect(() => {
      applyLayout();
    }, [ar, applyLayout]);

    useEffect(() => {
      providerRef.current = buildProvider();
      renderFrame();
    }, [buildProvider, renderFrame]);

    /* -------------------------------------------------------------- pointers */
    // Physical model: in LTR you grab a page and pull it LEFT to go forward
    // (toward the spine and over), pull RIGHT to go back. RTL mirrors this.
    const gestureForward = (dx: number) =>
      dir === "rtl" ? dx > 0 : dx < 0;

    const renderLiveDrag = (forward: boolean, p: number) => {
      const ctx = canvasRef.current?.getContext("2d");
      const layout = layoutRef.current;
      if (!ctx || !layout) return;
      const info = turnPages(animKRef.current, pageCount, dir, forward);
      if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1) {
        renderFrame();
        return;
      }
      const frame: FrameState = {
        layout,
        leftIndex: info.underLeft,
        rightIndex: info.underRight,
        turn: {
          side: info.side,
          p: Math.max(0, Math.min(1, p)),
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

    const onPointerDown = (e: React.PointerEvent) => {
      if (turn) return;
      const rect = canvasRef.current!.getBoundingClientRect();
      dragRef.current = {
        active: true,
        startX: e.clientX - rect.left,
        startY: e.clientY - rect.top,
        startTime: performance.now(),
        axis: null,
        forward: true,
        progress: 0,
      };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || turn) return;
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
        const pageW = layoutRef.current?.pageW || rect.width / 2;
        d.forward = gestureForward(dx);
        d.progress = Math.min(1, Math.abs(dx) / Math.max(1, pageW));
        renderLiveDrag(d.forward, d.progress);
      }
    };

    const onPointerUp = (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const dx = x - d.startX;
      const dt = Math.max(1, performance.now() - d.startTime);
      const moved = Math.abs(dx);

      // Tap (not a drag): sides turn pages, centre toggles the chrome.
      if (moved < 10 && dt < 500) {
        const rel = x / Math.max(1, rect.width);
        if (rel > 0.38 && rel < 0.62) {
          onCenterTap?.();
        } else {
          const forwardZone = dir === "rtl" ? rel < 0.5 : rel > 0.5;
          startTurn(forwardZone);
        }
        renderFrame();
        return;
      }

      // Drag release: commit past a threshold (or a fast flick), else snap back.
      const pageW = layoutRef.current?.pageW || rect.width / 2;
      const flick = Math.abs(dx) > 35 && Math.abs(dx) / dt > 0.45;
      if (d.axis === "x" && (Math.abs(dx) / Math.max(1, pageW) > 0.2 || flick)) {
        startTurn(d.forward);
      } else {
        renderFrame();
      }
    };

    const onWheel = (e: React.WheelEvent) => {
      if (turn) return;
      const now = performance.now();
      const acc = wheelAccRef.current;
      if (now - acc.last > 400) acc.acc = 0;
      acc.last = now;
      acc.acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(acc.acc) > 80) {
        const forward = acc.acc > 0;
        acc.acc = 0;
        startTurn(dir === "rtl" ? !forward : forward);
      }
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
          onWheel={onWheel}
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
);

export default BookCanvas;

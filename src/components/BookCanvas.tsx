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
  /** page the user grabbed: which side of the spine it started on */
  side: "left" | "right";
  /** fraction of pageW from the spine to the grab point (0..1) */
  grabU: number;
  /** smoothed turn progress 0..1 (angle fraction) */
  progress: number;
  /** recent (time, progress) samples for release velocity */
  samples: { t: number; p: number }[];
  turnStarted: boolean;
}

type EaseKind = "inout" | "out";

interface AnimState {
  from: number;
  to: number;
  t0: number;
  dur: number;
  destK: number;
  swapped: boolean;
  ease: EaseKind;
}

/** A full button-driven turn. Slower = paper, not cardboard. */
const FULL_TURN_MS = 1000;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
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

    const turnRef = useRef<TurnState | null>(null);
    const animRef = useRef<AnimState | null>(null);
    const [ready, setReady] = useState(false);
    const [pageError, setPageError] = useState<string | null>(null);
    const dragRef = useRef<Drag>({
      active: false,
      startX: 0,
      startY: 0,
      startTime: 0,
      axis: null,
      forward: true,
      side: "right",
      grabU: 1,
      progress: 0,
      samples: [],
      turnStarted: false,
    });
    const animKRef = useRef<number>(k);
    animKRef.current = k;
    const setKRef = useRef(setK);
    setKRef.current = setK;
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
      const turn = turnRef.current;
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
    }, [buildProvider, dir, pageCount, paper, quality]);
    const renderFrameRef = useRef(renderFrame);
    renderFrameRef.current = renderFrame;

    /* ------------------------------------------------------------ animation */
    // One animation model for every trigger (buttons, keys, wheel, tap,
    // drag-release): progress eases from its CURRENT value to the target.
    // A drag release therefore continues from wherever the page is — it
    // never snaps back to flat and restarts.
    const startTurnInternal = useCallback(
      (forward: boolean, fromP: number, ease: EaseKind) => {
        const info = turnPages(animKRef.current, pageCount, dir, forward);
        if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1)
          return false;
        turnRef.current = {
          side: info.side,
          p: fromP,
          front: info.front,
          back: info.back,
          underLeft: info.underLeft,
          underRight: info.underRight,
        };
        const dur =
          ease === "inout"
            ? FULL_TURN_MS
            : Math.max(240, FULL_TURN_MS * (1 - fromP));
        animRef.current = {
          from: fromP,
          to: 1,
          t0: performance.now(),
          dur,
          destK: info.destK,
          swapped: false,
          ease,
        };
        renderFrameRef.current();
        return true;
      },
      [pageCount, dir]
    );

    /** Settle a half-dragged page back flat, smoothly (no teleport). */
    const animateBack = useCallback((fromP: number) => {
      if (!turnRef.current) {
        renderFrameRef.current();
        return;
      }
      animRef.current = {
        from: fromP,
        to: 0,
        t0: performance.now(),
        dur: 150 + 350 * fromP,
        destK: -1,
        swapped: true,
        ease: "out",
      };
    }, []);

    const startTurn = useCallback(
      (forward: boolean) => {
        if (turnRef.current || dragRef.current.active) return;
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
        startTurnInternal(forward, 0, "inout");
      },
      [instant, k, pageCount, dir, setK, startTurnInternal]
    );

    // External controls (reader prev/next buttons) animate exactly like a
    // drag on the page itself — no more instant jump-cuts.
    useImperativeHandle(
      ref,
      () => ({
        turn: (forward: boolean) => startTurn(forward),
      }),
      [startTurn]
    );

    // Persistent rAF loop: advances any running animation and redraws.
    // Idle frames cost one ref check — no React state churn per frame.
    useEffect(() => {
      let raf = 0;
      const loop = (t: number) => {
        const a = animRef.current;
        const turn = turnRef.current;
        if (a && turn) {
          const pr = a.dur <= 0 ? 1 : Math.min(1, (t - a.t0) / a.dur);
          const e = a.ease === "inout" ? easeInOutCubic(pr) : easeOutCubic(pr);
          turn.p = a.from + (a.to - a.from) * e;
          // Swap the underlying spread once the sheet passes the spine.
          if (a.to === 1 && !a.swapped && turn.p >= 0.45) {
            a.swapped = true;
            animKRef.current = a.destK;
            setKRef.current(a.destK);
          }
          renderFrameRef.current();
          if (pr >= 1) {
            animRef.current = null;
            if (a.to === 1 && !a.swapped) {
              animKRef.current = a.destK;
              setKRef.current(a.destK);
            }
            turnRef.current = null;
            renderFrameRef.current();
          }
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(raf);
    }, []);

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
    // Physical drag model: you grab a page and the grabbed point stays
    // under the cursor. Progress comes from the cursor's angle around
    // the spine (not raw travel distance), is smoothed so the paper
    // feels weighty rather than jittery, and on release the turn either
    // continues from exactly that progress (throw/snap) or settles back
    // flat — never a restart-from-zero jump.
    const dragTargetP = (d: Drag, x: number) => {
      const layout = layoutRef.current;
      if (!layout) return 0;
      const spineX = layout.bookX + layout.pageW;
      // Floor the grab distance so grabbing near the spine doesn't make
      // the page hypersensitive to tiny mouse movements.
      const uEff = Math.max(0.45, d.grabU);
      const c =
        d.side === "right"
          ? (x - spineX) / (uEff * layout.pageW)
          : (spineX - x) / (uEff * layout.pageW);
      return Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI;
    };

    const onPointerDown = (e: React.PointerEvent) => {
      if (turnRef.current) return;
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      let side: "left" | "right" = "right";
      let grabU = 1;
      const layout = layoutRef.current;
      if (layout) {
        const spineX = layout.bookX + layout.pageW;
        side = x >= spineX ? "right" : "left";
        grabU = Math.max(
          0,
          Math.min(1, Math.abs(x - spineX) / Math.max(1, layout.pageW))
        );
      }
      // Grabbed the "next" page of reading order? Pulling it over turns
      // forward; pulling the other page turns back. Other drags = nothing.
      const forward = (side === "right") !== (dir === "rtl");
      dragRef.current = {
        active: true,
        startX: x,
        startY: y,
        startTime: performance.now(),
        axis: null,
        forward,
        side,
        grabU,
        progress: 0,
        samples: [],
        turnStarted: false,
      };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || animRef.current) return;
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
      if (d.axis !== "x") return;

      const info = turnPages(animKRef.current, pageCount, dir, d.forward);
      const valid =
        info.destK >= 0 && info.destK <= totalSpreads(pageCount) - 1;
      if (!valid) {
        turnRef.current = null;
        d.turnStarted = false;
        d.progress = 0;
        renderFrameRef.current();
        return;
      }

      const target = dragTargetP(d, x);
      // Weighty smoothing: the sheet chases the cursor, never jumps.
      d.progress += (target - d.progress) * 0.45;
      d.samples.push({ t: performance.now(), p: d.progress });
      if (d.samples.length > 6) d.samples.shift();

      if (!d.turnStarted) {
        turnRef.current = {
          side: info.side,
          p: d.progress,
          front: info.front,
          back: info.back,
          underLeft: info.underLeft,
          underRight: info.underRight,
        };
        d.turnStarted = true;
      }
      if (turnRef.current) turnRef.current.p = d.progress;
      renderFrameRef.current();
    };

    /** Release velocity in progress/sec, from recent drag samples. */
    const dragVelocity = (d: Drag) => {
      const s = d.samples;
      if (s.length < 2) return 0;
      const last = s[s.length - 1];
      let prev = s[0];
      for (let idx = s.length - 1; idx >= 0; idx--) {
        if (last.t - s[idx].t >= 60) {
          prev = s[idx];
          break;
        }
      }
      const dt = (last.t - prev.t) / 1000;
      return dt > 0.005 ? (last.p - prev.p) / dt : 0;
    };

    const endDrag = (allowCommit: boolean) => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      const vp = dragVelocity(d);
      const commit =
        allowCommit &&
        d.axis === "x" &&
        (d.progress > 0.2 ||
          d.progress > 0.92 ||
          (vp > 1.1 && d.progress > 0.04));
      if (commit) {
        const info = turnPages(animKRef.current, pageCount, dir, d.forward);
        if (instant || info.front === BLANK || info.back === BLANK) {
          turnRef.current = null;
          animKRef.current = info.destK;
          setKRef.current(info.destK);
          renderFrameRef.current();
        } else {
          // Continue from the grabbed position — the throw carries on.
          startTurnInternal(d.forward, d.progress, "out");
        }
      } else if (turnRef.current) {
        animateBack(d.progress);
      } else {
        renderFrameRef.current();
      }
    };

    const onPointerUp = (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d.active) return;
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const dx = x - d.startX;
      const dt = performance.now() - d.startTime;

      // Tap (not a drag): sides turn pages, centre toggles the chrome.
      if (Math.abs(dx) < 10 && dt < 500 && d.progress < 0.02) {
        d.active = false;
        const rel = x / Math.max(1, rect.width);
        if (rel > 0.38 && rel < 0.62) {
          onCenterTap?.();
        } else {
          const forwardZone = dir === "rtl" ? rel < 0.5 : rel > 0.5;
          startTurn(forwardZone);
        }
        renderFrameRef.current();
        return;
      }

      endDrag(true);
    };

    const onPointerCancel = () => endDrag(false);

    const onWheel = (e: React.WheelEvent) => {
      if (turnRef.current || dragRef.current.active) return;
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
          onPointerCancel={onPointerCancel}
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

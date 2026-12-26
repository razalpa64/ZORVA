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
  CurlSheetState,
  drawBookFrame,
  FrameState,
  Layout,
  PageProvider,
  Quality,
  TurnState,
} from "../lib/book";
import {
  PageRect,
  Pt,
  clampDragPoint,
  computeCurl,
  mirrorAcrossSpine,
} from "../lib/curl";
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
  /** anchor corner minus grab point: the corner rides at a fixed offset from the cursor */
  grabOffset: Pt;
  corner: Pt | null;
  rect: PageRect | null;
  smoothP: Pt | null;
  /** curl travel fraction 0..1 */
  progress: number;
  /** recent (time, fraction) samples for release velocity */
  samples: { t: number; f: number }[];
  turnStarted: boolean;
}

type EaseKind = "inout" | "out";

interface CurlAnim {
  from: Pt;
  to: Pt;
  t0: number;
  dur: number;
  destK: number;
  swapped: boolean;
  ease: EaseKind;
  arc: number;
}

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
    const curlRef = useRef<CurlSheetState | null>(null);
    const curlAnimRef = useRef<CurlAnim | null>(null);
    // Pointermove can fire far more often than the display refreshes;
    // drags only mark dirty and the rAF loop renders once per frame.
    const dragDirtyRef = useRef(false);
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
      grabOffset: { x: 0, y: 0 },
      corner: null,
      rect: null,
      smoothP: null,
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
      const curl = curlRef.current;
      const before = animKRef.current <= 0 ? 0 : 2 * animKRef.current - 1;
      const lastIdx = Math.max(spread.L, spread.R);
      const after = Math.max(0, pageCount - 1 - lastIdx);
      const frame: FrameState = {
        layout,
        leftIndex: curl ? curl.underLeft : turn ? turn.underLeft : spread.L,
        rightIndex: curl
          ? curl.underRight
          : turn
            ? turn.underRight
            : spread.R,
        turn: curl ? undefined : turn || undefined,
        curlSheet: curl || undefined,
        stacks:
          dir === "ltr"
            ? { left: before, right: after }
            : { left: after, right: before },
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

    /* ------------------------------------------------- curl (realistic) */
    const pageRectFor = useCallback(
      (side: "left" | "right"): PageRect | null => {
        const L = layoutRef.current;
        if (!L) return null;
        const spineX = L.bookX + L.pageW;
        return side === "right"
          ? { x: spineX, y: L.bookY, w: L.pageW, h: L.pageH, spineX, side }
          : { x: L.bookX, y: L.bookY, w: L.pageW, h: L.pageH, spineX, side };
      },
      []
    );

    const cornerFor = (rect: PageRect, bottom: boolean): Pt => ({
      x: rect.side === "right" ? rect.x + rect.w : rect.x,
      y: bottom ? rect.y + rect.h : rect.y,
    });

    const startCurlAnim = useCallback(
      (fromP: Pt, toP: Pt, ease: EaseKind, dur: number, destK: number, arc: number) => {
        curlAnimRef.current = {
          from: { x: fromP.x, y: fromP.y },
          to: { x: toP.x, y: toP.y },
          t0: performance.now(),
          dur: Math.max(60, dur),
          destK,
          swapped: destK < 0,
          ease,
          arc,
        };
      },
      []
    );

    const startCurlTurn = useCallback(
      (forward: boolean, fromP?: Pt, ease: EaseKind = "inout") => {
        const info = turnPages(animKRef.current, pageCount, dir, forward);
        if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1)
          return false;
        const rect = pageRectFor(info.side);
        if (!rect) return false;
        const corner = cornerFor(rect, true);
        const target = mirrorAcrossSpine(rect, corner);
        const from = fromP ?? corner;
        curlRef.current = {
          geom: computeCurl(rect, corner, from),
          front: info.front,
          back: info.back,
          side: info.side,
          rect,
          underLeft: info.underLeft,
          underRight: info.underRight,
        };
        const total = Math.max(
          1,
          Math.hypot(target.x - corner.x, target.y - corner.y)
        );
        const travelled = Math.hypot(from.x - corner.x, from.y - corner.y);
        const remain = Math.max(0, 1 - travelled / total);
        const dur =
          ease === "inout"
            ? FULL_TURN_MS
            : Math.min(680, Math.max(190, 680 * remain));
        startCurlAnim(from, target, ease, dur, info.destK, ease === "inout" ? rect.h * 0.045 : 0);
        renderFrameRef.current();
        return true;
      },
      [pageCount, dir, pageRectFor, startCurlAnim]
    );

    const startTurn = useCallback(
      (forward: boolean) => {
        if (
          turnRef.current ||
          curlRef.current ||
          curlAnimRef.current ||
          dragRef.current.active
        )
          return;
        const info = turnPages(k, pageCount, dir, forward);
        if (info.destK < 0 || info.destK > totalSpreads(pageCount) - 1) return;
        if (instant) {
          const next = clampSpread(info.destK, pageCount);
          if (next === k) return;
          animKRef.current = next;
          setK(next);
          return;
        }
        if (quality === "realistic") {
          startCurlTurn(forward);
          return;
        }
        if (info.front === BLANK || info.back === BLANK) {
          animKRef.current = info.destK;
          setK(info.destK);
          return;
        }
        startTurnInternal(forward, 0, "inout");
      },
      [instant, k, pageCount, dir, setK, quality, startTurnInternal, startCurlTurn]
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
        if (dragDirtyRef.current) {
          dragDirtyRef.current = false;
          renderFrameRef.current();
        }
        const ca = curlAnimRef.current;
        const cs = curlRef.current;
        if (ca && cs) {
          const cpr = ca.dur <= 0 ? 1 : Math.min(1, (t - ca.t0) / ca.dur);
          const ce = ca.ease === "inout" ? easeInOutCubic(cpr) : easeOutCubic(cpr);
          const P: Pt = {
            x: ca.from.x + (ca.to.x - ca.from.x) * ce,
            y:
              ca.from.y +
              (ca.to.y - ca.from.y) * ce -
              Math.sin(Math.PI * ce) * ca.arc,
          };
          cs.geom = computeCurl(cs.rect, cs.geom.corner, P);
          if (!ca.swapped && cs.geom.frac >= 0.5) {
            ca.swapped = true;
            if (ca.destK >= 0) {
              animKRef.current = ca.destK;
              setKRef.current(ca.destK);
            }
          }
          renderFrameRef.current();
          if (cpr >= 1) {
            curlAnimRef.current = null;
            if (ca.destK >= 0 && !ca.swapped) {
              animKRef.current = ca.destK;
              setKRef.current(ca.destK);
            }
            curlRef.current = null;
            renderFrameRef.current();
          }
        }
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
    // Curl drag model: grab any point of a page; its nearest outer corner
    // becomes the anchor and rides at a fixed offset from the cursor, so
    // the sheet peels from exactly where you took hold. The crease,
    // artwork deformation, reverse face and cast shadow all derive from
    // the drag point each frame (src/lib/curl.ts). Release past the
    // threshold (or with enough flick velocity) and the throw completes
    // from the current position; release early and the sheet settles
    // back flat — no restarts, no teleports.
    const onPointerDown = (e: React.PointerEvent) => {
      if (turnRef.current || curlRef.current || curlAnimRef.current) return;
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const layout = layoutRef.current;
      const spineX = layout ? layout.bookX + layout.pageW : rect.width / 2;
      const side: "left" | "right" = x >= spineX ? "right" : "left";
      const pRect = pageRectFor(side);
      const bottom = layout
        ? y >= layout.bookY + layout.pageH / 2
        : y >= rect.height / 2;
      const corner = pRect ? cornerFor(pRect, bottom) : null;
      // Grabbed the "next" page of reading order? Pulling it over turns
      // forward; pulling the other page turns back.
      const forward = (side === "right") !== (dir === "rtl");
      dragRef.current = {
        active: true,
        startX: x,
        startY: y,
        startTime: performance.now(),
        axis: null,
        forward,
        side,
        grabOffset: corner
          ? { x: corner.x - x, y: corner.y - y }
          : { x: 0, y: 0 },
        corner,
        rect: pRect,
        smoothP: null,
        progress: 0,
        samples: [],
        turnStarted: false,
      };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || animRef.current || curlAnimRef.current) return;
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
      if (d.axis !== "x" || !d.rect || !d.corner) return;

      const info = turnPages(animKRef.current, pageCount, dir, d.forward);
      const valid =
        info.destK >= 0 && info.destK <= totalSpreads(pageCount) - 1;
      if (!valid) {
        curlRef.current = null;
        d.turnStarted = false;
        d.progress = 0;
        d.smoothP = null;
        dragDirtyRef.current = true;
        return;
      }

      const rawP: Pt = { x: x + d.grabOffset.x, y: y + d.grabOffset.y };
      const clamped = clampDragPoint(d.rect, d.corner, rawP);
      if (!d.smoothP) {
        d.smoothP = clamped;
      } else {
        // Slight smoothing: the sheet chases the hand without jitter.
        d.smoothP = {
          x: d.smoothP.x + (clamped.x - d.smoothP.x) * 0.55,
          y: d.smoothP.y + (clamped.y - d.smoothP.y) * 0.55,
        };
      }

      const geom = computeCurl(d.rect, d.corner, d.smoothP);
      d.progress = geom.frac;
      d.samples.push({ t: performance.now(), f: geom.frac });
      if (d.samples.length > 6) d.samples.shift();

      if (!d.turnStarted) {
        curlRef.current = {
          geom,
          front: info.front,
          back: info.back,
          side: info.side,
          rect: d.rect,
          underLeft: info.underLeft,
          underRight: info.underRight,
        };
        d.turnStarted = true;
      } else if (curlRef.current) {
        curlRef.current.geom = geom;
      }
      dragDirtyRef.current = true;
    };

    /** Release velocity in fraction/sec, from recent drag samples. */
    const dragVelocity = (d: Drag) => {
      const smp = d.samples;
      if (smp.length < 2) return 0;
      const last = smp[smp.length - 1];
      let prev = smp[0];
      for (let idx = smp.length - 1; idx >= 0; idx--) {
        if (last.t - smp[idx].t >= 60) {
          prev = smp[idx];
          break;
        }
      }
      const dt = (last.t - prev.t) / 1000;
      return dt > 0.005 ? (last.f - prev.f) / dt : 0;
    };

    const endDrag = (allowCommit: boolean) => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      const vf = dragVelocity(d);
      const f = d.progress;
      const commit =
        allowCommit &&
        d.axis === "x" &&
        (f > 0.35 || f > 0.85 || (vf > 1.2 && f > 0.08));
      const cs = curlRef.current;
      if (commit && cs && d.smoothP) {
        const info = turnPages(animKRef.current, pageCount, dir, d.forward);
        if (instant) {
          curlRef.current = null;
          animKRef.current = info.destK;
          setKRef.current(info.destK);
          renderFrameRef.current();
        } else {
          const target = mirrorAcrossSpine(cs.rect, cs.geom.corner);
          startCurlAnim(
            d.smoothP,
            target,
            "out",
            Math.min(680, Math.max(190, 680 * (1 - f))),
            info.destK,
            0
          );
        }
      } else if (commit && !cs) {
        startTurn(d.forward);
      } else if (cs && d.smoothP) {
        // Settle back flat to the anchor corner — smoothly, in place.
        startCurlAnim(
          d.smoothP,
          cs.geom.corner,
          "out",
          Math.min(520, Math.max(140, 140 + 380 * f)),
          -1,
          0
        );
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
      if (
        turnRef.current ||
        curlRef.current ||
        curlAnimRef.current ||
        dragRef.current.active
      )
        return;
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

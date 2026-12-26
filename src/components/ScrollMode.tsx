import { useEffect, useRef, useState } from "react";
import { PageCache } from "../lib/pageCache";
import { drawPageArt } from "../lib/book";

interface Props {
  pageCache: PageCache;
  pageCount: number;
  paper: string;
  dir: "ltr" | "rtl";
  bg: "ivory" | "charcoal" | "black" | "neutral";
}

/** Continuous vertical scroll — ideal for long comics and webtoons. */
export default function ScrollMode(props: Props) {
  const { pageCache, pageCount, paper } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const [dimensions, setDimensions] = useState<{ w: number; h: number; ar: number } | null>(null);

  // Compute a consistent canvas size from the first available page.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const p = await pageCache.ensure(0);
      if (cancelled || !p || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      setDimensions({
        w: Math.round(rect.width),
        h: Math.round((rect.width * p.height) / p.width),
        ar: p.width / p.height,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [pageCache]);

  // Render visible canvases via IntersectionObserver for lazy loading.
  useEffect(() => {
    if (!dimensions) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const idx = Number((e.target as HTMLElement).dataset.idx);
          if (e.isIntersecting) {
            const req = pageCache.ensure(idx);
            if (req) req.then((p) => {
              const c = canvasRefs.current[idx];
              if (!p || !c) return;
              const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
              c.width = Math.round(dimensions.w * dpr);
              c.height = Math.round(dimensions.h * dpr);
              const ctx = c.getContext("2d")!;
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              drawPageArt(ctx, 0, 0, dimensions.w, dimensions.h, p, paper);
            });
          }
        }
      },
      { root: containerRef.current || undefined, rootMargin: "400px" }
    );
    canvasRefs.current.forEach((c) => c && obs.observe(c));
    return () => obs.disconnect();
  }, [dimensions, pageCache, paper]);

  const bgColor =
    props.bg === "charcoal" || props.bg === "black" ? "var(--color-char)" : props.bg === "neutral" ? "#e7e2d8" : "#efe7d8";

  return (
    <div className="scroll-stage" ref={containerRef} style={{ background: bgColor, color: "#1c1a17" }}>
      {Array.from({ length: pageCount }).map((_, i) => (
        <div key={i} style={{ width: dimensions ? dimensions.w : "100%", margin: "0 auto", display: "flex", justifyContent: "center" }}>
          <canvas
            ref={(el) => (canvasRefs.current[i] = el)}
            data-idx={i}
            style={{ width: dimensions ? dimensions.w : "100%", height: dimensions ? dimensions.h : "60vh", margin: "8px 0" }}
          />
        </div>
      ))}
    </div>
  );
}

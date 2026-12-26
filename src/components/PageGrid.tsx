import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { PageCache } from "../lib/pageCache";

interface Props {
  pageCache: PageCache;
  pageCount: number;
  current: number;
  onPick: (idx: number) => void;
  onClose: () => void;
}

/** Thumbnail grid for jumping to any page. Decodes lazily per tile. */
export default function PageGrid(props: Props) {
  const { pageCache, pageCount, current, onPick, onClose } = props;
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const tiles = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".pagegrid-scroll") || undefined;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const idx = Number((e.target as HTMLElement).dataset.idx);
          if (e.isIntersecting) {
            const req = pageCache.ensure(idx);
            if (req) req.then((p) => {
              if (!p) return;
              const maxW = 160;
              const scale = Math.min(1, maxW / p.width);
              const w = Math.max(1, Math.round(p.width * scale));
              const h = Math.max(1, Math.round(p.height * scale));
              const c = document.createElement("canvas");
              c.width = w;
              c.height = h;
              const ctx = c.getContext("2d")!;
              const ar = p.width / p.height;
              const rectAr = w / h;
              let dw = w;
              let dh = h;
              if (ar > rectAr) dh = w / ar;
              else dw = h * ar;
              ctx.drawImage(p.canvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
              setThumbs((t) => ({ ...t, [idx]: c.toDataURL("image/jpeg", 0.6) }));
            });
          }
        }
      },
      { root, rootMargin: "200px" }
    );
    tiles.current.forEach((el) => el && obs.observe(el));
    return () => obs.disconnect();
  }, [pageCache]);

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div className="pagegrid-panel" onClick={(e) => e.stopPropagation()}>
        <header className="settings-head">
          <span className="settings-title">Pages</span>
          <button className="rb-icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="pagegrid-scroll">
          <div className="pagegrid-grid">
            {Array.from({ length: pageCount }).map((_, i) => (
              <button
                key={i}
                data-idx={i}
                ref={(el) => (tiles.current[i] = el)}
                className={`pg-tile ${i === current ? "is-on" : ""}`}
                onClick={() => onPick(i)}
              >
                {thumbs[i] ? (
                  <img src={thumbs[i]} alt={`Page ${i + 1}`} />
                ) : (
                  <span className="pg-pending" />
                )}
                <span className="pg-num">{i + 1}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

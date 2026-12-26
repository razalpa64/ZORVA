import { ComicDocument, DecodedPage } from "./comicSource";

/**
 * Decodes and caches pages lazily. The book engine only ever asks for the
 * currently visible spread plus its neighbours, so a 400-page comic never
 * decodes everything at once.
 */
/**
 * Decodes and caches pages lazily. The book engine only ever asks for the
 * currently visible spread plus its neighbours, so a 400-page comic never
 * decodes everything at once.
 *
 * The cache is LRU-bounded (MAX_PAGES): holding every decoded page of a
 * long comic would exhaust memory (a 1600x2200 canvas is ~14 MB raw).
 * Evicted canvases are released; a later need re-decodes from the
 * document (which keeps its own small cache). Visible and turning
 * pages are touched every frame by the engine, so they stay MRU-safe.
 */
const MAX_PAGES = 20;

function releasePage(page: DecodedPage | null): void {
  if (!page) return;
  try {
    page.canvas.width = 0;
    page.canvas.height = 0;
  } catch {
    /* already gone */
  }
}

export class PageCache {
  private map = new Map<number, DecodedPage | null>();
  private inflight = new Map<number, Promise<DecodedPage>>();

  constructor(
    private doc: ComicDocument,
    private pageCount: number
  ) {}

  private touch(index: number, page: DecodedPage): DecodedPage {
    this.map.delete(index);
    this.map.set(index, page);
    while (this.map.size > MAX_PAGES) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      const evicted = this.map.get(oldest) ?? null;
      this.map.delete(oldest);
      releasePage(evicted);
    }
    return page;
  }

  get(index: number): DecodedPage | null {
    if (index < 0 || index >= this.pageCount) return null;
    const page = this.map.get(index);
    if (!page) return null;
    // Refresh recency without changing the size bookkeeping.
    this.map.delete(index);
    this.map.set(index, page);
    return page;
  }

  ensure(index: number): Promise<DecodedPage> | null {
    if (index < 0 || index >= this.pageCount) return null;
    const cached = this.map.get(index);
    if (cached) {
      this.map.delete(index);
      this.map.set(index, cached);
      return Promise.resolve(cached);
    }
    const inf = this.inflight.get(index);
    if (inf) return inf;
    const p = this.doc.getPage(index).then(
      (d) => {
        this.touch(index, d);
        this.inflight.delete(index);
        return d;
      },
      (err) => {
        // Never cache a failure permanently — the next attempt must retry.
        this.inflight.delete(index);
        this.map.delete(index);
        throw err;
      }
    );
    this.inflight.set(index, p);
    return p;
  }

  prefetch(indices: number[]) {
    for (const i of indices) {
      // Fire-and-forget: failures surface when the page is actually
      // requested via ensure() by the engine.
      Promise.resolve(this.ensure(i)).catch(() => {});
    }
  }

  dispose() {
    for (const page of this.map.values()) releasePage(page);
    this.map.clear();
    this.inflight.clear();
  }
}

/** Pick a representative page aspect ratio so the book keeps a stable shape. */
export async function sampleAspect(
  cache: PageCache,
  pageCount: number
): Promise<number> {
  const idxs = [0, Math.floor(pageCount / 3), Math.floor((2 * pageCount) / 3), pageCount - 1].filter(
    (v, i, a) => v >= 0 && v < pageCount && a.indexOf(v) === i
  );
  const aspects: number[] = [];
  for (const i of idxs) {
    try {
      const p = await cache.ensure(i);
      if (p) aspects.push(p.width / p.height);
    } catch {
      /* ignore */
    }
  }
  if (!aspects.length) return 0.666;
  aspects.sort((a, b) => a - b);
  return aspects[Math.floor(aspects.length / 2)];
}

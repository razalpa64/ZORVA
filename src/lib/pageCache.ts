import { ComicDocument, DecodedPage } from "./comicSource";

/**
 * Decodes and caches pages lazily. The book engine only ever asks for the
 * currently visible spread plus its neighbours, so a 400-page comic never
 * decodes everything at once.
 */
export class PageCache {
  private map = new Map<number, DecodedPage | null>();
  private inflight = new Map<number, Promise<DecodedPage>>();

  constructor(
    private doc: ComicDocument,
    private pageCount: number
  ) {}

  get(index: number): DecodedPage | null {
    if (index < 0 || index >= this.pageCount) return null;
    return this.map.get(index) ?? null;
  }

  ensure(index: number): Promise<DecodedPage> | null {
    if (index < 0 || index >= this.pageCount) return null;
    const cached = this.map.get(index);
    if (cached) return Promise.resolve(cached);
    const inf = this.inflight.get(index);
    if (inf) return inf;
    const p = this.doc.getPage(index).then(
      (d) => {
        this.map.set(index, d);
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
    for (const i of indices) this.ensure(i);
  }

  dispose() {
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

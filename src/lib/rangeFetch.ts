/**
 * HTTP byte-range fetcher — the transport behind streaming archives.
 *
 * `fetchRange(start, end)` asks the server for exactly those bytes
 * (`Range` is a CORS-safelisted header, so no preflight is needed
 * for single-range GETs). When the server honors ranges we get a
 * cheap 206 slice. When it ignores them and answers 200 with the
 * whole body, we memoize that body and slice locally — paying the
 * full download at most once instead of pretending ranges work.
 *
 * `bytesFetched` tracks total transferred bytes for progress display
 * and honest "how much did the first page cost" accounting.
 */

export interface RangeFetcher {
  /** Total size when known (from a hint or a probe). */
  readonly size: number | undefined;
  /** Cumulative bytes transferred through this fetcher. */
  readonly bytesFetched: number;
  /** Resolve the total size (hint, else a 1-byte range probe). */
  probeSize(): Promise<number | undefined>;
  /** Fetch exactly bytes [start, end] (inclusive). */
  fetchRange(start: number, end: number): Promise<Uint8Array>;
}

type ProgressFn = (loaded: number, total?: number) => void;

class HttpRangeFetcher implements RangeFetcher {
  size: number | undefined;
  bytesFetched = 0;
  private fullBody: Uint8Array | null = null;
  private sizePromise: Promise<number | undefined> | null = null;

  constructor(
    private url: string,
    sizeHint?: number,
    private onProgress?: ProgressFn
  ) {
    this.size = sizeHint && sizeHint > 0 ? sizeHint : undefined;
  }

  private report() {
    this.onProgress?.(this.bytesFetched, this.size);
  }

  probeSize(): Promise<number | undefined> {
    if (this.size !== undefined) return Promise.resolve(this.size);
    if (this.fullBody) {
      this.size = this.fullBody.length;
      return Promise.resolve(this.size);
    }
    if (!this.sizePromise) {
      this.sizePromise = this.internalProbe().catch((e) => {
        this.sizePromise = null;
        throw e;
      });
    }
    return this.sizePromise;
  }

  private async internalProbe(): Promise<number | undefined> {
    const res = await fetch(this.url, {
      headers: { Range: "bytes=0-0" },
      cache: "default",
    });
    if (res.status === 206) {
      const m = (res.headers.get("content-range") || "").match(/\/(\d+)$/);
      try {
        await res.body?.cancel();
      } catch {}
      if (m) this.size = Number(m[1]);
      return this.size;
    }
    if (res.ok) {
      const len = Number(res.headers.get("content-length") || 0) || undefined;
      if (len) {
        this.size = len;
        try {
          await res.body?.cancel();
        } catch {}
        return this.size;
      }
      // No length: read the body (it is the whole file — memoize it so
      // subsequent range requests are served locally for free).
      const buf = new Uint8Array(await res.arrayBuffer());
      this.fullBody = buf;
      this.size = buf.length;
      this.bytesFetched += buf.length;
      this.report();
      return this.size;
    }
    throw new Error(`size probe failed: HTTP ${res.status}`);
  }

  async fetchRange(start: number, end: number): Promise<Uint8Array> {
    if (end < start) return new Uint8Array(0);
    if (this.fullBody) {
      return this.fullBody.subarray(start, end + 1);
    }
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.fetchRangeOnce(start, end);
      } catch (e) {
        lastErr = e as Error;
        // HTTP status errors are deterministic — don't retry them.
        if (/HTTP \d+/.test(lastErr.message)) break;
      }
    }
    throw lastErr || new Error("range request failed");
  }

  private async fetchRangeOnce(start: number, end: number): Promise<Uint8Array> {
    const res = await fetch(this.url, {
      headers: { Range: `bytes=${start}-${end}` },
      cache: "default",
    });
    if (res.status === 206) {
      const buf = new Uint8Array(await res.arrayBuffer());
      if (!this.size) {
        const m = (res.headers.get("content-range") || "").match(/\/(\d+)$/);
        if (m) this.size = Number(m[1]);
      }
      this.bytesFetched += buf.length;
      this.report();
      if (buf.length !== end - start + 1) {
        throw new Error(
          `range size mismatch (got ${buf.length} bytes, expected ${end - start + 1})`
        );
      }
      return buf;
    }
    if (res.ok) {
      // Server ignored Range and sent everything: keep it, slice locally.
      const buf = new Uint8Array(await res.arrayBuffer());
      this.fullBody = buf;
      this.size = buf.length;
      this.bytesFetched += buf.length;
      this.report();
      return buf.subarray(start, end + 1);
    }
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(`range request failed: HTTP ${res.status}`);
  }
}

/** Create a range fetcher for a URL (direct Google link or /api/drive). */
export function makeHttpRangeFetcher(
  url: string,
  sizeHint?: number,
  onProgress?: ProgressFn
): RangeFetcher {
  return new HttpRangeFetcher(url, sizeHint, onProgress);
}

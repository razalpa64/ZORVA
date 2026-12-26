/**
 * Natural ordering for comic page filenames.
 * "page2.jpg" < "page10.jpg", "001.jpg" < "002.jpg" < "010.jpg".
 * Never trust raw alphabetical order for comic archives.
 */
export function naturalCompare(a: string, b: string): number {
  const ax: Array<string | number> = [];
  const bx: Array<string | number> = [];
  a.replace(/(\d+)|(\D+)/g, (_m, d, s) => {
    ax.push(d != null ? parseInt(d, 10) : s.toLowerCase());
    return "";
  });
  b.replace(/(\d+)|(\D+)/g, (_m, d, s) => {
    bx.push(d != null ? parseInt(d, 10) : s.toLowerCase());
    return "";
  });
  while (ax.length && bx.length) {
    const an = ax.shift()!;
    const bn = bx.shift()!;
    if (typeof an === "number" && typeof bn === "number") {
      if (an !== bn) return an - bn;
    } else if (an < bn) return -1;
    else if (an > bn) return 1;
  }
  return ax.length - bx.length;
}

/** Strip a trailing extension for cleaner comparisons. */
export function baseName(p: string): string {
  return p.replace(/\.[^./\\]+$/, "");
}

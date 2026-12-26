/**
 * Hand-off for user-imported local comic files (PDF / CBZ / CBR).
 *
 * The file the reader picks stays in memory for this session only — it is
 * never uploaded anywhere. `stashLocalComic` stores the opened document;
 * the LocalReader page renders it with the same book engine as catalog
 * issues.
 */

import type { ComicDocument } from "./comicSource";

export interface PendingComic {
  doc: ComicDocument;
  title: string;
}

let pending: PendingComic | null = null;

export function stashLocalComic(doc: ComicDocument, title: string) {
  pending?.doc.dispose();
  pending = { doc, title };
}

export function takePendingComic(): PendingComic | null {
  const current = pending;
  pending = null;
  return current;
}

export function peekPendingComic(): PendingComic | null {
  return pending;
}

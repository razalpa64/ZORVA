import { get, set, del, keys } from "idb-keyval";

export type ComicKind = "pdf" | "cbr" | "cbz" | "images";

export interface LibraryRecord {
  id: string;
  title: string;
  series?: string;
  issue?: string;
  pageCount: number;
  kind: ComicKind;
  addedAt: number;
  coverThumb: string | null;
  favorite: boolean;
  /** 0..1, derived from saved progress. */
  progress: number;
  lastRead?: number;
}

export interface Progress {
  mode: ReaderMode;
  spreadIndex: number;
  page: number;
  dir: "ltr" | "rtl";
  ts: number;
}

export interface Bookmark {
  page: number;
  title: string;
  note?: string;
  createdAt: number;
}

export type ReaderMode = "book" | "single" | "scroll" | "horizontal" | "minimal";

const LIB_KEY = "folio:library";
const fileKey = (id: string) => `folio:file:${id}`;
const progressKey = (id: string) => `folio:progress:${id}`;
const bookmarkKey = (id: string) => `folio:bookmarks:${id}`;

async function readLibrary(): Promise<LibraryRecord[]> {
  return (await get(LIB_KEY)) || [];
}
async function writeLibrary(recs: LibraryRecord[]) {
  await set(LIB_KEY, recs);
}

export async function listLibrary(): Promise<LibraryRecord[]> {
  const recs = await readLibrary();
  return recs.sort((a, b) => b.addedAt - a.addedAt);
}

export async function getRecord(id: string): Promise<LibraryRecord | undefined> {
  const recs = await readLibrary();
  return recs.find((r) => r.id === id);
}

export async function addComic(
  record: LibraryRecord,
  file: Blob
): Promise<void> {
  await set(fileKey(record.id), file);
  const recs = await readLibrary();
  const idx = recs.findIndex((r) => r.id === record.id);
  if (idx >= 0) recs[idx] = record;
  else recs.push(record);
  await writeLibrary(recs);
}

export async function getFile(id: string): Promise<Blob | undefined> {
  return get(fileKey(id));
}

export async function deleteComic(id: string): Promise<void> {
  const recs = await readLibrary();
  await writeLibrary(recs.filter((r) => r.id !== id));
  await del(fileKey(id));
  await del(progressKey(id));
  await del(bookmarkKey(id));
}

export async function updateRecord(
  id: string,
  patch: Partial<LibraryRecord>
): Promise<LibraryRecord | undefined> {
  const recs = await readLibrary();
  const idx = recs.findIndex((r) => r.id === id);
  if (idx < 0) return undefined;
  recs[idx] = { ...recs[idx], ...patch };
  await writeLibrary(recs);
  return recs[idx];
}

export async function getProgress(id: string): Promise<Progress | null> {
  return (await get(progressKey(id))) || null;
}

export async function setProgress(id: string, p: Progress): Promise<void> {
  await set(progressKey(id), p);
}

export async function getBookmarks(id: string): Promise<Bookmark[]> {
  return (await get(bookmarkKey(id))) || [];
}

export async function addBookmark(
  id: string,
  b: Bookmark
): Promise<Bookmark[]> {
  const list = await getBookmarks(id);
  list.push(b);
  await set(bookmarkKey(id), list);
  return list;
}

export async function removeBookmark(
  id: string,
  createdAt: number
): Promise<Bookmark[]> {
  const list = (await getBookmarks(id)).filter((b) => b.createdAt !== createdAt);
  await set(bookmarkKey(id), list);
  return list;
}

export async function hasStoredContent(): Promise<boolean> {
  const ks = await keys();
  return ks.some((k) => typeof k === "string" && k.startsWith("folio:file:"));
}

/**
 * Streaming ZIP (CBZ) reader over HTTP ranges.
 *
 * A ZIP archive carries its table of contents (the central directory)
 * near the END of the file, and every entry's compressed data at a
 * known offset. That makes true streaming possible:
 *
 *   1. Fetch the last ≤66 KB → locate the End Of Central Directory.
 *   2. Fetch the central directory → every entry's name, size,
 *      compression method, and data offset. (ZIP64 aware.)
 *   3. Fetch + inflate ONLY the entries actually read (pages), each
 *      via its own range request.
 *
 * Opening a 200 MB CBZ to show page 1 typically transfers ~100 KB —
 * the archive file itself is never downloaded whole (unless the
 * server ignores Range, in which case the fetcher memoizes one full
 * body and slices locally).
 *
 * Pure byte-level module: no DOM/canvas, so it is unit-testable in
 * Node. The ComicDocument wrapping lives in archive.ts.
 */

import type { RangeFetcher } from "./rangeFetch";

export interface ZipEntryInfo {
  name: string;
  method: number; // 0 = stored, 8 = deflate
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

export interface ZipRangeArchive {
  size: number;
  entries: ZipEntryInfo[];
  /** Fetch + decompress one entry's bytes by central-directory index. */
  getEntryBytes(index: number): Promise<Uint8Array>;
}

const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MAX_TAIL = 22 + 65535 + 20 + 56; // EOCD + max comment + locator + zip64 eocd

function u16(dv: DataView, at: number): number {
  return dv.getUint16(at, true);
}
function u32(dv: DataView, at: number): number {
  return dv.getUint32(at, true);
}
function u64(dv: DataView, at: number): number {
  const v = dv.getBigUint64(at, true);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("ZIP entry is too large to address safely.");
  }
  return Number(v);
}

export interface EndOfCentralDirectory {
  cdOffset: number;
  cdSize: number;
  totalEntries: number;
  /** Absolute offset of the EOCD record in the file. */
  eocdOffset: number;
  needsZip64: boolean;
}

/**
 * Scan a tail buffer (the last bytes of the file) for the EOCD record.
 * Pure function — exported for tests.
 */
export function findEndOfCentralDirectory(
  tail: Uint8Array,
  fileSize: number
): EndOfCentralDirectory {
  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const tailStart = fileSize - tail.length;
  // The EOCD is at least 22 bytes and may be followed by a comment;
  // scan backwards for its signature with a consistency check.
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(dv, i) !== EOCD_SIG) continue;
    const commentLen = u16(dv, i + 20);
    if (i + 22 + commentLen !== tail.length) continue;
    const diskNumber = u16(dv, i + 4);
    const cdDisk = u16(dv, i + 6);
    if (diskNumber !== 0 || cdDisk !== 0) {
      throw new Error("Multi-disk ZIP archives are not supported.");
    }
    const totalEntries = u16(dv, i + 10);
    const cdSize = u32(dv, i + 12);
    const cdOffset = u32(dv, i + 16);
    const needsZip64 =
      totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff;
    return {
      cdOffset,
      cdSize,
      totalEntries,
      eocdOffset: tailStart + i,
      needsZip64,
    };
  }
  throw new Error("Not a ZIP archive (end of central directory not found).");
}

/** Parse the ZIP64 EOCD record (56+ bytes starting at its signature). */
export function parseZip64End(bytes: Uint8Array): {
  cdOffset: number;
  cdSize: number;
  totalEntries: number;
} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 56 || u32(dv, 0) !== ZIP64_EOCD_SIG) {
    throw new Error("ZIP64 end of central directory not found.");
  }
  return {
    totalEntries: u64(dv, 32),
    cdSize: u64(dv, 40),
    cdOffset: u64(dv, 48),
  };
}

/**
 * Parse central-directory bytes into entry metadata.
 * Pure function — exported for tests.
 */
export function parseCentralDirectory(cd: Uint8Array): ZipEntryInfo[] {
  const dv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntryInfo[] = [];
  let at = 0;
  while (at + 46 <= cd.length) {
    if (u32(dv, at) !== CD_SIG) break;
    const flags = u16(dv, at + 8);
    const method = u16(dv, at + 10);
    let compressedSize = u32(dv, at + 20);
    let uncompressedSize = u32(dv, at + 24);
    const nameLen = u16(dv, at + 28);
    const extraLen = u16(dv, at + 30);
    const commentLen = u16(dv, at + 32);
    let localHeaderOffset = u32(dv, at + 42);
    const nameBytes = cd.subarray(at + 46, at + 46 + nameLen);
    const name = decoder.decode(nameBytes);
    // ZIP64 extra field: values appear in fixed order, only for the
    // fields that are saturated (0xFFFFFFFF) in the fixed header.
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      let ex = at + 46 + nameLen;
      const exEnd = Math.min(ex + extraLen, cd.length);
      while (ex + 4 <= exEnd) {
        const fieldId = u16(dv, ex);
        const fieldLen = u16(dv, ex + 2);
        if (fieldId === 0x0001) {
          let p = ex + 4;
          if (uncompressedSize === 0xffffffff) {
            uncompressedSize = u64(dv, p);
            p += 8;
          }
          if (compressedSize === 0xffffffff) {
            compressedSize = u64(dv, p);
            p += 8;
          }
          if (localHeaderOffset === 0xffffffff) {
            localHeaderOffset = u64(dv, p);
            p += 8;
          }
          break;
        }
        ex += 4 + fieldLen;
      }
    }
    entries.push({
      name,
      method,
      flags,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory: name.endsWith("/") || name.endsWith("\\"),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Offset of an entry's compressed data, from its local file header. Pure — exported for tests. */
export function localDataOffset(header: Uint8Array, entryOffset: number): number {
  if (header.length < 30) throw new Error("Truncated ZIP local header.");
  const dv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (u32(dv, 0) !== LOCAL_SIG) {
    throw new Error("Corrupt ZIP archive (bad local file header).");
  }
  const nameLen = u16(dv, 26);
  const extraLen = u16(dv, 28);
  return entryOffset + 30 + nameLen + extraLen;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error(
      "This browser cannot decompress streamed ZIP entries (DecompressionStream unavailable)."
    );
  }
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Open a ZIP archive through a range fetcher: index now, entries on demand. */
export async function openZipRange(fetcher: RangeFetcher): Promise<ZipRangeArchive> {
  const size = await fetcher.probeSize();
  if (!size || size < 22) {
    throw new Error("Could not determine the archive size (not a ZIP file?).");
  }

  const tailLen = Math.min(size, MAX_TAIL);
  const tail = await fetcher.fetchRange(size - tailLen, size - 1);
  let info = findEndOfCentralDirectory(tail, size);

  if (info.needsZip64) {
    // ZIP64 locator sits immediately before the EOCD.
    const locatorAt = info.eocdOffset - 20;
    if (locatorAt < 0) throw new Error("Corrupt ZIP64 archive (missing locator).");
    const locator = await fetcher.fetchRange(locatorAt, locatorAt + 19);
    const ldv = new DataView(locator.buffer, locator.byteOffset, locator.byteLength);
    if (u32(ldv, 0) !== ZIP64_LOCATOR_SIG) {
      throw new Error("Corrupt ZIP64 archive (bad locator).");
    }
    const zip64At = u64(ldv, 8);
    const zip64Bytes = await fetcher.fetchRange(zip64At, zip64At + 55);
    info = { ...parseZip64End(zip64Bytes), eocdOffset: info.eocdOffset, needsZip64: false };
  }

  if (info.cdSize === 0 || info.cdOffset + info.cdSize > size) {
    throw new Error("Corrupt ZIP archive (central directory out of bounds).");
  }
  const cdBytes = await fetcher.fetchRange(info.cdOffset, info.cdOffset + info.cdSize - 1);
  const entries = parseCentralDirectory(cdBytes);
  if (!entries.length) throw new Error("ZIP archive contains no entries.");

  const getEntryBytes = async (index: number): Promise<Uint8Array> => {
    const entry = entries[index];
    if (!entry) throw new Error(`ZIP entry ${index} does not exist.`);
    if (entry.flags & 0x1) {
      throw new Error(`ZIP entry “${entry.name}” is encrypted and cannot be streamed.`);
    }
    if (entry.compressedSize === 0) return new Uint8Array(0);
    const head = await fetcher.fetchRange(
      entry.localHeaderOffset,
      entry.localHeaderOffset + 29
    );
    const dataStart = localDataOffset(head, entry.localHeaderOffset);
    const comp = await fetcher.fetchRange(
      dataStart,
      dataStart + entry.compressedSize - 1
    );
    if (entry.method === 0) return comp;
    if (entry.method === 8) {
      const raw = await inflateRaw(comp);
      if (raw.length !== entry.uncompressedSize) {
        throw new Error(`ZIP entry “${entry.name}” decompressed to ${raw.length} of ${entry.uncompressedSize} bytes.`);
      }
      return raw;
    }
    throw new Error(`ZIP entry “${entry.name}” uses unsupported compression method ${entry.method}.`);
  };

  return { size, entries, getEntryBytes };
}

// Streaming Nintendo DS NitroFS (FNT + FAT) & NARC archive reader/patcher.
// Reads only FNT, FAT, and targeted NARCs via File.slice() — never loads 128–512 MB ROMs into RAM.

import { readAscii } from '../bytes.ts';
import type { SliceReader } from './overlays.ts';

export interface NitroFileEntry {
  path: string;
  fileId: number;
  romOffset: number;
  romEnd: number;
  size: number;
}

export interface NarcSubfile {
  index: number;
  offset: number; // Absolute offset inside the NARC Uint8Array
  size: number;
}

export interface ParsedNarc {
  bytes: Uint8Array;
  entries: NarcSubfile[];
}

const MAX_FNT_FAT_BYTES = 8 * 1024 * 1024;
const MAX_NARC_BYTES = 16 * 1024 * 1024;

export function parseNitroFsIndex(
  fntBytes: Uint8Array,
  fatBytes: Uint8Array,
  totalRomSize: number
): Map<string, NitroFileEntry> {
  const index = new Map<string, NitroFileEntry>();
  if (fntBytes.length < 8 || fatBytes.length < 8) return index;

  const fntView = new DataView(fntBytes.buffer, fntBytes.byteOffset, fntBytes.byteLength);
  const fatView = new DataView(fatBytes.buffer, fatBytes.byteOffset, fatBytes.byteLength);
  const fatCount = Math.floor(fatBytes.length / 8);
  const dirCount = fntView.getUint16(6, true);

  const visited = new Set<number>();
  const stack: Array<{ dirIndex: number; prefix: string }> = [{ dirIndex: 0, prefix: '' }];

  while (stack.length > 0) {
    const { dirIndex, prefix } = stack.pop()!;
    if (dirIndex >= dirCount || visited.has(dirIndex)) continue;
    visited.add(dirIndex);
    const dirOff = dirIndex * 8;
    if (dirOff + 8 > fntBytes.length) continue;

    let subOff = fntView.getUint32(dirOff, true);
    let nextFileId = fntView.getUint16(dirOff + 4, true);
    const subDirs: Array<{ dirIndex: number; prefix: string }> = [];

    while (subOff < fntBytes.length) {
      const typeLen = fntBytes[subOff++];
      if (typeLen === 0) break;
      const isDir = (typeLen & 0x80) !== 0;
      const nameLen = typeLen & 0x7f;
      if (subOff + nameLen > fntBytes.length) break;
      const name = readAscii(fntBytes, subOff, nameLen);
      subOff += nameLen;
      const fullPath = prefix ? `${prefix}/${name}` : name;

      if (isDir) {
        if (subOff + 2 > fntBytes.length) break;
        const subDirId = fntView.getUint16(subOff, true);
        subOff += 2;
        subDirs.push({ dirIndex: subDirId & 0x0fff, prefix: fullPath });
      } else {
        const fileId = nextFileId++;
        if (fileId < fatCount) {
          const romOffset = fatView.getUint32(fileId * 8, true);
          const romEnd = fatView.getUint32(fileId * 8 + 4, true);
          if (romEnd > romOffset && romEnd <= totalRomSize) {
            index.set(fullPath, {
              path: fullPath,
              fileId,
              romOffset,
              romEnd,
              size: romEnd - romOffset,
            });
          }
        }
      }
    }
    for (let i = subDirs.length - 1; i >= 0; i--) stack.push(subDirs[i]);
  }
  return index;
}

export async function loadNitroFsIndexFromSlices(
  headerBytes: Uint8Array,
  totalRomSize: number,
  readSlice: SliceReader
): Promise<Map<string, NitroFileEntry> | null> {
  if (headerBytes.length < 0x50) return null;
  const hv = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const fntOffset = hv.getUint32(0x40, true);
  const fntSize = hv.getUint32(0x44, true);
  const fatOffset = hv.getUint32(0x48, true);
  const fatSize = hv.getUint32(0x4c, true);

  if (fntOffset === 0 || fntSize === 0 || fatOffset === 0 || fatSize === 0) return null;
  if (fntSize > MAX_FNT_FAT_BYTES || fatSize > MAX_FNT_FAT_BYTES) return null;
  if (fntOffset + fntSize > totalRomSize || fatOffset + fatSize > totalRomSize) return null;

  const [fntBytes, fatBytes] = await Promise.all([
    readSlice(fntOffset, fntOffset + fntSize),
    readSlice(fatOffset, fatOffset + fatSize),
  ]);
  return parseNitroFsIndex(fntBytes, fatBytes, totalRomSize);
}

export function parseNarc(bytes: Uint8Array): ParsedNarc {
  if (bytes.length < 0x28 || readAscii(bytes, 0, 4) !== 'NARC') {
    throw new Error('Archive NARC invalide (signature NARC manquante).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint16(0x0c, true);
  if (headerSize < 16 || headerSize >= bytes.length) {
    throw new Error(`En-tête NARC invalide (headerSize=${headerSize}).`);
  }
  let pos = headerSize;

  // BTAF (FATB)
  if (pos + 12 > bytes.length || readAscii(bytes, pos, 4) !== 'BTAF') {
    throw new Error('Bloc BTAF introuvable dans NARC.');
  }
  const btafSize = view.getUint32(pos + 4, true);
  const entryCount = view.getUint32(pos + 8, true);
  const fatEntriesStart = pos + 12;
  if (btafSize < 12 + entryCount * 8 || fatEntriesStart + entryCount * 8 > bytes.length) {
    throw new Error('Table BTAF tronquée dans NARC.');
  }
  pos += btafSize;

  // BTNF (FNTB)
  if (pos + 8 > bytes.length || readAscii(bytes, pos, 4) !== 'BTNF') {
    throw new Error('Bloc BTNF introuvable dans NARC.');
  }
  const btnfSize = view.getUint32(pos + 4, true);
  if (btnfSize < 8 || pos + btnfSize > bytes.length) {
    throw new Error('Bloc BTNF invalide dans NARC.');
  }
  pos += btnfSize;

  // GMIF (FIMG)
  if (pos + 8 > bytes.length || readAscii(bytes, pos, 4) !== 'GMIF') {
    throw new Error('Bloc GMIF introuvable dans NARC.');
  }
  const gmifDataStart = pos + 8;

  const entries: NarcSubfile[] = [];
  for (let i = 0; i < entryCount; i++) {
    const start = view.getUint32(fatEntriesStart + i * 8, true);
    const end = view.getUint32(fatEntriesStart + i * 8 + 4, true);
    if (end < start) {
      throw new Error(`Entrée NARC #${i} corrompue (end 0x${end.toString(16)} < start 0x${start.toString(16)}).`);
    }
    const absOff = gmifDataStart + start;
    const size = end - start;
    if (absOff + size > bytes.length) {
      throw new Error(`Entrée NARC #${i} hors limites (0x${(absOff + size).toString(16)} > 0x${bytes.length.toString(16)}).`);
    }
    entries.push({ index: i, offset: absOff, size });
  }

  return { bytes, entries };
}

export async function readNitroNarc(
  entry: NitroFileEntry,
  readSlice: SliceReader
): Promise<ParsedNarc> {
  if (entry.size > MAX_NARC_BYTES) {
    throw new Error(`Archive NARC trop volumineuse (${entry.size} o > 16 Mo).`);
  }
  const raw = await readSlice(entry.romOffset, entry.romEnd);
  return parseNarc(raw);
}

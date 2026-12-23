// Nintendo DS ARM9 Overlay Table (Y9) + FAT streaming reader and patcher.
// Reads only Y9, FAT, and targeted overlays via slice callbacks (never loads a full .nds ROM).

import type { PatchHunk } from '../ips.ts';
import { blzCompress, blzDecompress, blzDecompressInPlace } from './blz.ts';

export type SliceReader = (start: number, end: number) => Promise<Uint8Array>;

export interface NdsOverlayHeaderInfo {
  fatOffset: number;
  fatSize: number;
  y9Offset: number;
  y9Size: number;
}

export interface NdsOverlayEntry {
  y9Index: number;
  overlayId: number;
  ramAddr: number;
  ramSize: number;
  bssSize: number;
  fileId: number;
  romOffset: number;
  romEnd: number;
  romSize: number;
  compressed: boolean;
  compressedSize: number;
  flags: number;
}

const MAX_TABLE_BYTES = 4 * 1024 * 1024;
const MAX_OVERLAY_BYTES = 8 * 1024 * 1024;

export function parseNdsOverlayHeaderInfo(
  headerBytes: Uint8Array,
  totalRomSize: number
): NdsOverlayHeaderInfo | null {
  if (headerBytes.length < 0x58) return null;
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const fatOffset = view.getUint32(0x48, true);
  const fatSize = view.getUint32(0x4c, true);
  const y9Offset = view.getUint32(0x50, true);
  const y9Size = view.getUint32(0x54, true);

  if (y9Offset === 0 || y9Size === 0 || fatOffset === 0 || fatSize === 0) return null;
  if (y9Size % 32 !== 0 || fatSize % 8 !== 0) return null;
  if (y9Size > MAX_TABLE_BYTES || fatSize > MAX_TABLE_BYTES) return null;
  if (y9Offset + y9Size > totalRomSize || fatOffset + fatSize > totalRomSize) return null;

  return { fatOffset, fatSize, y9Offset, y9Size };
}

export function parseNdsOverlayTable(
  y9Bytes: Uint8Array,
  fatBytes: Uint8Array,
  totalRomSize: number
): NdsOverlayEntry[] {
  const y9View = new DataView(y9Bytes.buffer, y9Bytes.byteOffset, y9Bytes.byteLength);
  const fatView = new DataView(fatBytes.buffer, fatBytes.byteOffset, fatBytes.byteLength);
  const count = Math.floor(y9Bytes.length / 32);
  const fatCount = Math.floor(fatBytes.length / 8);
  const entries: NdsOverlayEntry[] = [];

  for (let i = 0; i < count; i++) {
    const base = i * 32;
    const overlayId = y9View.getUint32(base + 0x00, true);
    const ramAddr = y9View.getUint32(base + 0x04, true);
    const ramSize = y9View.getUint32(base + 0x08, true);
    const bssSize = y9View.getUint32(base + 0x0c, true);
    const fileId = y9View.getUint32(base + 0x18, true);
    const flags = y9View.getUint32(base + 0x1c, true);

    if (fileId >= fatCount) continue;
    const romOffset = fatView.getUint32(fileId * 8, true);
    const romEnd = fatView.getUint32(fileId * 8 + 4, true);
    if (romEnd <= romOffset || romEnd > totalRomSize) continue;

    const romSize = romEnd - romOffset;
    if (romSize > MAX_OVERLAY_BYTES) continue;

    entries.push({
      y9Index: i,
      overlayId,
      ramAddr,
      ramSize,
      bssSize,
      fileId,
      romOffset,
      romEnd,
      romSize,
      compressed: (flags & 0x01000000) !== 0,
      compressedSize: flags & 0x00ffffff,
      flags,
    });
  }

  return entries;
}

export async function loadNdsOverlayTableFromSlices(
  headerBytes: Uint8Array,
  totalRomSize: number,
  readSlice: SliceReader
): Promise<{ info: NdsOverlayHeaderInfo; entries: NdsOverlayEntry[] } | null> {
  const info = parseNdsOverlayHeaderInfo(headerBytes, totalRomSize);
  if (!info) return null;
  const [y9Bytes, fatBytes] = await Promise.all([
    readSlice(info.y9Offset, info.y9Offset + info.y9Size),
    readSlice(info.fatOffset, info.fatOffset + info.fatSize),
  ]);
  return {
    info,
    entries: parseNdsOverlayTable(y9Bytes, fatBytes, totalRomSize),
  };
}

export async function readOverlayDecompressed(
  entry: NdsOverlayEntry,
  readSlice: SliceReader
): Promise<{ raw: Uint8Array; dec: Uint8Array; compressed: boolean }> {
  const raw = await readSlice(entry.romOffset, entry.romEnd);
  if (!entry.compressed) {
    return { raw, dec: raw.slice(), compressed: false };
  }
  if (entry.compressedSize > raw.length) {
    throw new Error(
      `Overlay #${entry.overlayId} : taille compressée Y9 incohérente (${entry.compressedSize} > ${raw.length} o).`
    );
  }
  const compSlice =
    entry.compressedSize > 0 ? raw.subarray(0, entry.compressedSize) : raw;
  const { data } = blzDecompress(compSlice, undefined, MAX_OVERLAY_BYTES);
  return { raw, dec: data, compressed: true };
}

export function buildPatchedOverlayHunks(
  entry: NdsOverlayEntry,
  raw: Uint8Array,
  patchedDec: Uint8Array,
  y9Offset: number
): PatchHunk[] {
  if (!entry.compressed) {
    if (patchedDec.length !== raw.length) {
      throw new Error(`Overlay #${entry.overlayId} : taille modifiée non supportée en mode non compressé.`);
    }
    return [
      {
        offset: entry.romOffset,
        label: `Overlay ARM9 #${entry.overlayId} (non compressé, ${patchedDec.length} o)`,
        before: raw.slice(),
        after: patchedDec.slice(),
      },
    ];
  }

  const recomp = blzCompress(patchedDec, 0);
  if (recomp.length > raw.length) {
    throw new Error(
      `Overlay #${entry.overlayId} recompressé BLZ trop grand (${recomp.length} > ${raw.length} octets).`
    );
  }

  const roundTrip = blzDecompressInPlace(recomp, MAX_OVERLAY_BYTES);
  if (roundTrip.length !== patchedDec.length) {
    throw new Error(`Overlay #${entry.overlayId} : échec BLZ round-trip (taille).`);
  }
  for (let i = 0; i < patchedDec.length; i++) {
    if (roundTrip[i] !== patchedDec[i]) {
      throw new Error(`Overlay #${entry.overlayId} : échec BLZ round-trip à 0x${i.toString(16)}.`);
    }
  }

  const slot = new Uint8Array(raw.length);
  slot.set(recomp, 0);

  const newFlags = ((entry.flags & 0xff000000) | (recomp.length & 0x00ffffff)) >>> 0;
  const flagsBefore = new Uint8Array(4);
  const flagsAfter = new Uint8Array(4);
  new DataView(flagsBefore.buffer).setUint32(0, entry.flags >>> 0, true);
  new DataView(flagsAfter.buffer).setUint32(0, newFlags, true);

  return [
    {
      offset: y9Offset + entry.y9Index * 32 + 0x1c,
      label: `Table Y9 : taille BLZ Overlay #${entry.overlayId}`,
      before: flagsBefore,
      after: flagsAfter,
    },
    {
      offset: entry.romOffset,
      label: `Overlay ARM9 #${entry.overlayId} recompressé BLZ (${recomp.length} o, round-trip vérifié)`,
      before: raw.slice(),
      after: slot,
    },
  ];
}

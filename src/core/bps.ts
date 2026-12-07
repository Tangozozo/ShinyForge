// Beat Patch System (BPS v1) binary patch encoder — removes the 16 MB IPS offset limit.
// Essential for 32 MB GBA ROM hacks (CFRU/Unbound) and Nintendo DS ROMs.

import type { PatchHunk } from './ips.ts';

// Standard IEEE 802.3 CRC-32 table (polynomial 0xEDB88320)
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function computeCrc32(bytes: Uint8Array, seed = 0): number {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// BPS variable-length integer encoding
function encodeVli(value: number, out: number[]) {
  if (value < 0 || !Number.isSafeInteger(value)) {
    throw new Error(`Entier BPS VLI invalide : ${value}`);
  }
  let v = value;
  while (true) {
    const x = v & 0x7f;
    v = Math.floor(v / 128);
    if (v === 0) {
      out.push(0x80 | x);
      return;
    }
    out.push(x);
    v -= 1;
  }
}

function appendUint32LE(value: number, out: number[]) {
  out.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

// Encode a valid BPS v1 patch from sorted non-overlapping hunks and source/target sizes + CRC-32s.
// Uses SourceRead (action 0) for unchanged spans and TargetRead (action 1) for patched hunks.
export function encodeBpsFromHunks(
  sourceSize: number,
  sourceCrc32: number,
  targetCrc32: number,
  hunks: PatchHunk[]
): Uint8Array {
  const sorted = [...hunks].sort((a, b) => a.offset - b.offset);
  const out: number[] = [0x42, 0x50, 0x53, 0x31]; // "BPS1"

  encodeVli(sourceSize, out);
  encodeVli(sourceSize, out); // ShinyForge preserves ROM size
  encodeVli(0, out); // metadata length = 0

  let cursor = 0;
  for (const h of sorted) {
    if (h.offset < cursor) {
      throw new Error(`Chevauchement de hunks BPS à 0x${h.offset.toString(16)} (< 0x${cursor.toString(16)}).`);
    }
    if (h.offset + h.after.length > sourceSize) {
      throw new Error(`Hunk BPS hors limites à 0x${h.offset.toString(16)}.`);
    }
    const unchanged = h.offset - cursor;
    if (unchanged > 0) {
      // Action 0: SourceRead (length - 1) << 2 | 0
      encodeVli(((unchanged - 1) * 4) + 0, out);
    }
    if (h.after.length > 0) {
      // Action 1: TargetRead (length - 1) << 2 | 1
      encodeVli(((h.after.length - 1) * 4) + 1, out);
      for (let i = 0; i < h.after.length; i++) out.push(h.after[i]);
    }
    cursor = h.offset + h.after.length;
  }

  const tail = sourceSize - cursor;
  if (tail > 0) {
    encodeVli(((tail - 1) * 4) + 0, out);
  }

  appendUint32LE(sourceCrc32, out);
  appendUint32LE(targetCrc32, out);

  const patchBeforeSelfCrc = new Uint8Array(out);
  const patchCrc = computeCrc32(patchBeforeSelfCrc);
  const finalPatch = new Uint8Array(patchBeforeSelfCrc.length + 4);
  finalPatch.set(patchBeforeSelfCrc, 0);
  new DataView(finalPatch.buffer).setUint32(patchBeforeSelfCrc.length, patchCrc, true);
  return finalPatch;
}

// Convenience wrapper when both full source and patched buffers are in memory (GBC / GBA).
export function encodeBpsPatch(
  sourceBytes: Uint8Array,
  patchedBytes: Uint8Array,
  hunks: PatchHunk[]
): Uint8Array {
  return encodeBpsFromHunks(
    sourceBytes.length,
    computeCrc32(sourceBytes),
    computeCrc32(patchedBytes),
    hunks
  );
}

// Single canonical hunk normalizer shared by IPS, BPS, IPS32, and streaming NDS export.
// Sorts by offset, rejects out-of-bounds and overlaps, and merges contiguous hunks so
// boundary rules (such as IPS 0x454F46 EOF avoidance) can never clobber an adjacent hunk.

import type { PatchHunk } from './ips.ts';

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function normalizeHunks(
  hunks: readonly PatchHunk[],
  maxSize = Number.POSITIVE_INFINITY
): PatchHunk[] {
  for (const h of hunks) {
    if (!Number.isSafeInteger(h.offset) || h.offset < 0) {
      throw new Error(`Offset de hunk invalide (entier sûr >= 0 requis) : ${h.offset}.`);
    }
    if (h.before.length > h.after.length) {
      throw new Error(
        `Longueur before (${h.before.length}) supérieure à after (${h.after.length}) à 0x${h.offset.toString(16)}.`
      );
    }
  }

  const sorted = hunks
    .filter((h) => h.after.length > 0)
    .sort((a, b) => a.offset - b.offset);

  const out: PatchHunk[] = [];
  for (const h of sorted) {
    if (h.offset + h.after.length > maxSize) {
      throw new Error(
        `Hunk hors limites à 0x${h.offset.toString(16)} (${h.after.length} o).`
      );
    }
    const prev = out[out.length - 1];
    if (prev) {
      const prevEnd = prev.offset + prev.after.length;
      if (h.offset < prevEnd) {
        throw new Error(
          `Chevauchement de hunks à 0x${h.offset.toString(16)} (< 0x${prevEnd.toString(16)}).`
        );
      }
      if (h.offset === prevEnd) {
        out[out.length - 1] = {
          offset: prev.offset,
          label: `${prev.label} + ${h.label}`,
          before: concatBytes(prev.before, h.before),
          after: concatBytes(prev.after, h.after),
        };
        continue;
      }
    }
    out.push(h);
  }
  return out;
}

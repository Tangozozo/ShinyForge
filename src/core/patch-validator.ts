// Pre-download Patch Validator & Differential Integrity Verifier:
// independently reapplies IPS patches in memory, verifies bit-for-bit equality,
// guarantees that ONLY authorized hunk ranges changed, and supports deterministic rollback.

import { normalizeHunks } from './hunks.ts';
import type { PatchHunk } from './ips.ts';

export interface DifferentialReport {
  ok: boolean;
  sizeMatch: boolean;
  authorizedBytes: number;
  changedBytes: number;
  unauthorizedOffset: number | null;
  mismatchOffset: number | null;
}

export function applyIpsBytes(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (
    patch.length < 8 ||
    patch[0] !== 0x50 ||
    patch[1] !== 0x41 ||
    patch[2] !== 0x54 ||
    patch[3] !== 0x43 ||
    patch[4] !== 0x48
  ) {
    throw new Error('En-tête IPS invalide ("PATCH" manquant).');
  }
  const out = new Uint8Array(source);
  let pos = 5;
  while (pos + 3 <= patch.length) {
    if (patch[pos] === 0x45 && patch[pos + 1] === 0x4f && patch[pos + 2] === 0x46) {
      return out;
    }
    if (pos + 5 > patch.length) throw new Error('Enregistrement IPS tronqué.');
    const off = (patch[pos] << 16) | (patch[pos + 1] << 8) | patch[pos + 2];
    const size = (patch[pos + 3] << 8) | patch[pos + 4];
    pos += 5;
    if (size === 0) {
      if (pos + 3 > patch.length) throw new Error('Enregistrement IPS RLE tronqué.');
      const rleLen = (patch[pos] << 8) | patch[pos + 1];
      const val = patch[pos + 2];
      pos += 3;
      if (off + rleLen > out.length) {
        throw new Error(
          `Enregistrement IPS RLE hors limites (0x${off.toString(16)} + ${rleLen} > ${out.length}).`
        );
      }
      out.fill(val, off, off + rleLen);
    } else {
      if (pos + size > patch.length) throw new Error('Données IPS tronquées.');
      if (off + size > out.length) {
        throw new Error(
          `Enregistrement IPS hors limites (0x${off.toString(16)} + ${size} > ${out.length}).`
        );
      }
      out.set(patch.subarray(pos, pos + size), off);
      pos += size;
    }
  }
  throw new Error('Marqueur EOF IPS introuvable.');
}

export function verifyIpsRoundTrip(
  source: Uint8Array,
  expected: Uint8Array,
  ipsPatch: Uint8Array
): boolean {
  if (source.length !== expected.length) return false;
  const applied = applyIpsBytes(source, ipsPatch);
  for (let i = 0; i < applied.length; i++) {
    if (applied[i] !== expected[i]) return false;
  }
  return true;
}

// Verify that `patched` matches `source` everywhere outside `hunks`, and matches `hunk.after` inside every hunk.
export function verifyDifferentialPatch(
  source: Uint8Array,
  patched: Uint8Array,
  hunks: readonly PatchHunk[]
): DifferentialReport {
  if (source.length !== patched.length) {
    return {
      ok: false,
      sizeMatch: false,
      authorizedBytes: 0,
      changedBytes: 0,
      unauthorizedOffset: null,
      mismatchOffset: null,
    };
  }
  const normalized = normalizeHunks(hunks, source.length);
  let authorizedBytes = 0;
  let changedBytes = 0;
  let cursor = 0;

  for (const h of normalized) {
    for (let i = cursor; i < h.offset; i++) {
      if (patched[i] !== source[i]) {
        return {
          ok: false,
          sizeMatch: true,
          authorizedBytes,
          changedBytes,
          unauthorizedOffset: i,
          mismatchOffset: null,
        };
      }
    }
    authorizedBytes += h.after.length;
    for (let j = 0; j < h.after.length; j++) {
      const pos = h.offset + j;
      if (patched[pos] !== h.after[j]) {
        return {
          ok: false,
          sizeMatch: true,
          authorizedBytes,
          changedBytes,
          unauthorizedOffset: null,
          mismatchOffset: pos,
        };
      }
      if (patched[pos] !== source[pos]) changedBytes++;
    }
    cursor = h.offset + h.after.length;
  }

  for (let i = cursor; i < source.length; i++) {
    if (patched[i] !== source[i]) {
      return {
        ok: false,
        sizeMatch: true,
        authorizedBytes,
        changedBytes,
        unauthorizedOffset: i,
        mismatchOffset: null,
      };
    }
  }

  return {
    ok: true,
    sizeMatch: true,
    authorizedBytes,
    changedBytes,
    unauthorizedOffset: null,
    mismatchOffset: null,
  };
}

export function assertDifferentialPatch(
  source: Uint8Array,
  patched: Uint8Array,
  hunks: readonly PatchHunk[]
): DifferentialReport {
  const report = verifyDifferentialPatch(source, patched, hunks);
  if (!report.ok) {
    if (!report.sizeMatch) {
      throw new Error(
        `Intégrité différentielle échouée : taille modifiée (${source.length} -> ${patched.length} o).`
      );
    }
    if (report.unauthorizedOffset !== null) {
      throw new Error(
        `Intégrité différentielle échouée : octet modifié hors plage autorisée à 0x${report.unauthorizedOffset.toString(16)}.`
      );
    }
    throw new Error(
      `Intégrité différentielle échouée : octet patché divergent à 0x${(report.mismatchOffset ?? 0).toString(16)}.`
    );
  }
  return report;
}

// Deterministic rollback of a patched buffer using hunk.before (requires full before bytes per hunk).
export function revertPatchHunks(patched: Uint8Array, hunks: readonly PatchHunk[]): Uint8Array {
  const normalized = normalizeHunks(hunks, patched.length);
  const restored = new Uint8Array(patched);
  for (const h of normalized) {
    if (h.before.length !== h.after.length) {
      throw new Error(
        `Annulation impossible pour le hunk 0x${h.offset.toString(16)} : before (${h.before.length} o) != after (${h.after.length} o).`
      );
    }
    restored.set(h.before, h.offset);
  }
  return restored;
}

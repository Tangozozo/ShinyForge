// Pre-download Patch Validator: independently reapplies IPS patches in memory and verifies
// bit-for-bit equality against the expected patched ROM buffer.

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
      out.fill(val, off, off + rleLen);
    } else {
      if (pos + size > patch.length) throw new Error('Données IPS tronquées.');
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

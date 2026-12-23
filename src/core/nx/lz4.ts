// Pure TypeScript LZ4 block decompressor for Nintendo Switch NSO0 segments.
// Strictly bounds-checked against decompression bombs and truncated/corrupt streams.

export const MAX_LZ4_OUT_BYTES = 128 * 1024 * 1024; // 128 MB desktop ceiling
export const MAX_LZ4_MOBILE_BYTES = 64 * 1024 * 1024; // 64 MB ceiling on <= 4 GB devices

export function resolveAdaptiveLz4Cap(): number {
  const nav = typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }) : null;
  if (nav && typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
    return MAX_LZ4_MOBILE_BYTES;
  }
  return MAX_LZ4_OUT_BYTES;
}

export function lz4DecompressBlock(
  src: Uint8Array,
  uncompressedSize: number,
  maxBytes = resolveAdaptiveLz4Cap()
): Uint8Array {
  if (!Number.isInteger(uncompressedSize) || uncompressedSize < 0 || uncompressedSize > maxBytes) {
    throw new Error(
      `Segment LZ4 trop volumineux (${uncompressedSize} o > plafond ${(maxBytes / (1024 * 1024)).toFixed(0)} Mo).`
    );
  }
  const out = new Uint8Array(uncompressedSize);
  let ip = 0;
  let op = 0;
  const srcLen = src.length;

  while (ip < srcLen) {
    const token = src[ip++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let b = 255;
      while (b === 255) {
        if (ip >= srcLen) throw new Error('Flux LZ4 tronqué (longueur littérale).');
        b = src[ip++];
        litLen += b;
        if (op + litLen > uncompressedSize) throw new Error('Débordement LZ4 (littéraux).');
      }
    }
    if (ip + litLen > srcLen || op + litLen > uncompressedSize) {
      throw new Error('Flux LZ4 tronqué ou hors bornes (copie littérale).');
    }
    out.set(src.subarray(ip, ip + litLen), op);
    ip += litLen;
    op += litLen;

    if (ip >= srcLen) break;

    if (ip + 2 > srcLen) throw new Error('Flux LZ4 tronqué (offset match).');
    const offset = src[ip] | (src[ip + 1] << 8);
    ip += 2;
    if (offset === 0 || offset > op) {
      throw new Error(`Offset LZ4 invalide (${offset} > ${op}).`);
    }

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b = 255;
      while (b === 255) {
        if (ip >= srcLen) throw new Error('Flux LZ4 tronqué (longueur match).');
        b = src[ip++];
        matchLen += b;
        if (op + matchLen > uncompressedSize) throw new Error('Débordement LZ4 (match).');
      }
    }
    if (op + matchLen > uncompressedSize) {
      throw new Error('Débordement LZ4 en sortie (match).');
    }
    let ref = op - offset;
    for (let i = 0; i < matchLen; i++) {
      out[op++] = out[ref++];
    }
  }

  if (op !== uncompressedSize) {
    throw new Error(`Flux LZ4 incomplet (${op} != ${uncompressedSize} octets attendus).`);
  }
  return out;
}

// Minimal LZ4 block encoder (literals-only or simple match) used for unit test fixtures.
export function lz4CompressBlockSimple(raw: Uint8Array): Uint8Array {
  const out: number[] = [];
  const len = raw.length;
  if (len === 0) return new Uint8Array(0);
  // Emit a single literal-only block (valid per LZ4 block spec)
  const token = Math.min(15, len) << 4;
  out.push(token);
  if (len >= 15) {
    let rem = len - 15;
    while (rem >= 255) {
      out.push(255);
      rem -= 255;
    }
    out.push(rem);
  }
  for (let i = 0; i < len; i++) out.push(raw[i]);
  return new Uint8Array(out);
}

// LZ4 block encoder with 4-byte hash back-references (exercises match copy & overlap paths in tests).
export function lz4CompressBlock(raw: Uint8Array): Uint8Array {
  const len = raw.length;
  if (len === 0) return new Uint8Array(0);
  if (len < 13) return lz4CompressBlockSimple(raw);

  const out: number[] = [];
  const head = new Int32Array(4096).fill(-1);
  const hash4 = (p: number) =>
    ((((raw[p] | (raw[p + 1] << 8) | (raw[p + 2] << 16) | (raw[p + 3] << 24)) * 2654435761) >>> 20) & 0xfff);

  let anchor = 0;
  let ip = 0;
  const limit = len - 5; // LZ4 spec: last 5 bytes are always literals

  while (ip < limit - 3) {
    const h = hash4(ip);
    const ref = head[h];
    head[h] = ip;

    if (
      ref >= 0 &&
      ip - ref <= 0xffff &&
      raw[ref] === raw[ip] &&
      raw[ref + 1] === raw[ip + 1] &&
      raw[ref + 2] === raw[ip + 2] &&
      raw[ref + 3] === raw[ip + 3]
    ) {
      let matchLen = 4;
      while (ip + matchLen < limit && raw[ref + matchLen] === raw[ip + matchLen]) {
        matchLen++;
      }
      const litLen = ip - anchor;
      const mCode = matchLen - 4;
      out.push((Math.min(15, litLen) << 4) | Math.min(15, mCode));
      if (litLen >= 15) {
        let rem = litLen - 15;
        while (rem >= 255) {
          out.push(255);
          rem -= 255;
        }
        out.push(rem);
      }
      for (let i = anchor; i < ip; i++) out.push(raw[i]);
      const offset = ip - ref;
      out.push(offset & 0xff, (offset >>> 8) & 0xff);
      if (mCode >= 15) {
        let rem = mCode - 15;
        while (rem >= 255) {
          out.push(255);
          rem -= 255;
        }
        out.push(rem);
      }
      ip += matchLen;
      anchor = ip;
      continue;
    }
    ip++;
  }

  // Final literal-only sequence
  const tailLen = len - anchor;
  out.push(Math.min(15, tailLen) << 4);
  if (tailLen >= 15) {
    let rem = tailLen - 15;
    while (rem >= 255) {
      out.push(255);
      rem -= 255;
    }
    out.push(rem);
  }
  for (let i = anchor; i < len; i++) out.push(raw[i]);
  return new Uint8Array(out);
}

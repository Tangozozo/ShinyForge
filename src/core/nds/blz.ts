// Nintendo DS BLZ (Backwards LZ77) decompressor, NitroSDK moduleParams parser,
// and standard Modbus CRC-16 for NDS ROM header validation (0x000..0x15D -> 0x15E).

const MODULE_PARAMS_SIG = [0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21];

export interface BlzDecompressResult {
  data: Uint8Array;
  // Maps decompressed offset -> compressed offset for direct literal bytes
  literalMap: Map<number, number>;
  // Set of decompressed offsets referenced by any LZ back-reference
  referenced: Set<number>;
}

export function computeNdsCrc16(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffff;
  for (let i = start; i < start + length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc & 0xffff;
}

// Find NitroSDK moduleParams comp_static_end offset inside arm9.bin
export function findCompStaticEndOffset(arm9: Uint8Array): { fieldOffset: number; value: number } | null {
  const sigLen = MODULE_PARAMS_SIG.length;
  const searchLimit = Math.min(arm9.length - sigLen, 0x4000);
  const view = new DataView(arm9.buffer, arm9.byteOffset, arm9.byteLength);

  for (let off = 0x1c; off <= searchLimit; off += 4) {
    let ok = true;
    for (let i = 0; i < sigLen; i++) {
      if (arm9[off + i] !== MODULE_PARAMS_SIG[i]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      // moduleParams starts 0x1C bytes before sig; comp_static_end is at +0x14 (off - 8)
      const fieldOffset = off - 8;
      return { fieldOffset, value: view.getUint32(fieldOffset, true) };
    }
  }
  return null;
}

export function isArm9BlzCompressed(arm9: Uint8Array, arm9RamAddr: number): boolean {
  const mp = findCompStaticEndOffset(arm9);
  if (!mp || mp.value === 0) return false;
  return mp.value === ((arm9RamAddr + arm9.length) >>> 0);
}

const DEFAULT_MAX_BLZ_OUT = 16 * 1024 * 1024;

export function blzDecompress(
  comp: Uint8Array,
  trackOffsets?: Set<number>,
  maxOutBytes = DEFAULT_MAX_BLZ_OUT
): BlzDecompressResult {
  if (comp.length < 12) {
    throw new Error('Flux BLZ invalide (trop court).');
  }
  const view = new DataView(comp.buffer, comp.byteOffset, comp.byteLength);
  const incLen = view.getUint32(comp.length - 4, true);
  const word = view.getUint32(comp.length - 8, true);
  const hdrLen = word >>> 24;
  const cmpLen = word & 0x00ffffff;

  if (cmpLen > comp.length || hdrLen < 8 || hdrLen > cmpLen) {
    throw new Error('En-tête BLZ invalide.');
  }

  const outLen = comp.length + incLen;
  if (outLen > maxOutBytes) {
    throw new Error(`Flux BLZ décompressé trop volumineux (${outLen} > ${maxOutBytes} octets).`);
  }

  const out = new Uint8Array(outLen);
  const start = comp.length - cmpLen;
  out.set(comp.subarray(0, start), 0);

  let inPos = comp.length - hdrLen;
  let outPos = outLen;

  const literalMap = new Map<number, number>();
  const referenced = new Set<number>();

  while (inPos > start) {
    inPos--;
    let flags = comp[inPos];
    for (let bit = 0; bit < 8; bit++) {
      if (inPos <= start) break;
      if ((flags & 0x80) !== 0) {
        if (inPos - 2 < start) {
          throw new Error('Flux BLZ tronqué (référence arrière incomplète).');
        }
        inPos -= 2;
        const val = (comp[inPos + 1] << 8) | comp[inPos];
        const length = (val >> 12) + 3;
        const disp = (val & 0xfff) + 3;
        for (let k = 0; k < length; k++) {
          if (outPos <= start) {
            throw new Error('Débordement BLZ (écriture avant le début du bloc).');
          }
          outPos--;
          const refPos = outPos + disp;
          if (refPos >= outLen) {
            throw new Error('Référence BLZ hors limites.');
          }
          out[outPos] = out[refPos];
          if (trackOffsets?.has(refPos)) referenced.add(refPos);
        }
      } else {
        if (outPos <= start) {
          throw new Error('Débordement BLZ (littéral hors limites).');
        }
        inPos--;
        outPos--;
        out[outPos] = comp[inPos];
        if (trackOffsets?.has(outPos)) {
          literalMap.set(outPos, inPos);
        }
      }
      flags = (flags << 1) & 0xff;
    }
  }

  if (outPos !== start) {
    throw new Error(`Flux BLZ corrompu (position finale 0x${outPos.toString(16)} != 0x${start.toString(16)}).`);
  }

  return { data: out, literalMap, referenced };
}

// Compress arm9.bin backwards using standard NDS BLZ format, preserving [0..startOff) uncompressed.
export function blzCompress(dec: Uint8Array, startOff = 0x4000): Uint8Array {
  if (!Number.isInteger(startOff) || startOff < 0 || startOff >= dec.length) {
    throw new Error('Offset de début BLZ hors limites.');
  }
  const rawLen = dec.length - startOff;
  const maxOut = startOff + rawLen + Math.ceil(rawLen / 8) + 16;
  const tmp = new Uint8Array(maxOut);
  let outPos = maxOut;

  const HASH_SIZE = 1 << 15;
  const HASH_MASK = HASH_SIZE - 1;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(rawLen).fill(-1);
  const hash3 = (p: number) => ((dec[p] << 10) ^ (dec[p - 1] << 5) ^ dec[p - 2]) & HASH_MASK;

  let inPos = dec.length;
  let insertedUpTo = dec.length;
  const insertPos = (p: number) => {
    if (p < startOff + 2) return;
    const h = hash3(p);
    prev[p - startOff] = head[h];
    head[h] = p;
  };

  // Track the exact argmax of (rawSoFar - cmpSoFar) so in-place decompression
  // (MIi_UncompressBackward) NEVER has outPos < inPos AND compression is optimal.
  let bestSaving = -1;
  let bestInPos = dec.length;
  let bestOutPos = maxOut;

  while (inPos > startOff) {
    const flagPos = --outPos;
    let flags = 0;

    for (let bit = 0; bit < 8; bit++) {
      if (inPos <= startOff) break;
      while (insertedUpTo > inPos) insertPos(--insertedUpTo);

      let bestLen = 0;
      let bestDisp = 0;
      const cur = inPos - 1;

      if (cur >= startOff + 2) {
        const h = hash3(cur);
        const maxDist = Math.min(0x1002, dec.length - 1 - cur);
        const maxLen = Math.min(18, inPos - startOff);
        let cand = head[h];
        let steps = 0;
        while (cand !== -1 && steps < 512) {
          const disp = cand - cur;
          if (disp > maxDist) break;
          if (disp >= 3) {
            let l = 0;
            while (l < maxLen && dec[cur - l] === dec[cand - l]) l++;
            if (l > bestLen) {
              bestLen = l;
              bestDisp = disp;
              if (l === maxLen) break;
            }
          }
          cand = prev[cand - startOff];
          steps++;
        }
      }

      if (bestLen >= 3) {
        flags |= 0x80 >>> bit;
        const code = ((bestLen - 3) << 12) | (bestDisp - 3);
        tmp[--outPos] = (code >> 8) & 0xff;
        tmp[--outPos] = code & 0xff;
        inPos -= bestLen;
      } else {
        tmp[--outPos] = dec[--inPos];
      }
    }
    tmp[flagPos] = flags;

    const saving = (dec.length - inPos) - (maxOut - outPos);
    if (saving >= bestSaving) {
      bestSaving = saving;
      bestInPos = inPos;
      bestOutPos = outPos;
    }
  }

  const finalStart = bestInPos;
  const cmpBodyLen = maxOut - bestOutPos;
  const unalignedTotal = finalStart + cmpBodyLen + 8;
  const padLen = (4 - (unalignedTotal & 3)) & 3;
  const totalLen = unalignedTotal + padLen;
  const result = new Uint8Array(totalLen);
  result.set(dec.subarray(0, finalStart), 0);
  result.set(tmp.subarray(bestOutPos, maxOut), finalStart);
  for (let i = 0; i < padLen; i++) result[finalStart + cmpBodyLen + i] = 0xff;

  const hdrLen = 8 + padLen;
  const cmpLen = cmpBodyLen + hdrLen;
  const incLen = dec.length - totalLen;
  if (incLen < 0 || cmpLen > 0xffffff) {
    throw new Error('Données incompressibles en BLZ (taille compressée >= taille originale).');
  }
  const view = new DataView(result.buffer);
  view.setUint32(totalLen - 8, ((hdrLen & 0xff) << 24) | (cmpLen & 0xffffff), true);
  view.setUint32(totalLen - 4, incLen, true);
  return result;
}

// Simulate true NDS hardware in-place MIi_UncompressBackward on a single shared buffer.
export function blzDecompressInPlace(comp: Uint8Array, maxOutBytes = DEFAULT_MAX_BLZ_OUT): Uint8Array {
  if (comp.length < 12) throw new Error('Flux BLZ invalide (trop court).');
  const view = new DataView(comp.buffer, comp.byteOffset, comp.byteLength);
  const incLen = view.getUint32(comp.length - 4, true);
  const word = view.getUint32(comp.length - 8, true);
  const hdrLen = word >>> 24;
  const cmpLen = word & 0x00ffffff;
  if (cmpLen > comp.length || hdrLen < 8 || hdrLen > cmpLen) {
    throw new Error('En-tête BLZ invalide.');
  }

  const outLen = comp.length + incLen;
  if (outLen > maxOutBytes) {
    throw new Error(`Flux BLZ décompressé trop volumineux (${outLen} > ${maxOutBytes} octets).`);
  }

  const start = comp.length - cmpLen;
  const ram = new Uint8Array(outLen);
  ram.set(comp, 0);

  let inPos = comp.length - hdrLen;
  let outPos = outLen;

  while (inPos > start) {
    inPos--;
    let flags = ram[inPos];
    for (let bit = 0; bit < 8; bit++) {
      if (inPos <= start) break;
      if ((flags & 0x80) !== 0) {
        if (inPos - 2 < start) {
          throw new Error('Flux BLZ tronqué (référence arrière incomplète).');
        }
        inPos -= 2;
        const val = (ram[inPos + 1] << 8) | ram[inPos];
        const length = (val >> 12) + 3;
        const disp = (val & 0xfff) + 3;
        for (let k = 0; k < length; k++) {
          if (outPos <= start) {
            throw new Error('Débordement BLZ en place (écriture avant le début du bloc).');
          }
          outPos--;
          if (outPos < inPos) {
            throw new Error(`Chevauchement BLZ en place à 0x${outPos.toString(16)} (< 0x${inPos.toString(16)}).`);
          }
          if (outPos + disp >= outLen) {
            throw new Error('Référence BLZ en place hors limites.');
          }
          ram[outPos] = ram[outPos + disp];
        }
      } else {
        if (outPos <= start) {
          throw new Error('Débordement BLZ en place (littéral hors limites).');
        }
        inPos--;
        outPos--;
        if (outPos < inPos) {
          throw new Error(`Chevauchement BLZ en place à 0x${outPos.toString(16)} (< 0x${inPos.toString(16)}).`);
        }
        ram[outPos] = ram[inPos];
      }
      flags = (flags << 1) & 0xff;
    }
  }
  if (outPos !== start) {
    throw new Error(`Flux BLZ en place corrompu (position finale 0x${outPos.toString(16)} != 0x${start.toString(16)}).`);
  }
  return ram;
}

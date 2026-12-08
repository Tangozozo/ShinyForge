// Standard IPS patch encoder (header "PATCH", 24-bit BE offset, 16-bit BE size, "EOF").

import { IPS_EOF_MARKER, IPS_MAX_OFFSET } from './constants.ts';
import { normalizeHunks } from './hunks.ts';

export interface PatchHunk {
  offset: number;
  label: string;
  before: Uint8Array;
  after: Uint8Array;
}

export function encodeIpsPatch(hunks: PatchHunk[], originalRom: Uint8Array): Uint8Array {
  const normalized = normalizeHunks(hunks);
  const chunks: Uint8Array[] = [new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48])]; // "PATCH"

  for (const hunk of normalized) {
    const off = hunk.offset;
    const data = hunk.after;

    if (off < 0 || off + data.length > IPS_MAX_OFFSET) {
      throw new Error(`Offset 0x${off.toString(16)} (${data.length} o) dépasse la limite 16 Mo du format IPS.`);
    }

    // Split into <= 0xFFFF byte records; step back 1 byte if any record offset hits "EOF" (0x454F46).
    let pos = 0;
    while (pos < data.length) {
      let recOff = off + pos;
      let maxChunk = 0xffff;
      let prependByte: number | null = null;

      if (recOff === IPS_EOF_MARKER && recOff > 0) {
        recOff -= 1;
        prependByte = pos > 0 ? data[pos - 1] : (originalRom[recOff] ?? 0);
        maxChunk = 0xfffe;
      }

      const take = Math.min(data.length - pos, maxChunk);
      const slice = data.subarray(pos, pos + take);
      const recLen = take + (prependByte !== null ? 1 : 0);
      const rec = new Uint8Array(5 + recLen);
      rec[0] = (recOff >> 16) & 0xff;
      rec[1] = (recOff >> 8) & 0xff;
      rec[2] = recOff & 0xff;
      rec[3] = (recLen >> 8) & 0xff;
      rec[4] = recLen & 0xff;
      if (prependByte !== null) {
        rec[5] = prependByte;
        rec.set(slice, 6);
      } else {
        rec.set(slice, 5);
      }
      chunks.push(rec);
      pos += take;
    }
  }

  chunks.push(new Uint8Array([0x45, 0x4f, 0x46])); // "EOF"

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

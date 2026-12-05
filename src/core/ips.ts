// Standard IPS patch encoder (header "PATCH", 24-bit BE offset, 16-bit BE size, "EOF").

export interface PatchHunk {
  offset: number;
  label: string;
  before: Uint8Array;
  after: Uint8Array;
}

const EOF_MARKER = 0x454f46; // "EOF" — must not appear as a 3-byte IPS record offset

export function encodeIpsPatch(hunks: PatchHunk[], originalRom: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48])]; // "PATCH"

  for (const hunk of hunks) {
    let off = hunk.offset;
    let data = hunk.after;

    if (off > 0xffffff) {
      throw new Error(`Offset 0x${off.toString(16)} dépasse la limite 16 Mo du format IPS.`);
    }

    // Standard IPS edge-case: if offset equals 0x454F46 ("EOF"), step back 1 byte.
    if (off === EOF_MARKER && off > 0) {
      off -= 1;
      const extended = new Uint8Array(data.length + 1);
      extended[0] = originalRom[off];
      extended.set(data, 1);
      data = extended;
    }

    // Split into <= 0xFFFF byte records
    for (let pos = 0; pos < data.length; pos += 0xffff) {
      const slice = data.subarray(pos, Math.min(data.length, pos + 0xffff));
      const recOff = off + pos;
      const rec = new Uint8Array(5 + slice.length);
      rec[0] = (recOff >> 16) & 0xff;
      rec[1] = (recOff >> 8) & 0xff;
      rec[2] = recOff & 0xff;
      rec[3] = (slice.length >> 8) & 0xff;
      rec[4] = slice.length & 0xff;
      rec.set(slice, 5);
      chunks.push(rec);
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

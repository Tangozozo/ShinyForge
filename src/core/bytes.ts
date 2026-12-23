// Minimal shared binary helpers used across GBC, GBA, NDS, 3DS, and Switch patchers.

export function readAscii(bytes: Uint8Array, start: number, len: number): string {
  if (start < 0 || len <= 0) return '';
  let out = '';
  for (let i = start; i < start + len && i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 0x20 && c <= 0x7e) out += String.fromCharCode(c);
  }
  return out.trim();
}

// Diagnostic variant preserving non-printable bytes as \xNN so corrupted headers remain visible
export function readAsciiDiagnostic(bytes: Uint8Array, start: number, len: number): string {
  if (start < 0 || len <= 0) return '';
  let out = '';
  for (let i = start; i < start + len && i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0) break;
    out += c >= 0x20 && c <= 0x7e ? String.fromCharCode(c) : `\\x${c.toString(16).padStart(2, '0')}`;
  }
  return out.trim();
}

export function u32le(word: number): Uint8Array {
  return new Uint8Array([
    word & 0xff,
    (word >>> 8) & 0xff,
    (word >>> 16) & 0xff,
    (word >>> 24) & 0xff,
  ]);
}

export function fmtWordLE(word: number): string {
  return Array.from(u32le(word), (b) => b.toString(16).padStart(2, '0')).join(' ');
}

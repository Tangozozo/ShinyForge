// Byte-pattern scanner with wildcard (`??`) support for ROM hack signature plugins.

export type BytePattern = readonly (number | null)[];

export interface ScanOptions {
  start?: number;
  end?: number;
  step?: number;
}

export function parseHexPattern(spec: string): BytePattern {
  const tokens = spec.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error('Signature hex vide.');
  }
  return tokens.map((tok) => {
    if (tok === '??' || tok === '**') return null;
    if (!/^[0-9a-fA-F]{2}$/.test(tok)) {
      throw new Error(`Octet hex invalide dans la signature : "${tok}".`);
    }
    return Number.parseInt(tok, 16);
  });
}

export function matchesAt(buf: Uint8Array, offset: number, pattern: BytePattern): boolean {
  if (offset < 0 || offset + pattern.length > buf.length) return false;
  for (let i = 0; i < pattern.length; i++) {
    const expected = pattern[i];
    if (expected !== null && buf[offset + i] !== expected) return false;
  }
  return true;
}

export function findPattern(buf: Uint8Array, pattern: BytePattern, opts: ScanOptions = {}): number | null {
  const start = Math.max(0, opts.start ?? 0);
  const limit = Math.min(buf.length, opts.end ?? buf.length) - pattern.length;
  const step = Math.max(1, opts.step ?? 1);
  for (let off = start; off <= limit; off += step) {
    if (matchesAt(buf, off, pattern)) return off;
  }
  return null;
}

export function findAllPatterns(buf: Uint8Array, pattern: BytePattern, opts: ScanOptions = {}): number[] {
  const out: number[] = [];
  const start = Math.max(0, opts.start ?? 0);
  const limit = Math.min(buf.length, opts.end ?? buf.length) - pattern.length;
  const step = Math.max(1, opts.step ?? 1);
  for (let off = start; off <= limit; off += step) {
    if (matchesAt(buf, off, pattern)) out.push(off);
  }
  return out;
}

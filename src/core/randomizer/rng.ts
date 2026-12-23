// Deterministic seedable PRNG (Mulberry32 + FNV-1a string hash) for reproducible Nuzlocke / SoulLink seeds.
// Versioned via RANDO_ALGO_VERSION so shared seeds remain reproducible across releases.

export const RANDO_ALGO_VERSION = 'v1' as const;

export class SeededRng {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'number' ? seed >>> 0 : hashSeedString(seed);
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  // Returns uniform uint32 in [0, 2^32 - 1]
  nextU32(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  // Returns unbiased uniform integer in [0, maxExclusive - 1] via rejection sampling
  nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 1 || maxExclusive > 0x100000000) {
      if (maxExclusive === 1) return 0;
      throw new Error(`Borne SeededRng.nextInt invalide : ${maxExclusive}`);
    }
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    let x = this.nextU32();
    while (x >= limit) x = this.nextU32();
    return x % maxExclusive;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('SeededRng.pick appelé sur une liste vide.');
    return items[this.nextInt(items.length)];
  }
}

export function hashSeedString(seed: string): number {
  const s = seed.trim() || 'SHINYFORGE';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function generateRandomSeedString(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(8);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < 8; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  const part1 = Array.from(buf.subarray(0, 4), (b) => chars[b % chars.length]).join('');
  const part2 = Array.from(buf.subarray(4, 8), (b) => chars[b % chars.length]).join('');
  return `${part1}-${part2}`;
}

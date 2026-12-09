// Gen 1 (Red/Blue/Yellow .gb) & Gen 2 (Gold/Silver/Crystal .gbc) multi-language Randomizer & QoL engine.
// Reuses GB global checksum (0x014E) and locates tables by binary signature (no hardcoded offsets).

import { readAscii } from '../bytes.ts';
import { computeGbGlobalChecksum } from '../gbc/patcher.ts';
import { encodeIpsPatch, type PatchHunk } from '../ips.ts';
import { findPattern, parseHexPattern } from '../plugins/matcher.ts';
import { SeededRng } from './rng.ts';
import { isRandomizerActive, matchRandomizerPreset, type RandomizerConfig } from './types.ts';

const GB_LOGO_PREFIX = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b];

// Exact Gen 1 National Dex (1..151) -> Internal Species ID mapping (zero MissingNo / glitch IDs)
export const G1_DEX_TO_INTERNAL: readonly number[] = [
  0x99, 0x09, 0x9a, 0xb0, 0xb2, 0xb4, 0xb1, 0xb3, 0x1c, 0x7b,
  0x7c, 0x7d, 0x70, 0x71, 0x72, 0x24, 0x96, 0x97, 0xa5, 0xa6,
  0x05, 0x23, 0x6c, 0x2d, 0x54, 0x55, 0x60, 0x61, 0x0f, 0xa8,
  0x10, 0x03, 0xa7, 0x07, 0x04, 0x8e, 0x52, 0x53, 0x64, 0x65,
  0x6b, 0x82, 0xb9, 0xba, 0xbb, 0x6d, 0x2e, 0x41, 0x77, 0x3b,
  0x76, 0x4d, 0x90, 0x2f, 0x80, 0x39, 0x75, 0x21, 0x14, 0x47,
  0x6e, 0x6f, 0x94, 0x26, 0x95, 0x6a, 0x29, 0x7e, 0xbc, 0xbd,
  0xbe, 0x18, 0x9b, 0xa9, 0x27, 0x31, 0xa3, 0xa4, 0x25, 0x08,
  0xad, 0x36, 0x40, 0x46, 0x74, 0x3a, 0x78, 0x0d, 0x88, 0x17,
  0x8b, 0x19, 0x93, 0x0e, 0x22, 0x30, 0x81, 0x4e, 0x8a, 0x06,
  0x8d, 0x0c, 0x0a, 0x11, 0x91, 0x2b, 0x2c, 0x0b, 0x37, 0x8f,
  0x12, 0x01, 0x28, 0x1e, 0x02, 0x5c, 0x5d, 0x9d, 0x9e, 0x1b,
  0x98, 0x2a, 0x1a, 0x48, 0x35, 0x33, 0x1d, 0x3c, 0x85, 0x16,
  0x13, 0x4c, 0x66, 0x69, 0x68, 0x67, 0xaa, 0x62, 0x63, 0x5a,
  0x5b, 0xab, 0x84, 0x4a, 0x4b, 0x49, 0x58, 0x59, 0x42, 0x83,
  0x15,
];

const G1_VALID_INTERNAL_SET = new Set(G1_DEX_TO_INTERNAL);
const G1_LEGENDARY_INTERNAL = new Set([0x4a, 0x4b, 0x49, 0x83, 0x15]); // Articuno, Zapdos, Moltres, Mewtwo, Mew
const G1_TRADE_TARGETS = [0x95, 0x7e, 0x31, 0x0e]; // Alakazam, Machamp, Golem, Gengar

const G1_BULB_STATS = parseHexPattern('01 2d 31 31 2d 41'); // Dex#1, HP 45, Atk 49, Def 49, Spd 45, Spc 65
const G1_IVY_STATS = parseHexPattern('02 3c 3e 3f 3c 50');

// Gen 2 (GSC) constants: species IDs 1..251 match National Dex directly
const G2_LEGENDARIES = new Set([144, 145, 146, 150, 151, 243, 244, 245, 249, 250, 251]);
const G2_TRADE_TARGETS = new Set([65, 68, 76, 94, 186, 199, 208, 212, 230, 233]);
const G2_BULB_STATS = parseHexPattern('01 2d 31 31 2d 41 41'); // Dex#1, HP 45, Atk 49, Def 49, Spd 45, SpA 65, SpD 65
const G2_IVY_STATS = parseHexPattern('02 3c 3e 3f 3c 50 50');

export interface GbGen1Header {
  title: string;
  gameName: string;
  isYellow: boolean;
  sizeBytes: number;
}

export interface GbRandomizerTables {
  gen: 1 | 2;
  baseStatsOffset: number | null;
  tradeEvoOffsets: number[];
  wildBlockOffsets: number[];      // G1: 20-byte blocks (10 × [lvl, sp]), G2: 42-byte grass blocks (21 × [lvl, sp])
  waterWildBlockOffsets?: number[]; // G2: 6-byte water blocks (3 × [lvl, sp])
}

const G1_VALID_TYPES: readonly number[] = [0, 1, 2, 3, 4, 5, 7, 8, 20, 21, 22, 23, 24, 25, 26];
const G2_VALID_TYPES: readonly number[] = [0, 1, 2, 3, 4, 5, 7, 8, 9, 20, 21, 22, 23, 24, 25, 26, 27];

export interface GbRandomizerSummary {
  tradeEvosFixed: number;
  catchRatesRaised: number;
  statsShuffled: number;
  typesRandomized: number;
  wildSlotsChanged: number;
}

export interface GbRandomizerResult {
  patched: Uint8Array;
  ipsPatch: Uint8Array;
  hunks: PatchHunk[];
  summary: GbRandomizerSummary;
  spoilerLog: string;
}

export function detectGbGen1Header(bytes: Uint8Array): GbGen1Header | null {
  if (bytes.length < 0x8000) return null;
  if (!GB_LOGO_PREFIX.every((b, i) => bytes[0x0104 + i] === b)) return null;
  const title = readAscii(bytes, 0x0134, 15).toUpperCase();
  if (title.includes('YELLOW') || title.includes('JAUNE')) {
    return { title, gameName: 'Pokémon Jaune (G1)', isYellow: true, sizeBytes: bytes.length };
  }
  if (title.includes('RED') || title.includes('ROUGE')) {
    return { title, gameName: 'Pokémon Rouge (G1)', isYellow: false, sizeBytes: bytes.length };
  }
  if (title.includes('BLUE') || title.includes('BLEU') || title.includes('GREEN') || title.includes('VERT')) {
    return { title, gameName: 'Pokémon Bleu (G1)', isYellow: false, sizeBytes: bytes.length };
  }
  return null;
}

export function scanGbGen1Tables(bytes: Uint8Array): GbRandomizerTables {
  // 1. BaseStats (28 bytes/entry, 150 entries + Mew)
  let baseStatsOffset: number | null = null;
  let pos = 0x4000;
  while (pos < bytes.length - 28 * 150) {
    const hit = findPattern(bytes, G1_BULB_STATS, { start: pos });
    if (hit === null) break;
    if (findPattern(bytes, G1_IVY_STATS, { start: hit + 28, end: hit + 28 + G1_IVY_STATS.length }) !== null) {
      baseStatsOffset = hit;
      break;
    }
    pos = hit + 1;
  }

  // 2. The 4 G1 trade evolutions: `03 01 <target>` (`EV_TRADE = 3, minLevel = 1, target`)
  const tradeEvoOffsets: number[] = [];
  for (const target of G1_TRADE_TARGETS) {
    const off = findPattern(bytes, [0x03, 0x01, target, 0x00], { start: 0x4000 });
    if (off !== null) tradeEvoOffsets.push(off);
  }

  // 3. Wild encounter 10-slot blocks (`rate` 1..60 followed by 10 pairs of [lvl 2..70, valid G1 internal ID])
  const wildBlockOffsets: number[] = [];
  for (let off = 0x4000; off <= bytes.length - 21; off++) {
    const rate = bytes[off];
    if (rate < 1 || rate > 60) continue;
    let ok = true;
    for (let i = 0; i < 10; i++) {
      const lvl = bytes[off + 1 + i * 2];
      const sp = bytes[off + 2 + i * 2];
      if (lvl < 2 || lvl > 70 || !G1_VALID_INTERNAL_SET.has(sp)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      wildBlockOffsets.push(off + 1);
      off += 20;
    }
  }

  return { gen: 1, baseStatsOffset, tradeEvoOffsets, wildBlockOffsets };
}

export function scanGbcGen2Tables(bytes: Uint8Array): GbRandomizerTables {
  // 1. BaseStats (32 bytes/entry, 251 entries)
  let baseStatsOffset: number | null = null;
  let pos = 0x4000;
  while (pos < bytes.length - 32 * 251) {
    const hit = findPattern(bytes, G2_BULB_STATS, { start: pos });
    if (hit === null) break;
    if (findPattern(bytes, G2_IVY_STATS, { start: hit + 32, end: hit + 32 + G2_IVY_STATS.length }) !== null) {
      baseStatsOffset = hit;
      break;
    }
    pos = hit + 1;
  }

  // 2. G2 trade evolutions (`05 <itemOrFF> <target> 00` inside EvosAttacks)
  const tradeEvoOffsets: number[] = [];
  for (let off = 0x4000; off <= bytes.length - 4; off++) {
    if (bytes[off] === 0x05 && G2_TRADE_TARGETS.has(bytes[off + 2]) && bytes[off + 3] === 0x00) {
      const param = bytes[off + 1];
      if (param === 0xff || (param >= 1 && param <= 0xbf)) {
        tradeEvoOffsets.push(off);
      }
    }
  }

  // 3. G2 grass wild tables (`JohtoGrassWildMons` / `KantoGrassWildMons`):
  // 0xFF-terminated contiguous runs of 47-byte entries with unique (group, map) pairs:
  // [group 1..26, map 1..100, 3 rates 1..50, 21 × (lvl 2..70, sp 1..251)]
  const isG2GrassEntry = (off: number): boolean => {
    if (off + 47 > bytes.length) return false;
    const grp = bytes[off];
    const map = bytes[off + 1];
    if (grp < 1 || grp > 26 || map < 1 || map > 100) return false;
    if (bytes[off + 2] < 1 || bytes[off + 2] > 50) return false;
    if (bytes[off + 3] < 1 || bytes[off + 3] > 50) return false;
    if (bytes[off + 4] < 1 || bytes[off + 4] > 50) return false;
    for (let i = 0; i < 21; i++) {
      const lvl = bytes[off + 5 + i * 2];
      const sp = bytes[off + 6 + i * 2];
      if (lvl < 2 || lvl > 70 || sp < 1 || sp > 251) return false;
    }
    return true;
  };
  const grassRuns: { bank: number; offsets: number[]; rawStart: number; rawEnd: number }[] = [];
  for (let off = 0x4000; off <= bytes.length - 47 * 3 - 1; off++) {
    if (!isG2GrassEntry(off) || !isG2GrassEntry(off + 47) || !isG2GrassEntry(off + 94)) continue;
    const bank = off >>> 14;
    const seenMaps = new Set<number>();
    const offsets: number[] = [];
    let cur = off;
    while ((cur >>> 14) === bank && isG2GrassEntry(cur)) {
      const key = (bytes[cur] << 8) | bytes[cur + 1];
      if (seenMaps.has(key)) break;
      seenMaps.add(key);
      offsets.push(cur + 5);
      cur += 47;
    }
    if (offsets.length >= 3 && cur < bytes.length && bytes[cur] === 0xff) {
      grassRuns.push({ bank, offsets, rawStart: off, rawEnd: cur });
      off = cur;
    }
  }
  const hasRealGrass = grassRuns.some((r) => r.offsets.length >= 8);
  const selectedGrass = hasRealGrass ? grassRuns.filter((r) => r.offsets.length >= 8) : grassRuns;
  const wildBlockOffsets: number[] = [];
  const grassBanks = new Set<number>();
  const grassCovered = new Set<number>();
  for (const run of selectedGrass) {
    grassBanks.add(run.bank);
    wildBlockOffsets.push(...run.offsets);
    for (let b = run.rawStart; b <= run.rawEnd; b++) grassCovered.add(b);
  }

  // 4. G2 water wild tables (`JohtoWaterWildMons` / `KantoWaterWildMons`):
  // 0xFF-terminated contiguous runs of 9-byte entries in the same bank as grass tables (when present),
  // strictly disjoint from grassCovered so hunks can never overlap.
  const isG2WaterEntry = (off: number): boolean => {
    if (off + 9 > bytes.length) return false;
    for (let b = off; b < off + 9; b++) {
      if (grassCovered.has(b)) return false;
    }
    const grp = bytes[off];
    const map = bytes[off + 1];
    const rate = bytes[off + 2];
    if (grp < 1 || grp > 26 || map < 1 || map > 100 || rate < 1 || rate > 50) return false;
    for (let i = 0; i < 3; i++) {
      const lvl = bytes[off + 3 + i * 2];
      const sp = bytes[off + 4 + i * 2];
      if (lvl < 2 || lvl > 70 || sp < 1 || sp > 251) return false;
    }
    return true;
  };
  const waterRuns: { bank: number; offsets: number[] }[] = [];
  for (let off = 0x4000; off <= bytes.length - 9 * 3 - 1; off++) {
    const bank = off >>> 14;
    if (grassBanks.size > 0 && !grassBanks.has(bank)) {
      off = ((bank + 1) << 14) - 1;
      continue;
    }
    if (!isG2WaterEntry(off) || !isG2WaterEntry(off + 9) || !isG2WaterEntry(off + 18)) continue;
    const seenMaps = new Set<number>();
    const offsets: number[] = [];
    let cur = off;
    while ((cur >>> 14) === bank && isG2WaterEntry(cur)) {
      const key = (bytes[cur] << 8) | bytes[cur + 1];
      if (seenMaps.has(key)) break;
      seenMaps.add(key);
      offsets.push(cur + 3);
      cur += 9;
    }
    if (offsets.length >= 3 && cur < bytes.length && bytes[cur] === 0xff) {
      waterRuns.push({ bank, offsets });
      off = cur;
    }
  }
  const hasRealWater = waterRuns.some((r) => r.offsets.length >= 8);
  const selectedWater = hasRealWater ? waterRuns.filter((r) => r.offsets.length >= 8) : waterRuns;
  const waterWildBlockOffsets = selectedWater.flatMap((r) => r.offsets);

  return { gen: 2, baseStatsOffset, tradeEvoOffsets, wildBlockOffsets, waterWildBlockOffsets };
}

export function applyGbRandomizer(
  sourceBytes: Uint8Array,
  tables: GbRandomizerTables,
  config: RandomizerConfig,
  finalizeChecksum = true
): GbRandomizerResult {
  const patched = new Uint8Array(sourceBytes);
  const hunks: PatchHunk[] = [];
  const summary: GbRandomizerSummary = {
    tradeEvosFixed: 0,
    catchRatesRaised: 0,
    statsShuffled: 0,
    typesRandomized: 0,
    wildSlotsChanged: 0,
  };

  if (!isRandomizerActive(config)) {
    return { patched, ipsPatch: new Uint8Array(0), hunks, summary, spoilerLog: '' };
  }

  const rng = new SeededRng(config.seed);

  // 1. Remove trade evolutions (3-byte in-place replacement: `01 25 <target>` = Level 37)
  if (config.removeTradeEvos && tables.tradeEvoOffsets.length > 0) {
    for (const off of tables.tradeEvoOffsets) {
      const before = sourceBytes.slice(off, off + 3);
      patched[off] = 0x01; // EV_LEVEL / EVOLVE_LEVEL
      patched[off + 1] = 37;
      hunks.push({
        offset: off,
        label: `QoL G${tables.gen} : évolution par échange → Niv. 37`,
        before,
        after: patched.slice(off, off + 3),
      });
      summary.tradeEvosFixed++;
    }
  }

  // 2. BaseStats: minimum catch rate, shuffled base stats (BST preserved), random types
  if (
    (config.minCatchRate > 0 || config.shuffleBaseStats || config.randomizeTypes) &&
    tables.baseStatsOffset !== null
  ) {
    const stride = tables.gen === 1 ? 28 : 32;
    const count = tables.gen === 1 ? 150 : 251;
    const statCount = tables.gen === 1 ? 5 : 6;
    const type1Off = tables.gen === 1 ? 6 : 7;
    const catchOff = tables.gen === 1 ? 8 : 9;
    const validTypes = tables.gen === 1 ? G1_VALID_TYPES : G2_VALID_TYPES;
    const beforeBs = sourceBytes.slice(tables.baseStatsOffset, tables.baseStatsOffset + stride * count);

    for (let i = 0; i < count; i++) {
      const base = tables.baseStatsOffset + i * stride;
      if (base + stride > patched.length) continue;
      if (config.shuffleBaseStats) {
        const stats: number[] = [];
        for (let k = 0; k < statCount; k++) stats.push(patched[base + 1 + k]);
        for (let k = stats.length - 1; k > 0; k--) {
          const j = rng.nextInt(k + 1);
          [stats[k], stats[j]] = [stats[j], stats[k]];
        }
        for (let k = 0; k < statCount; k++) patched[base + 1 + k] = stats[k];
        summary.statsShuffled++;
      }
      if (config.randomizeTypes) {
        const t1 = rng.pick(validTypes);
        const dual = rng.nextInt(100) < 45;
        let t2 = t1;
        if (dual) {
          do {
            t2 = rng.pick(validTypes);
          } while (t2 === t1);
        }
        patched[base + type1Off] = t1;
        patched[base + type1Off + 1] = t2;
        summary.typesRandomized++;
      }
      if (config.minCatchRate > 0 && patched[base + catchOff] < config.minCatchRate) {
        patched[base + catchOff] = Math.min(255, config.minCatchRate);
        summary.catchRatesRaised++;
      }
    }
    if (summary.catchRatesRaised > 0 || summary.statsShuffled > 0 || summary.typesRandomized > 0) {
      hunks.push({
        offset: tables.baseStatsOffset,
        label: `BaseStats G${tables.gen} (${summary.statsShuffled} stats, ${summary.typesRandomized} types, ${summary.catchRatesRaised} capture)`,
        before: beforeBs,
        after: patched.slice(tables.baseStatsOffset, tables.baseStatsOffset + stride * count),
      });
    }
  }

  // 3. G1 / G2 Wild Encounters
  if (tables.gen === 1 && config.wilds !== 'off' && tables.wildBlockOffsets.length > 0) {
    const pool = config.noLegendariesInWilds
      ? G1_DEX_TO_INTERNAL.filter((id) => !G1_LEGENDARY_INTERNAL.has(id))
      : G1_DEX_TO_INTERNAL;
    for (const blockOff of tables.wildBlockOffsets) {
      const before = sourceBytes.slice(blockOff, blockOff + 20);
      for (let i = 0; i < 10; i++) {
        patched[blockOff + i * 2 + 1] = rng.pick(pool);
        summary.wildSlotsChanged++;
      }
      hunks.push({
        offset: blockOff,
        label: `Sauvages G1 @ 0x${blockOff.toString(16).toUpperCase()} (10 slots)`,
        before,
        after: patched.slice(blockOff, blockOff + 20),
      });
    }
  } else if (
    tables.gen === 2 &&
    config.wilds !== 'off' &&
    (tables.wildBlockOffsets.length > 0 || (tables.waterWildBlockOffsets?.length ?? 0) > 0)
  ) {
    const pool: number[] = [];
    for (let sp = 1; sp <= 251; sp++) {
      if (config.noLegendariesInWilds && G2_LEGENDARIES.has(sp)) continue;
      pool.push(sp);
    }
    const bstBySpecies = new Map<number, number>();
    if (config.wilds === 'similar-bst' && tables.baseStatsOffset !== null) {
      for (let sp = 1; sp <= 251; sp++) {
        const base = tables.baseStatsOffset + (sp - 1) * 32;
        if (base + 7 > sourceBytes.length) break;
        let bst = 0;
        for (let k = 1; k <= 6; k++) bst += sourceBytes[base + k];
        bstBySpecies.set(sp, bst);
      }
    }
    const pickG2Species = (origSp: number): number => {
      if (config.wilds === 'similar-bst' && bstBySpecies.size > 0) {
        const targetBst = bstBySpecies.get(origSp);
        if (targetBst) {
          const lo = targetBst * 0.85;
          const hi = targetBst * 1.15;
          const near = pool.filter((sp) => {
            const b = bstBySpecies.get(sp);
            return b !== undefined && b >= lo && b <= hi;
          });
          if (near.length > 0) return rng.pick(near);
        }
      }
      return rng.pick(pool);
    };
    for (const blockOff of tables.wildBlockOffsets) {
      const before = sourceBytes.slice(blockOff, blockOff + 42);
      for (let i = 0; i < 21; i++) {
        const spOff = blockOff + i * 2 + 1;
        patched[spOff] = pickG2Species(patched[spOff]);
        summary.wildSlotsChanged++;
      }
      hunks.push({
        offset: blockOff,
        label: `Sauvages G2 @ 0x${blockOff.toString(16).toUpperCase()} (21 slots)`,
        before,
        after: patched.slice(blockOff, blockOff + 42),
      });
    }
    for (const blockOff of tables.waterWildBlockOffsets ?? []) {
      const before = sourceBytes.slice(blockOff, blockOff + 6);
      for (let i = 0; i < 3; i++) {
        const spOff = blockOff + i * 2 + 1;
        patched[spOff] = pickG2Species(patched[spOff]);
        summary.wildSlotsChanged++;
      }
      hunks.push({
        offset: blockOff,
        label: `Sauvages Eau G2 @ 0x${blockOff.toString(16).toUpperCase()} (3 slots)`,
        before,
        after: patched.slice(blockOff, blockOff + 6),
      });
    }
  }

  if (finalizeChecksum && hunks.length > 0) {
    const csum = computeGbGlobalChecksum(patched);
    const csumBytes = new Uint8Array([(csum >> 8) & 0xff, csum & 0xff]);
    hunks.push({
      offset: 0x014e,
      label: `Checksum global GB/GBC (0x014E–0x014F)`,
      before: sourceBytes.slice(0x014e, 0x0150),
      after: csumBytes,
    });
    patched.set(csumBytes, 0x014e);
  }

  const ipsPatch = finalizeChecksum && hunks.length > 0 ? encodeIpsPatch(hunks, sourceBytes) : new Uint8Array(0);
  const preset = matchRandomizerPreset(config);
  const spoilerLog = [
    `=== ShinyForge v3.0 — Spoiler Log (G${tables.gen} ${tables.gen === 1 ? 'Game Boy' : 'GBC'}) ===`,
    `Seed   : ${config.seed}`,
    `Preset : ${preset}`,
    `Évolutions par échange converties (Niv. 37) : ${summary.tradeEvosFixed}`,
    `Stats de base mélangées (BST intact)        : ${summary.statsShuffled}`,
    `Types randomisés                            : ${summary.typesRandomized}`,
    `Taux de capture relevés                     : ${summary.catchRatesRaised}`,
    `Slots sauvages randomisés                   : ${summary.wildSlotsChanged}`,
    '',
  ].join('\n');

  return { patched, ipsPatch, hunks, summary, spoilerLog };
}

export { G2_LEGENDARIES };

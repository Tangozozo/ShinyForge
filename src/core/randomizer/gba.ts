// Gen 3 GBA (Ruby/Sapphire/Emerald/FireRed/LeafGreen) multi-language Randomizer & QoL engine.
// Locates gBaseStats, gEvolutionTable, starters, gWildMonHeaders, and gTrainers by binary signature
// (works across FR/EN/DE/ES/IT/JP without hardcoded offset tables).

import type { PatchHunk } from '../ips.ts';
import { findPattern, parseHexPattern } from '../plugins/matcher.ts';
import { SeededRng } from './rng.ts';
import { isRandomizerActive, matchRandomizerPreset, type RandomizerConfig } from './types.ts';
import { pickAcyclicEvolutionTarget, validateEvolutionGraph, type EvolutionGraph } from './validator.ts';

const GEN3_SPECIES_COUNT = 412; // 0..411 (252..276 are unused "??????????" slots)
const BASE_STAT_SIZE = 28;
const EVO_SLOTS_PER_SPECIES = 5;
const EVO_ENTRY_SIZE = 8;
const EVO_STRIDE = EVO_SLOTS_PER_SPECIES * EVO_ENTRY_SIZE; // 40 bytes
const GEN3_MAX_ABILITY = 77;
const BANNED_ABILITIES = new Set([25, 54]); // 25 = Wonder Guard, 54 = Truant
// Valid Gen 3 type IDs (17 types, excluding 9 = TYPE_MYSTERY "???")
const GEN3_VALID_TYPES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17];

// Exact Gen 3 internal species IDs for legendaries / mythicals (21 species)
const GEN3_LEGENDARIES = new Set([
  144, 145, 146, 150, 151,
  243, 244, 245, 249, 250, 251,
  401, 402, 403, 404, 405, 406, 407, 408, 409, 410,
]);

export const GEN3_VALID_SPECIES: readonly number[] = (() => {
  const out: number[] = [];
  for (let i = 1; i <= 251; i++) out.push(i);
  for (let i = 277; i <= 411; i++) out.push(i);
  return out;
})();

export function isValidGen3Species(id: number): boolean {
  return (id >= 1 && id <= 251) || (id >= 277 && id <= 411);
}

// Bulbasaur (species 1) base stats + type1/type2/catchRate/expYield (universal across all G3 languages)
const BULBASAUR_STATS_SIG = parseHexPattern('2d 31 31 2d 41 41 0c 03 2d 40');
const IVYSAUR_STATS_SIG = parseHexPattern('3c 3e 3f 3c 50 50 0c 03 2d 8d');

// Bulbasaur -> Ivysaur (lvl 16) and Ivysaur -> Venusaur (lvl 32) evolution entries
const BULBASAUR_EVO_SIG = parseHexPattern('04 00 10 00 02 00 00 00');
const IVYSAUR_EVO_SIG = parseHexPattern('04 00 20 00 03 00 00 00');

// R/S/E sStarterMon = [Treecko (277), Torchic (280), Mudkip (283)]
const RSE_STARTERS_SIG = parseHexPattern('15 01 18 01 1b 01');
// FRLG Oak's Lab starter scripts: `setvar 0x4001, 0/1/2; setvar 0x4002, playerStarter; setvar 0x4003, rivalStarter`
const FRLG_LAB_BULB_SIG = parseHexPattern('16 01 40 00 00 16 02 40 01 00 16 03 40 04 00');
const FRLG_LAB_SQUI_SIG = parseHexPattern('16 01 40 01 00 16 02 40 07 00 16 03 40 01 00');
const FRLG_LAB_CHAR_SIG = parseHexPattern('16 01 40 02 00 16 02 40 04 00 16 03 40 07 00');
// Fallback FRLG/hack `givemon species, 5, 0`
const FRLG_BULB_SIG = parseHexPattern('79 01 00 05 00 00');
const FRLG_CHAR_SIG = parseHexPattern('79 04 00 05 00 00');
const FRLG_SQUI_SIG = parseHexPattern('79 07 00 05 00 00');

export interface GbaRandomizerTables {
  baseStatsOffset: number | null;
  evolutionTableOffset: number | null;
  starterOffsets: number[] | null;
  wildHeadersOffset: number | null;
  wildHeaderCount: number;
  trainersOffset: number | null;
  trainerCount: number;
}

export interface GbaRandomizerSummary {
  tradeEvosFixed: number;
  evosRandomized: number;
  catchRatesRaised: number;
  statsShuffled: number;
  typesRandomized: number;
  abilitiesChanged: number;
  starters: { before: number; after: number }[];
  wildSlotsChanged: number;
  trainerMonsChanged: number;
}

export interface GbaRandomizerResult {
  patched: Uint8Array;
  hunks: PatchHunk[];
  summary: GbaRandomizerSummary;
  spoilerLog: string;
}

function readRomPtr(view: DataView, off: number, romLen: number): number | null {
  if (off < 0 || off + 4 > romLen) return null;
  const ptr = view.getUint32(off, true);
  if ((ptr & 0xff000000) !== 0x08000000 && (ptr & 0xff000000) !== 0x09000000) return null;
  const romOff = ptr - 0x08000000;
  return romOff >= 0 && romOff < romLen ? romOff : null;
}

function findBaseStatsOffset(bytes: Uint8Array): number | null {
  let pos = 0x1000;
  while (pos < bytes.length - BASE_STAT_SIZE * GEN3_SPECIES_COUNT) {
    const hit = findPattern(bytes, BULBASAUR_STATS_SIG, { start: pos, step: 4 });
    if (hit === null) return null;
    const next = findPattern(bytes, IVYSAUR_STATS_SIG, {
      start: hit + BASE_STAT_SIZE,
      end: hit + BASE_STAT_SIZE + IVYSAUR_STATS_SIG.length,
    });
    if (next !== null && hit >= BASE_STAT_SIZE) return hit - BASE_STAT_SIZE;
    pos = hit + 4;
  }
  return null;
}

function findEvolutionTableOffset(bytes: Uint8Array): number | null {
  let pos = 0x1000;
  while (pos < bytes.length - EVO_STRIDE * GEN3_SPECIES_COUNT) {
    const hit = findPattern(bytes, BULBASAUR_EVO_SIG, { start: pos, step: 4 });
    if (hit === null) return null;
    const next = findPattern(bytes, IVYSAUR_EVO_SIG, {
      start: hit + EVO_STRIDE,
      end: hit + EVO_STRIDE + IVYSAUR_EVO_SIG.length,
    });
    if (next !== null && hit >= EVO_STRIDE) return hit - EVO_STRIDE;
    pos = hit + 4;
  }
  return null;
}

function findStarterOffsets(bytes: Uint8Array, gameCode: string): number[] | null {
  const family = gameCode.slice(0, 3);
  if (family === 'BPR' || family === 'BPG') {
    // 1. Official Oak's Lab VAR_TEMP_2 starter table (universal across FR/EN/DE/ES/IT/JP)
    const lb = findPattern(bytes, FRLG_LAB_BULB_SIG, { start: 0x1000 });
    if (lb !== null) {
      const winStart = Math.max(0x1000, lb - 0x400);
      const winEnd = Math.min(bytes.length, lb + 0x400);
      const ls = findPattern(bytes, FRLG_LAB_SQUI_SIG, { start: winStart, end: winEnd });
      const lc = findPattern(bytes, FRLG_LAB_CHAR_SIG, { start: winStart, end: winEnd });
      if (ls !== null && lc !== null) return [lb + 8, lc + 8, ls + 8];
    }
    // 2. Fallback: scan every `givemon` Bulbasaur match for a nearby Charmander + Squirtle triplet
    let pos = 0x1000;
    while (pos < bytes.length) {
      const b = findPattern(bytes, FRLG_BULB_SIG, { start: pos });
      if (b === null) return null;
      const winStart = Math.max(0x1000, b - 0x400);
      const winEnd = Math.min(bytes.length, b + 0x400);
      const c = findPattern(bytes, FRLG_CHAR_SIG, { start: winStart, end: winEnd });
      const s = findPattern(bytes, FRLG_SQUI_SIG, { start: winStart, end: winEnd });
      if (c !== null && s !== null) return [b + 1, c + 1, s + 1];
      pos = b + 1;
    }
    return null;
  }
  const hit = findPattern(bytes, RSE_STARTERS_SIG, { start: 0x1000, step: 2 });
  return hit !== null ? [hit, hit + 2, hit + 4] : null;
}

function isValidWildInfo(view: DataView, infoOff: number, slots: number, romLen: number): boolean {
  if (infoOff + 8 > romLen) return false;
  const arrOff = readRomPtr(view, infoOff + 4, romLen);
  if (arrOff === null || arrOff + slots * 4 > romLen) return false;
  for (let i = 0; i < slots; i++) {
    const minL = view.getUint8(arrOff + i * 4);
    const maxL = view.getUint8(arrOff + i * 4 + 1);
    const sp = view.getUint16(arrOff + i * 4 + 2, true);
    if (minL < 1 || maxL < minL || maxL > 100 || !isValidGen3Species(sp)) return false;
  }
  return true;
}

function isValidWildHeader(view: DataView, off: number, romLen: number): boolean {
  if (off + 20 > romLen) return false;
  const mapGroup = view.getUint8(off);
  const mapNum = view.getUint8(off + 1);
  if (mapGroup === 0xff && mapNum === 0xff) return false;
  if (view.getUint16(off + 2, true) !== 0) return false;
  const slotCounts = [12, 5, 5, 10];
  let nonNull = 0;
  for (let k = 0; k < 4; k++) {
    const rawPtr = view.getUint32(off + 4 + k * 4, true);
    if (rawPtr === 0) continue;
    const infoOff = readRomPtr(view, off + 4 + k * 4, romLen);
    if (infoOff === null || !isValidWildInfo(view, infoOff, slotCounts[k], romLen)) return false;
    nonNull++;
  }
  return nonNull > 0;
}

function findWildHeaders(bytes: Uint8Array): { offset: number; count: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let off = 0x1000; off <= bytes.length - 20 * 5; off += 4) {
    if (!isValidWildHeader(view, off, bytes.length)) continue;
    let count = 1;
    let cur = off + 20;
    while (cur + 20 <= bytes.length && count < 300) {
      if (bytes[cur] === 0xff && bytes[cur + 1] === 0xff) {
        if (count >= 4) return { offset: off, count };
        break;
      }
      if (!isValidWildHeader(view, cur, bytes.length)) break;
      count++;
      cur += 20;
    }
  }
  return null;
}

function isValidTrainerEntry(view: DataView, off: number, romLen: number): boolean {
  if (off + 40 > romLen) return false;
  const flags = view.getUint8(off);
  const partySize = view.getUint8(off + 32);
  if (flags > 3 || partySize < 1 || partySize > 6) return false;
  const partyOff = readRomPtr(view, off + 36, romLen);
  if (partyOff === null) return false;
  const stride = (flags & 1) !== 0 ? 16 : 8;
  if (partyOff + partySize * stride > romLen) return false;
  for (let i = 0; i < partySize; i++) {
    const lvl = view.getUint16(partyOff + i * stride + 2, true);
    const sp = view.getUint16(partyOff + i * stride + 4, true);
    if (lvl < 1 || lvl > 100 || !isValidGen3Species(sp)) return false;
  }
  return true;
}

function findTrainersTable(bytes: Uint8Array): { offset: number; count: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let off = 0x1000; off <= bytes.length - 40 * 10; off += 4) {
    if (!isValidTrainerEntry(view, off, bytes.length)) continue;
    let count = 1;
    let cur = off + 40;
    while (cur + 40 <= bytes.length && count < 900) {
      if (!isValidTrainerEntry(view, cur, bytes.length)) break;
      count++;
      cur += 40;
    }
    if (count >= 5) return { offset: off, count };
  }
  return null;
}

export function scanGbaRandomizerTables(bytes: Uint8Array, gameCode: string): GbaRandomizerTables {
  const baseStatsOffset = findBaseStatsOffset(bytes);
  const evolutionTableOffset = findEvolutionTableOffset(bytes);
  const starterOffsets = findStarterOffsets(bytes, gameCode);
  const wilds = findWildHeaders(bytes);
  const trainers = findTrainersTable(bytes);
  return {
    baseStatsOffset,
    evolutionTableOffset,
    starterOffsets,
    wildHeadersOffset: wilds?.offset ?? null,
    wildHeaderCount: wilds?.count ?? 0,
    trainersOffset: trainers?.offset ?? null,
    trainerCount: trainers?.count ?? 0,
  };
}

function readBstMap(bytes: Uint8Array, baseStatsOffset: number): Map<number, number> {
  const map = new Map<number, number>();
  for (const sp of GEN3_VALID_SPECIES) {
    const o = baseStatsOffset + sp * BASE_STAT_SIZE;
    if (o + 6 <= bytes.length) {
      map.set(sp, bytes[o] + bytes[o + 1] + bytes[o + 2] + bytes[o + 3] + bytes[o + 4] + bytes[o + 5]);
    }
  }
  return map;
}

function computeThreeStageStarters(bytes: Uint8Array, evoOffset: number): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const evolvesTo = new Map<number, number[]>();
  const isEvolved = new Set<number>();
  for (const sp of GEN3_VALID_SPECIES) {
    const base = evoOffset + sp * EVO_STRIDE;
    if (base + EVO_STRIDE > bytes.length) continue;
    for (let s = 0; s < EVO_SLOTS_PER_SPECIES; s++) {
      const method = view.getUint16(base + s * EVO_ENTRY_SIZE, true);
      const target = view.getUint16(base + s * EVO_ENTRY_SIZE + 4, true);
      if (method !== 0 && isValidGen3Species(target)) {
        const list = evolvesTo.get(sp) ?? [];
        list.push(target);
        evolvesTo.set(sp, list);
        isEvolved.add(target);
      }
    }
  }
  const result: number[] = [];
  for (const sp of GEN3_VALID_SPECIES) {
    if (isEvolved.has(sp)) continue;
    const stage2 = evolvesTo.get(sp);
    if (!stage2) continue;
    if (stage2.some((s2) => (evolvesTo.get(s2)?.length ?? 0) > 0)) {
      result.push(sp);
    }
  }
  return result.length >= 3 ? result : [...GEN3_VALID_SPECIES];
}

function pickSpeciesByBst(
  rng: SeededRng,
  pool: readonly number[],
  origSpecies: number,
  bstMap: Map<number, number>
): number {
  const targetBst = bstMap.get(origSpecies);
  if (targetBst === undefined) return rng.pick(pool);
  const tol = Math.max(40, Math.round(targetBst * 0.15));
  const near = pool.filter((sp) => {
    const b = bstMap.get(sp);
    return b !== undefined && Math.abs(b - targetBst) <= tol;
  });
  return near.length > 0 ? rng.pick(near) : rng.pick(pool);
}

export function applyGbaRandomizer(
  sourceBytes: Uint8Array,
  tables: GbaRandomizerTables,
  config: RandomizerConfig
): GbaRandomizerResult {
  const patched = new Uint8Array(sourceBytes);
  const summary: GbaRandomizerSummary = {
    tradeEvosFixed: 0,
    evosRandomized: 0,
    catchRatesRaised: 0,
    statsShuffled: 0,
    typesRandomized: 0,
    abilitiesChanged: 0,
    starters: [],
    wildSlotsChanged: 0,
    trainerMonsChanged: 0,
  };

  if (!isRandomizerActive(config)) {
    return { patched, hunks: [], summary, spoilerLog: '' };
  }

  const rng = new SeededRng(config.seed);
  const view = new DataView(patched.buffer);
  const bstMap = tables.baseStatsOffset !== null ? readBstMap(sourceBytes, tables.baseStatsOffset) : new Map();
  const hunks: PatchHunk[] = [];

  // 1. Evolution table: trade-evo QoL & optional acyclic random evolution targets
  if ((config.removeTradeEvos || config.randomizeEvolutions) && tables.evolutionTableOffset !== null) {
    const evoStart = tables.evolutionTableOffset;
    const evoLen = GEN3_SPECIES_COUNT * EVO_STRIDE;
    const beforeEvo = sourceBytes.slice(evoStart, evoStart + evoLen);
    const evoGraph: EvolutionGraph = new Map();
    for (const sp of GEN3_VALID_SPECIES) {
      const base = evoStart + sp * EVO_STRIDE;
      if (base + EVO_STRIDE > patched.length) continue;
      for (let s = 0; s < EVO_SLOTS_PER_SPECIES; s++) {
        const entryOff = base + s * EVO_ENTRY_SIZE;
        const method = view.getUint16(entryOff, true);
        if (config.removeTradeEvos) {
          if (method === 5) {
            view.setUint16(entryOff, 4, true);
            view.setUint16(entryOff + 2, 37, true);
            summary.tradeEvosFixed++;
          } else if (method === 6) {
            view.setUint16(entryOff, 4, true);
            view.setUint16(entryOff + 2, 35, true);
            summary.tradeEvosFixed++;
          } else if (method === 15) {
            view.setUint16(entryOff, 1, true);
            view.setUint16(entryOff + 2, 0, true);
            summary.tradeEvosFixed++;
          }
        }
        if (config.randomizeEvolutions && method !== 0) {
          const origTarget = view.getUint16(entryOff + 4, true);
          if (isValidGen3Species(origTarget)) {
            const nextTarget = pickAcyclicEvolutionTarget(sp, GEN3_VALID_SPECIES, evoGraph, rng);
            view.setUint16(entryOff + 4, nextTarget, true);
            summary.evosRandomized++;
          }
        }
      }
    }
    if (config.randomizeEvolutions) {
      const evoCheck = validateEvolutionGraph(evoGraph);
      if (!evoCheck.ok) {
        throw new Error(
          `Validation graphe d'évolutions GBA échouée (${evoCheck.selfLoops.length} auto-boucle(s), ${evoCheck.cycles.length} cycle(s)).`
        );
      }
    }
    if (summary.tradeEvosFixed > 0 || summary.evosRandomized > 0) {
      hunks.push({
        offset: evoStart,
        label: `Évolutions (${summary.tradeEvosFixed} QoL échange, ${summary.evosRandomized} aléatoires)`,
        before: beforeEvo,
        after: patched.slice(evoStart, evoStart + evoLen),
      });
    }
  }

  // 2. BaseStats: minimum catch rate, stat shuffling (BST preserved), random types & abilities
  if (
    (config.minCatchRate > 0 ||
      config.randomizeAbilities ||
      config.shuffleBaseStats ||
      config.randomizeTypes) &&
    tables.baseStatsOffset !== null
  ) {
    const bsStart = tables.baseStatsOffset;
    const bsLen = GEN3_SPECIES_COUNT * BASE_STAT_SIZE;
    const beforeBs = sourceBytes.slice(bsStart, bsStart + bsLen);
    const abilityPool: number[] = [];
    for (let a = 1; a <= GEN3_MAX_ABILITY; a++) {
      if (!config.banBrokenAbilities || !BANNED_ABILITIES.has(a)) abilityPool.push(a);
    }

    for (const sp of GEN3_VALID_SPECIES) {
      const o = bsStart + sp * BASE_STAT_SIZE;
      if (o + BASE_STAT_SIZE > patched.length) continue;
      if (config.shuffleBaseStats) {
        const stats = [patched[o], patched[o + 1], patched[o + 2], patched[o + 3], patched[o + 4], patched[o + 5]];
        for (let i = stats.length - 1; i > 0; i--) {
          const j = rng.nextInt(i + 1);
          [stats[i], stats[j]] = [stats[j], stats[i]];
        }
        for (let i = 0; i < 6; i++) patched[o + i] = stats[i];
        summary.statsShuffled++;
      }
      if (config.randomizeTypes) {
        const t1 = rng.pick(GEN3_VALID_TYPES);
        const dual = rng.nextInt(100) < 45;
        let t2 = t1;
        if (dual) {
          do {
            t2 = rng.pick(GEN3_VALID_TYPES);
          } while (t2 === t1);
        }
        patched[o + 6] = t1;
        patched[o + 7] = t2;
        summary.typesRandomized++;
      }
      if (config.minCatchRate > 0 && patched[o + 8] < config.minCatchRate) {
        patched[o + 8] = Math.min(255, config.minCatchRate);
        summary.catchRatesRaised++;
      }
      if (config.randomizeAbilities) {
        const a1 = rng.pick(abilityPool);
        const hasSecond = patched[o + 23] !== 0;
        let a2 = 0;
        if (hasSecond) {
          do {
            a2 = rng.pick(abilityPool);
          } while (a2 === a1 && abilityPool.length > 1);
        }
        patched[o + 22] = a1;
        patched[o + 23] = a2;
        summary.abilitiesChanged++;
      }
    }
    if (
      summary.catchRatesRaised > 0 ||
      summary.abilitiesChanged > 0 ||
      summary.statsShuffled > 0 ||
      summary.typesRandomized > 0
    ) {
      hunks.push({
        offset: bsStart,
        label: `BaseStats (${summary.statsShuffled} stats, ${summary.typesRandomized} types, ${summary.abilitiesChanged} talents)`,
        before: beforeBs,
        after: patched.slice(bsStart, bsStart + bsLen),
      });
    }
  }

  // 3. Starters
  if (config.starters !== 'off' && tables.starterOffsets) {
    const pool =
      config.starters === 'three-stage' && tables.evolutionTableOffset !== null
        ? computeThreeStageStarters(sourceBytes, tables.evolutionTableOffset)
        : GEN3_VALID_SPECIES;
    const chosen = new Set<number>();
    for (const stOff of tables.starterOffsets) {
      const orig = view.getUint16(stOff, true);
      let next = rng.pick(pool);
      for (let tries = 0; tries < 20 && chosen.has(next); tries++) next = rng.pick(pool);
      chosen.add(next);
      view.setUint16(stOff, next, true);
      summary.starters.push({ before: orig, after: next });
      hunks.push({
        offset: stOff,
        label: `Starter #${summary.starters.length} (#${orig} → #${next})`,
        before: sourceBytes.slice(stOff, stOff + 2),
        after: patched.slice(stOff, stOff + 2),
      });
    }
  }

  // 4. Wild Encounters
  if (config.wilds !== 'off' && tables.wildHeadersOffset !== null) {
    const wildPool = config.noLegendariesInWilds
      ? GEN3_VALID_SPECIES.filter((sp) => !GEN3_LEGENDARIES.has(sp))
      : GEN3_VALID_SPECIES;
    const slotCounts = [12, 5, 5, 10];
    const visitedArrays = new Set<number>();

    for (let h = 0; h < tables.wildHeaderCount; h++) {
      const hdrOff = tables.wildHeadersOffset + h * 20;
      for (let k = 0; k < 4; k++) {
        const infoOff = readRomPtr(view, hdrOff + 4 + k * 4, patched.length);
        if (infoOff === null) continue;
        const arrOff = readRomPtr(view, infoOff + 4, patched.length);
        if (arrOff === null || visitedArrays.has(arrOff)) continue;
        visitedArrays.add(arrOff);
        const count = slotCounts[k];
        const beforeArr = sourceBytes.slice(arrOff, arrOff + count * 4);
        for (let i = 0; i < count; i++) {
          const spOff = arrOff + i * 4 + 2;
          const orig = view.getUint16(spOff, true);
          const next =
            config.wilds === 'similar-bst'
              ? pickSpeciesByBst(rng, wildPool, orig, bstMap)
              : rng.pick(wildPool);
          view.setUint16(spOff, next, true);
          summary.wildSlotsChanged++;
        }
        hunks.push({
          offset: arrOff,
          label: `Sauvages table 0x${arrOff.toString(16).toUpperCase()} (${count} slots)`,
          before: beforeArr,
          after: patched.slice(arrOff, arrOff + count * 4),
        });
      }
    }
  }

  // 5. Trainers (species + optional level boost)
  if ((config.trainers !== 'off' || config.trainerLevelBoostPct > 0) && tables.trainersOffset !== null) {
    const visitedParties = new Set<number>();
    for (let t = 0; t < tables.trainerCount; t++) {
      const trOff = tables.trainersOffset + t * 40;
      const flags = view.getUint8(trOff);
      const partySize = view.getUint8(trOff + 32);
      const partyOff = readRomPtr(view, trOff + 36, patched.length);
      if (partyOff === null || visitedParties.has(partyOff)) continue;
      visitedParties.add(partyOff);
      const stride = (flags & 1) !== 0 ? 16 : 8;
      const beforeParty = sourceBytes.slice(partyOff, partyOff + partySize * stride);

      for (let i = 0; i < partySize; i++) {
        const monOff = partyOff + i * stride;
        if (config.trainerLevelBoostPct > 0) {
          const lvl = view.getUint16(monOff + 2, true);
          const boosted = Math.max(1, Math.min(100, Math.round(lvl * (1 + config.trainerLevelBoostPct / 100))));
          view.setUint16(monOff + 2, boosted, true);
        }
        if (config.trainers !== 'off') {
          const orig = view.getUint16(monOff + 4, true);
          const next =
            config.trainers === 'similar-bst'
              ? pickSpeciesByBst(rng, GEN3_VALID_SPECIES, orig, bstMap)
              : rng.pick(GEN3_VALID_SPECIES);
          view.setUint16(monOff + 4, next, true);
        }
        summary.trainerMonsChanged++;
      }
      hunks.push({
        offset: partyOff,
        label: `Équipe dresseur #${t + 1} (${partySize} Pokémon)`,
        before: beforeParty,
        after: patched.slice(partyOff, partyOff + partySize * stride),
      });
    }
  }

  const preset = matchRandomizerPreset(config);
  const spoilerLines = [
    '=== ShinyForge v3.0 — Spoiler Log (G3 GBA) ===',
    `Seed      : ${config.seed}`,
    `Preset    : ${preset}`,
    `Évolutions échange/beauté converties : ${summary.tradeEvosFixed}`,
    `Évolutions randomisées               : ${summary.evosRandomized}`,
    `Stats de base mélangées (BST intact) : ${summary.statsShuffled}`,
    `Types randomisés                     : ${summary.typesRandomized}`,
    `Taux capture min. relevés            : ${summary.catchRatesRaised}`,
    `Talents randomisés                   : ${summary.abilitiesChanged}`,
    `Slots sauvages modifiés              : ${summary.wildSlotsChanged}`,
    `Pokémon de dresseurs modifiés        : ${summary.trainerMonsChanged} (boost niv. +${config.trainerLevelBoostPct} %)`,
    '',
    'Starters (ID interne G3) :',
    ...(summary.starters.length > 0
      ? summary.starters.map((s, idx) => `  - Starter #${idx + 1} : #${s.before} -> #${s.after}`)
      : ['  - Inchangés']),
    '',
    'Note : une ROM randomisée sort de la légalité PKHeX (rencontres modifiées), tout en restant 100 % stable en émulateur/console.',
    '',
  ];

  return { patched, hunks, summary, spoilerLog: spoilerLines.join('\n') };
}

// Gen 4 (DPPl, HGSS) & Gen 5 (BW1, BW2) Nintendo DS streaming Randomizer & QoL engine.
// Reads and patches targeted NARCs (evo, personal, trdata, trpoke) in-place via File.slice()
// so 128–512 MB .nds ROMs never need full RAM loading.

import type { PatchHunk } from '../ips.ts';
import {
  loadNitroFsIndexFromSlices,
  readNitroNarc,
  type NitroFileEntry,
} from '../nds/narc.ts';
import type { SliceReader } from '../nds/overlays.ts';
import { SeededRng } from './rng.ts';
import { isRandomizerActive, matchRandomizerPreset, type RandomizerConfig } from './types.ts';

interface NdsNarcPaths {
  gen: 4 | 5;
  maxSpecies: number;
  maxAbility: number;
  ability1Off: number;
  ability2Off: number;
  personal: string;
  evo: string;
  trdata: string;
  trpoke: string;
}

const NDS_NARC_MAP: Record<string, NdsNarcPaths> = {
  // Gen 4: Diamond / Pearl
  ADA: {
    gen: 4, maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/personal.narc',
    evo: 'poketool/personal/evo.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  APA: {
    gen: 4, maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/personal.narc',
    evo: 'poketool/personal/evo.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  // Gen 4: Platinum
  CPU: {
    gen: 4, maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/pl_personal.narc',
    evo: 'poketool/personal/evo.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  // Gen 4: HeartGold / SoulSilver
  IPK: {
    gen: 4, maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'a/0/0/2',
    evo: 'a/0/3/4',
    trdata: 'a/0/5/5',
    trpoke: 'a/0/5/6',
  },
  IPG: {
    gen: 4, maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'a/0/0/2',
    evo: 'a/0/3/4',
    trdata: 'a/0/5/5',
    trpoke: 'a/0/5/6',
  },
  // Gen 5: Black / White
  IRB: {
    gen: 5, maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    trdata: 'a/0/9/2',
    trpoke: 'a/0/9/3',
  },
  IRA: {
    gen: 5, maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    trdata: 'a/0/9/2',
    trpoke: 'a/0/9/3',
  },
  // Gen 5: Black 2 / White 2 (+ Boundless Black 2)
  IRE: {
    gen: 5, maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
  IRD: {
    gen: 5, maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
  IMW: {
    gen: 5, maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
};

const NDS_BANNED_ABILITIES = new Set([25, 54, 112, 129]); // Wonder Guard, Truant, Slow Start, Defeatist

export interface NdsRandomizerIndex {
  paths: NdsNarcPaths;
  personal: NitroFileEntry | null;
  evo: NitroFileEntry | null;
  trdata: NitroFileEntry | null;
  trpoke: NitroFileEntry | null;
}

export interface NdsRandomizerSummary {
  tradeEvosFixed: number;
  catchRatesRaised: number;
  abilitiesChanged: number;
  trainerMonsChanged: number;
}

export interface NdsRandomizerResult {
  hunks: PatchHunk[];
  summary: NdsRandomizerSummary;
  spoilerLog: string;
}

export async function indexNdsRandomizerNarcs(
  headerBytes: Uint8Array,
  gameCode: string,
  totalRomSize: number,
  readSlice: SliceReader
): Promise<NdsRandomizerIndex | null> {
  const paths = NDS_NARC_MAP[gameCode.slice(0, 3)];
  if (!paths) return null;
  const fs = await loadNitroFsIndexFromSlices(headerBytes, totalRomSize, readSlice);
  if (!fs) return null;

  const personal = fs.get(paths.personal) ?? null;
  const evo = fs.get(paths.evo) ?? null;
  const trdata = fs.get(paths.trdata) ?? null;
  const trpoke = fs.get(paths.trpoke) ?? null;
  if (!personal && !evo && !trpoke) return null;

  return { paths, personal, evo, trdata, trpoke };
}

export async function applyNdsRandomizerFromSlices(
  index: NdsRandomizerIndex,
  readSlice: SliceReader,
  config: RandomizerConfig
): Promise<NdsRandomizerResult> {
  const hunks: PatchHunk[] = [];
  const summary: NdsRandomizerSummary = {
    tradeEvosFixed: 0,
    catchRatesRaised: 0,
    abilitiesChanged: 0,
    trainerMonsChanged: 0,
  };

  if (!isRandomizerActive(config)) {
    return { hunks, summary, spoilerLog: '' };
  }

  const rng = new SeededRng(config.seed);
  const { paths } = index;

  // 1. Remove impossible / trade evolutions inside evo.narc (7 × 6-byte slots per species)
  if (config.removeTradeEvos && index.evo) {
    const narc = await readNitroNarc(index.evo, readSlice);
    const patched = new Uint8Array(narc.bytes);
    const view = new DataView(patched.buffer);

    for (const sub of narc.entries) {
      const slots = Math.floor(sub.size / 6);
      for (let s = 0; s < slots; s++) {
        const off = sub.offset + s * 6;
        const method = view.getUint16(off, true);
        if (method === 5) {
          // EVO_TRADE -> EVO_LEVEL (4), level 37
          view.setUint16(off, 4, true);
          view.setUint16(off + 2, 37, true);
          summary.tradeEvosFixed++;
        } else if (method === 6) {
          // EVO_TRADE_ITEM -> EVO_LEVEL (4), level 35
          view.setUint16(off, 4, true);
          view.setUint16(off + 2, 35, true);
          summary.tradeEvosFixed++;
        } else if (method === 15) {
          // EVO_BEAUTY (Feebas) -> EVO_FRIENDSHIP (1)
          view.setUint16(off, 1, true);
          view.setUint16(off + 2, 0, true);
          summary.tradeEvosFixed++;
        }
      }
    }

    if (summary.tradeEvosFixed > 0) {
      hunks.push({
        offset: index.evo.romOffset,
        label: `NARC evo : ${summary.tradeEvosFixed} évolution(s) échange/beauté converties`,
        before: narc.bytes.slice(0, Math.min(16, narc.bytes.length)),
        after: patched,
      });
    }
  }

  // 2. Personal NARC: minimum catch rate & randomized abilities (+ read BSTs for similar-bst trainers)
  const bstMap = new Map<number, number>();
  if (index.personal && (config.minCatchRate > 0 || config.randomizeAbilities || config.trainers === 'similar-bst')) {
    const narc = await readNitroNarc(index.personal, readSlice);
    const patched = new Uint8Array(narc.bytes);
    const abilityPool: number[] = [];
    for (let a = 1; a <= paths.maxAbility; a++) {
      if (!config.banBrokenAbilities || !NDS_BANNED_ABILITIES.has(a)) abilityPool.push(a);
    }

    const limit = Math.min(narc.entries.length, paths.maxSpecies + 1);
    for (let sp = 1; sp < limit; sp++) {
      const sub = narc.entries[sp];
      if (!sub || sub.size < paths.ability2Off + 1) continue;
      const o = sub.offset;
      bstMap.set(sp, patched[o] + patched[o + 1] + patched[o + 2] + patched[o + 3] + patched[o + 4] + patched[o + 5]);

      if (config.minCatchRate > 0 && patched[o + 8] < config.minCatchRate) {
        patched[o + 8] = Math.min(255, config.minCatchRate);
        summary.catchRatesRaised++;
      }
      if (config.randomizeAbilities) {
        const a1 = rng.pick(abilityPool);
        const hasA2 = patched[o + paths.ability2Off] !== 0;
        let a2 = 0;
        if (hasA2) {
          do {
            a2 = rng.pick(abilityPool);
          } while (a2 === a1 && abilityPool.length > 1);
        }
        patched[o + paths.ability1Off] = a1;
        patched[o + paths.ability2Off] = a2;
        summary.abilitiesChanged++;
      }
    }

    if (summary.catchRatesRaised > 0 || summary.abilitiesChanged > 0) {
      hunks.push({
        offset: index.personal.romOffset,
        label: `NARC personal (${summary.abilitiesChanged} talents, ${summary.catchRatesRaised} taux capture)`,
        before: narc.bytes.slice(0, Math.min(16, narc.bytes.length)),
        after: patched,
      });
    }
  }

  // 3. Trainers (trdata + trpoke): randomize species & apply optional level boost in-place
  if ((config.trainers !== 'off' || config.trainerLevelBoostPct > 0) && index.trdata && index.trpoke) {
    const [trDataNarc, trPokeNarc] = await Promise.all([
      readNitroNarc(index.trdata, readSlice),
      readNitroNarc(index.trpoke, readSlice),
    ]);
    const patchedPoke = new Uint8Array(trPokeNarc.bytes);
    const view = new DataView(patchedPoke.buffer);
    const speciesPool: number[] = [];
    for (let sp = 1; sp <= paths.maxSpecies; sp++) speciesPool.push(sp);

    const count = Math.min(trDataNarc.entries.length, trPokeNarc.entries.length);
    for (let t = 1; t < count; t++) {
      const td = trDataNarc.entries[t];
      const tp = trPokeNarc.entries[t];
      if (!td || !tp || td.size < 4 || tp.size < 8) continue;
      const partyCount = trDataNarc.bytes[td.offset + 3];
      if (partyCount < 1 || partyCount > 6) continue;
      const stride = Math.floor(tp.size / partyCount);
      if (stride < 8) continue;

      for (let i = 0; i < partyCount; i++) {
        const monOff = tp.offset + i * stride;
        if (monOff + 6 > patchedPoke.length) break;
        if (config.trainerLevelBoostPct > 0) {
          const lvl = view.getUint16(monOff + 2, true);
          if (lvl >= 1 && lvl <= 100) {
            const boosted = Math.max(1, Math.min(100, Math.round(lvl * (1 + config.trainerLevelBoostPct / 100))));
            view.setUint16(monOff + 2, boosted, true);
          }
        }
        if (config.trainers !== 'off') {
          const rawSp = view.getUint16(monOff + 4, true);
          const baseSp = rawSp & 0x03ff;
          if (baseSp >= 1 && baseSp <= paths.maxSpecies) {
            let nextSp: number;
            if (config.trainers === 'similar-bst' && bstMap.has(baseSp)) {
              const target = bstMap.get(baseSp)!;
              const tol = Math.max(40, Math.round(target * 0.15));
              const near = speciesPool.filter((sp) => {
                const b = bstMap.get(sp);
                return b !== undefined && Math.abs(b - target) <= tol;
              });
              nextSp = near.length > 0 ? rng.pick(near) : rng.pick(speciesPool);
            } else {
              nextSp = rng.pick(speciesPool);
            }
            view.setUint16(monOff + 4, nextSp, true);
          }
        }
        summary.trainerMonsChanged++;
      }
    }

    if (summary.trainerMonsChanged > 0) {
      hunks.push({
        offset: index.trpoke.romOffset,
        label: `NARC trpoke (${summary.trainerMonsChanged} Pokémon dresseurs, boost +${config.trainerLevelBoostPct} %)`,
        before: trPokeNarc.bytes.slice(0, Math.min(16, trPokeNarc.bytes.length)),
        after: patchedPoke,
      });
    }
  }

  const preset = matchRandomizerPreset(config);
  const spoilerLog = [
    `=== ShinyForge v3.0 — Spoiler Log (G${paths.gen} Nintendo DS) ===`,
    `Seed      : ${config.seed}`,
    `Preset    : ${preset}`,
    `Évolutions échange/beauté converties : ${summary.tradeEvosFixed}`,
    `Taux capture min. relevés            : ${summary.catchRatesRaised}`,
    `Talents randomisés                   : ${summary.abilitiesChanged}`,
    `Pokémon de dresseurs modifiés        : ${summary.trainerMonsChanged} (boost niv. +${config.trainerLevelBoostPct} %)`,
    '',
  ].join('\n');

  return { hunks, summary, spoilerLog };
}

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
import { pickAcyclicEvolutionTarget, validateEvolutionGraph, type EvolutionGraph } from './validator.ts';

interface NdsNarcPaths {
  gen: 4 | 5;
  encFormat: 'dppl' | 'hgss' | 'bw';
  maxSpecies: number;
  maxAbility: number;
  ability1Off: number;
  ability2Off: number;
  personal: string;
  evo: string;
  encdata: string;
  trdata: string;
  trpoke: string;
}

const NDS_NARC_MAP: Record<string, NdsNarcPaths> = {
  // Gen 4: Diamond / Pearl
  ADA: {
    gen: 4, encFormat: 'dppl', maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/personal.narc',
    evo: 'poketool/personal/evo.narc',
    encdata: 'fielddata/encountdata/d_enc_data.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  APA: {
    gen: 4, encFormat: 'dppl', maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/personal.narc',
    evo: 'poketool/personal/evo.narc',
    encdata: 'fielddata/encountdata/p_enc_data.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  // Gen 4: Platinum
  CPU: {
    gen: 4, encFormat: 'dppl', maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'poketool/personal/pl_personal.narc',
    evo: 'poketool/personal/evo.narc',
    encdata: 'fielddata/encountdata/pl_enc_data.narc',
    trdata: 'poketool/trainer/trdata.narc',
    trpoke: 'poketool/trainer/trpoke.narc',
  },
  // Gen 4: HeartGold / SoulSilver
  IPK: {
    gen: 4, encFormat: 'hgss', maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'a/0/0/2',
    evo: 'a/0/3/4',
    encdata: 'a/0/3/7',
    trdata: 'a/0/5/5',
    trpoke: 'a/0/5/6',
  },
  IPG: {
    gen: 4, encFormat: 'hgss', maxSpecies: 493, maxAbility: 123, ability1Off: 22, ability2Off: 23,
    personal: 'a/0/0/2',
    evo: 'a/0/3/4',
    encdata: 'a/1/3/6',
    trdata: 'a/0/5/5',
    trpoke: 'a/0/5/6',
  },
  // Gen 5: Black / White
  IRB: {
    gen: 5, encFormat: 'bw', maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    encdata: 'a/1/2/6',
    trdata: 'a/0/9/2',
    trpoke: 'a/0/9/3',
  },
  IRA: {
    gen: 5, encFormat: 'bw', maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    encdata: 'a/1/2/6',
    trdata: 'a/0/9/2',
    trpoke: 'a/0/9/3',
  },
  // Gen 5: Black 2 / White 2 (+ Boundless Black 2)
  IRE: {
    gen: 5, encFormat: 'bw', maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    encdata: 'a/1/2/7',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
  IRD: {
    gen: 5, encFormat: 'bw', maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    encdata: 'a/1/2/7',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
  IMW: {
    gen: 5, encFormat: 'bw', maxSpecies: 649, maxAbility: 164, ability1Off: 24, ability2Off: 25,
    personal: 'a/0/1/6',
    evo: 'a/0/1/9',
    encdata: 'a/1/2/7',
    trdata: 'a/0/9/1',
    trpoke: 'a/0/9/2',
  },
};

const NDS_BANNED_ABILITIES = new Set([25, 54, 112, 129]); // Wonder Guard, Truant, Slow Start, Defeatist
const NDS_LEGENDARIES = new Set([
  144, 145, 146, 150, 151,
  243, 244, 245, 249, 250, 251,
  377, 378, 379, 380, 381, 382, 383, 384, 385, 386,
  480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493,
  494, 638, 639, 640, 641, 642, 643, 644, 645, 646, 647, 648, 649,
]);
const G4_VALID_TYPES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17];
const G5_VALID_TYPES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

export interface NdsRandomizerIndex {
  paths: NdsNarcPaths;
  personal: NitroFileEntry | null;
  evo: NitroFileEntry | null;
  encdata: NitroFileEntry | null;
  trdata: NitroFileEntry | null;
  trpoke: NitroFileEntry | null;
}

export interface NdsRandomizerSummary {
  tradeEvosFixed: number;
  evosRandomized: number;
  catchRatesRaised: number;
  statsShuffled: number;
  typesRandomized: number;
  abilitiesChanged: number;
  wildSlotsChanged: number;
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
  const encdata = fs.get(paths.encdata) ?? null;
  const trdata = fs.get(paths.trdata) ?? null;
  const trpoke = fs.get(paths.trpoke) ?? null;
  if (!personal && !evo && !encdata && !trpoke) return null;

  return { paths, personal, evo, encdata, trdata, trpoke };
}

export async function applyNdsRandomizerFromSlices(
  index: NdsRandomizerIndex,
  readSlice: SliceReader,
  config: RandomizerConfig
): Promise<NdsRandomizerResult> {
  const hunks: PatchHunk[] = [];
  const summary: NdsRandomizerSummary = {
    tradeEvosFixed: 0,
    evosRandomized: 0,
    catchRatesRaised: 0,
    statsShuffled: 0,
    typesRandomized: 0,
    abilitiesChanged: 0,
    wildSlotsChanged: 0,
    trainerMonsChanged: 0,
  };

  if (!isRandomizerActive(config)) {
    return { hunks, summary, spoilerLog: '' };
  }

  const rng = new SeededRng(config.seed);
  const { paths } = index;

  // 1. evo.narc: trade-evo QoL & optional acyclic random evolution targets
  if ((config.removeTradeEvos || config.randomizeEvolutions) && index.evo) {
    const narc = await readNitroNarc(index.evo, readSlice);
    const patched = new Uint8Array(narc.bytes);
    const view = new DataView(patched.buffer);
    const evoGraph: EvolutionGraph = new Map();
    const ndsSpeciesPool = config.randomizeEvolutions
      ? Array.from({ length: paths.maxSpecies }, (_, idx) => idx + 1)
      : [];

    for (const sub of narc.entries) {
      const slots = Math.floor(sub.size / 6);
      for (let s = 0; s < slots; s++) {
        const off = sub.offset + s * 6;
        const method = view.getUint16(off, true);
        if (config.removeTradeEvos) {
          if (method === 5) {
            view.setUint16(off, 4, true);
            view.setUint16(off + 2, 37, true);
            summary.tradeEvosFixed++;
          } else if (method === 6) {
            view.setUint16(off, 4, true);
            view.setUint16(off + 2, 35, true);
            summary.tradeEvosFixed++;
          } else if (method === 15) {
            view.setUint16(off, 1, true);
            view.setUint16(off + 2, 0, true);
            summary.tradeEvosFixed++;
          }
        }
        if (config.randomizeEvolutions && method !== 0) {
          const origTarget = view.getUint16(off + 4, true);
          if (origTarget >= 1 && origTarget <= paths.maxSpecies) {
            const nextTarget = pickAcyclicEvolutionTarget(sub.index, ndsSpeciesPool, evoGraph, rng);
            view.setUint16(off + 4, nextTarget, true);
            summary.evosRandomized++;
          }
        }
      }
    }

    if (config.randomizeEvolutions) {
      const evoCheck = validateEvolutionGraph(evoGraph);
      if (!evoCheck.ok) {
        throw new Error(
          `Validation graphe d'évolutions NDS échouée (${evoCheck.selfLoops.length} auto-boucle(s), ${evoCheck.cycles.length} cycle(s)).`
        );
      }
    }
    if (summary.tradeEvosFixed > 0 || summary.evosRandomized > 0) {
      hunks.push({
        offset: index.evo.romOffset,
        label: `NARC evo (${summary.tradeEvosFixed} QoL échange, ${summary.evosRandomized} aléatoires)`,
        before: narc.bytes.slice(),
        after: patched,
      });
    }
  }

  // 2. Personal NARC: catch rate, shuffled base stats (BST preserved), random types & abilities
  const bstMap = new Map<number, number>();
  if (
    index.personal &&
    (config.minCatchRate > 0 ||
      config.randomizeAbilities ||
      config.shuffleBaseStats ||
      config.randomizeTypes ||
      config.wilds === 'similar-bst' ||
      config.trainers === 'similar-bst')
  ) {
    const narc = await readNitroNarc(index.personal, readSlice);
    const patched = new Uint8Array(narc.bytes);
    const validTypes = paths.gen === 4 ? G4_VALID_TYPES : G5_VALID_TYPES;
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
        const t1 = rng.pick(validTypes);
        const dual = rng.nextInt(100) < 45;
        let t2 = t1;
        if (dual) {
          do {
            t2 = rng.pick(validTypes);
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

    if (
      summary.catchRatesRaised > 0 ||
      summary.abilitiesChanged > 0 ||
      summary.statsShuffled > 0 ||
      summary.typesRandomized > 0
    ) {
      hunks.push({
        offset: index.personal.romOffset,
        label: `NARC personal (${summary.statsShuffled} stats, ${summary.typesRandomized} types, ${summary.abilitiesChanged} talents)`,
        before: narc.bytes.slice(),
        after: patched,
      });
    }
  }

  // 3. Wild Encounters (encdata.narc: DPPl 424 B, HGSS 196 B, BW/BW2 232 B × seasons)
  if (config.wilds !== 'off' && index.encdata) {
    const narc = await readNitroNarc(index.encdata, readSlice);
    const patchedEnc = new Uint8Array(narc.bytes);
    const ev = new DataView(patchedEnc.buffer);
    const wildPool: number[] = [];
    for (let sp = 1; sp <= paths.maxSpecies; sp++) {
      if (!config.noLegendariesInWilds || !NDS_LEGENDARIES.has(sp)) wildPool.push(sp);
    }
    const pickWild = (origSp: number): number => {
      if (config.wilds === 'similar-bst' && bstMap.has(origSp)) {
        const target = bstMap.get(origSp)!;
        const tol = Math.max(40, Math.round(target * 0.15));
        const near = wildPool.filter((sp) => {
          const b = bstMap.get(sp);
          return b !== undefined && Math.abs(b - target) <= tol;
        });
        if (near.length > 0) return rng.pick(near);
      }
      return rng.pick(wildPool);
    };
    const patchU32Species = (off: number) => {
      const sp = ev.getUint32(off, true);
      if (sp >= 1 && sp <= paths.maxSpecies) {
        ev.setUint32(off, pickWild(sp), true);
        summary.wildSlotsChanged++;
      }
    };
    const patchU16Species = (off: number, mask = 0xffff) => {
      const sp = ev.getUint16(off, true) & mask;
      if (sp >= 1 && sp <= paths.maxSpecies) {
        ev.setUint16(off, pickWild(sp), true);
        summary.wildSlotsChanged++;
      }
    };

    for (const sub of narc.entries) {
      const b = sub.offset;
      if (paths.encFormat === 'dppl' && sub.size >= 424) {
        for (let i = 0; i < 12; i++) patchU32Species(b + 4 + i * 8 + 4); // walk 12
        for (let i = 0; i < 10; i++) patchU32Species(b + 0x64 + i * 4); // swarm/day/night/radar
        for (let i = 0; i < 10; i++) patchU32Species(b + 0xa4 + i * 4); // dual-slot
        for (const base of [0xd0, 0x128, 0x154, 0x180]) {
          for (let i = 0; i < 5; i++) patchU32Species(b + base + i * 8 + 4); // surf + 3 rods
        }
      } else if (paths.encFormat === 'hgss' && sub.size >= 196) {
        for (let i = 0; i < 40; i++) patchU16Species(b + 0x14 + i * 2); // morn/day/night 36 + radio 4
        for (let i = 0; i < 5; i++) patchU16Species(b + 0x64 + i * 4 + 2); // surf
        for (let i = 0; i < 2; i++) patchU16Species(b + 0x78 + i * 4 + 2); // rock smash
        for (const base of [0x80, 0x94, 0xa8]) {
          for (let i = 0; i < 5; i++) patchU16Species(b + base + i * 4 + 2); // rods
        }
        for (let i = 0; i < 4; i++) patchU16Species(b + 0xbc + i * 2); // swarm
      } else if (paths.encFormat === 'bw' && sub.size >= 232) {
        const seasons = Math.floor(sub.size / 232);
        for (let s = 0; s < seasons; s++) {
          const sBase = b + s * 232 + 8;
          for (let i = 0; i < 56; i++) patchU16Species(sBase + i * 4, 0x07ff);
        }
      }
    }

    if (summary.wildSlotsChanged > 0) {
      hunks.push({
        offset: index.encdata.romOffset,
        label: `NARC encdata (${summary.wildSlotsChanged} slots sauvages)`,
        before: narc.bytes.slice(0, Math.min(16, narc.bytes.length)),
        after: patchedEnc,
      });
    }
  }

  // 4. Trainers (trdata + trpoke): randomize species & apply optional level boost in-place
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
      const flags = trDataNarc.bytes[td.offset];
      const partyCount = trDataNarc.bytes[td.offset + 3];
      if (partyCount < 1 || partyCount > 6) continue;
      const stride = 8 + ((flags & 1) !== 0 ? 8 : 0) + ((flags & 2) !== 0 ? 2 : 0);
      if (stride * partyCount > tp.size) continue;

      for (let i = 0; i < partyCount; i++) {
        const monOff = tp.offset + i * stride;
        if (monOff + 6 > patchedPoke.length) break;
        let changed = false;
        if (config.trainerLevelBoostPct > 0) {
          const lvl = view.getUint16(monOff + 2, true);
          if (lvl >= 1 && lvl <= 100) {
            const boosted = Math.max(1, Math.min(100, Math.round(lvl * (1 + config.trainerLevelBoostPct / 100))));
            view.setUint16(monOff + 2, boosted, true);
            changed = true;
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
            changed = true;
          }
        }
        if (changed) summary.trainerMonsChanged++;
      }
    }

    if (summary.trainerMonsChanged > 0) {
      hunks.push({
        offset: index.trpoke.romOffset,
        label: `NARC trpoke (${summary.trainerMonsChanged} Pokémon dresseurs, boost +${config.trainerLevelBoostPct} %)`,
        before: trPokeNarc.bytes.slice(),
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
    `Évolutions randomisées               : ${summary.evosRandomized}`,
    `Stats de base mélangées (BST intact) : ${summary.statsShuffled}`,
    `Types randomisés                     : ${summary.typesRandomized}`,
    `Taux capture min. relevés            : ${summary.catchRatesRaised}`,
    `Talents randomisés                   : ${summary.abilitiesChanged}`,
    `Slots sauvages modifiés              : ${summary.wildSlotsChanged}`,
    `Pokémon de dresseurs modifiés        : ${summary.trainerMonsChanged} (boost niv. +${config.trainerLevelBoostPct} %)`,
    '',
  ].join('\n');

  return { hunks, summary, spoilerLog };
}

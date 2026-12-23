// GBC Pokémon (Gen 2: Gold, Silver, Crystal) legal shiny DV patcher.
// Keeps CheckShininess untouched, hooks both GeneratePartyMonStats (starters/gifts)
// and LoadEnemyMon (wild encounters), and recalculates global checksum (0x014E).

import {
  assembleGbcEggShinyStub,
  assembleGbcShinyDvStub,
  computeGbcShinyThreshold,
  encodeSm83CallHook,
  encodeSm83EggHook,
  romOffsetToGbAddr,
} from '../asm/sm83.ts';
import type { AssembledStub } from '../asm/thumb.ts';
import { readAscii } from '../bytes.ts';
import { encodeIpsPatch, type PatchHunk } from '../ips.ts';
import { assertDifferentialPatch } from '../patch-validator.ts';

// Nintendo Game Boy logo prefix at 0x0104..0x010B
const GB_LOGO_PREFIX = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b];

// Unique Gen 2 breeding.asm (InitEgg) DV inheritance tail:
// ld a,[de]; inc de; and $0f; ld b,a; ld a,[hl]; and $f0; add b; ld [hl+],a;
// ld a,[de]; and $07; ld b,a; ld a,[hl]; and $f8; add b; ld [hl],a
const EGG_DV_INHERIT_SIG = [
  0x1a, 0x13, 0xe6, 0x0f, 0x47, 0x7e, 0xe6, 0xf0, 0x80, 0x22,
  0x1a, 0xe6, 0x07, 0x47, 0x7e, 0xe6, 0xf8, 0x80, 0x77,
];

export interface GbcHeader {
  title: string;
  gameName: string | null;
  cgbFlag: number;
  version: number;
  isOfficialGen2: boolean;
  sizeBytes: number;
}

export interface GbcDvSite {
  offset: number;
  bank: number;
  randomCpuAddr: number;
  freeSpaceOffset: number;
  kind: 'bc_dv' | 'egg_dv';
  role: string;
}

export interface GbcAnalysis {
  header: GbcHeader;
  randomCpuAddr: number | null;
  sites: GbcDvSite[];
  readyToPatch: boolean;
  warnings: string[];
}

export interface GbcPatchResult {
  patched: Uint8Array;
  ipsPatch: Uint8Array;
  hunks: PatchHunk[];
  stub: AssembledStub;
  actualDenominator: number;
  percent: number;
  threshold16: number;
}

function identifyGen2Game(title: string): string | null {
  if (title.includes('CRYSTAL')) return 'Pokémon Cristal';
  if (title.includes('GLD') || title.includes('GOLD') || /^POKEMON[ _]OR\b/.test(title)) return 'Pokémon Or';
  if (title.includes('SLV') || title.includes('SILVER') || /^POKEMON[ _]ARG/.test(title)) return 'Pokémon Argent';
  return null;
}

export function parseGbcHeader(bytes: Uint8Array): GbcHeader {
  if (bytes.length < 0x8000) {
    throw new Error('Fichier trop petit pour être une ROM Game Boy Color valide.');
  }
  const hasLogo = GB_LOGO_PREFIX.every((b, i) => bytes[0x0104 + i] === b);
  if (!hasLogo) {
    throw new Error('En-tête GBC invalide (signature Nintendo manquante à 0x0104).');
  }

  const title = readAscii(bytes, 0x0134, 15);
  const cgbFlag = bytes[0x0143];
  const version = bytes[0x014c];
  const gameName = identifyGen2Game(title);

  return {
    title,
    gameName,
    cgbFlag,
    version,
    isOfficialGen2: gameName !== null,
    sizeBytes: bytes.length,
  };
}

// Compute standard Game Boy 16-bit big-endian global checksum (sum of all bytes except 0x014E..0x014F).
export function computeGbGlobalChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i === 0x014e || i === 0x014f) continue;
    sum = (sum + bytes[i]) & 0xffff;
  }
  return sum;
}

// Locate the authentic Gen 2 Random() in Home Bank 0 via its exact rDIV PRNG routine:
// push bc; ldh a,[rDIV]; ld b,a; ldh a,[hRandomAdd]; adc b; ldh [hRandomAdd],a;
// ldh a,[rDIV]; ld b,a; ldh a,[hRandomSub]; sbc b; ldh [hRandomSub],a; pop bc; ret
export function findGbcRandomAddr(bytes: Uint8Array): number | null {
  const limit = Math.min(bytes.length, 0x4000) - 19;
  for (let off = 0x0150; off <= limit; off++) {
    if (
      bytes[off] === 0xc5 &&
      bytes[off + 1] === 0xf0 &&
      bytes[off + 2] === 0x04 &&
      bytes[off + 3] === 0x47 &&
      bytes[off + 4] === 0xf0 &&
      bytes[off + 6] === 0x88 &&
      bytes[off + 7] === 0xe0 &&
      bytes[off + 8] === bytes[off + 5] &&
      bytes[off + 9] === 0xf0 &&
      bytes[off + 10] === 0x04 &&
      bytes[off + 11] === 0x47 &&
      bytes[off + 12] === 0xf0 &&
      bytes[off + 14] === 0x98 &&
      bytes[off + 15] === 0xe0 &&
      bytes[off + 16] === bytes[off + 13] &&
      bytes[off + 17] === 0xc1 &&
      bytes[off + 18] === 0xc9
    ) {
      return off;
    }
  }
  return null;
}

// Find free padding region (0x00 or 0xFF) at the end of a 16 KB ROM bank.
function findBankFreeRegion(bytes: Uint8Array, bank: number): { minOff: number; cursor: number } | null {
  const bankStart = bank * 0x4000;
  const bankEnd = Math.min(bytes.length, bankStart + 0x4000);
  const pad = bytes[bankEnd - 1];
  if (pad !== 0x00 && pad !== 0xff) return null;

  let run = 0;
  for (let i = bankEnd - 1; i >= bankStart + 0x100; i--) {
    if (bytes[i] === pad) run++;
    else break;
  }

  const margin = 16;
  if (run < margin * 2) return null;
  return { minOff: bankEnd - run + margin, cursor: bankEnd - margin };
}

// Detect Gen 2 DV generation sequences calling Random() (starters/gifts) or BattleRandom() (wilds):
// `call Random|BattleRandom; ld b, a; call Random|BattleRandom; ld c, a`
export function findGbcDvSites(bytes: Uint8Array): { randomCpuAddr: number | null; sites: GbcDvSite[] } {
  const randomAddr = findGbcRandomAddr(bytes);
  if (randomAddr === null) {
    return { randomCpuAddr: null, sites: [] };
  }

  // BattleRandom sits immediately after Random (+19 bytes) in Gold/Silver/Crystal
  const validTargets = new Set<number>([randomAddr, randomAddr + 19]);
  const bankRegions = new Map<number, { minOff: number; cursor: number } | null>();
  const stubOffsetCache = new Map<string, number | null>();
  const allocStub = (bank: number, kind: 'bc_dv' | 'egg_dv', target: number, size: number): number | null => {
    const key = `${bank}:${kind}:${target}`;
    if (stubOffsetCache.has(key)) return stubOffsetCache.get(key) ?? null;
    if (!bankRegions.has(bank)) bankRegions.set(bank, findBankFreeRegion(bytes, bank));
    const reg = bankRegions.get(bank);
    if (!reg || reg.cursor - size < reg.minOff) {
      stubOffsetCache.set(key, null);
      return null;
    }
    reg.cursor -= size;
    stubOffsetCache.set(key, reg.cursor);
    return reg.cursor;
  };
  const sites: GbcDvSite[] = [];

  for (let off = 0x4000; off <= bytes.length - 8; off++) {
    if (
      bytes[off] === 0xcd &&
      bytes[off + 3] === 0x47 &&
      bytes[off + 4] === 0xcd &&
      bytes[off + 7] === 0x4f &&
      bytes[off + 1] === bytes[off + 5] &&
      bytes[off + 2] === bytes[off + 6]
    ) {
      const target = bytes[off + 1] | (bytes[off + 2] << 8);
      if (!validTargets.has(target)) continue;

      const bank = off >> 14;
      const freeSpaceOffset = allocStub(bank, 'bc_dv', target, 40);
      if (freeSpaceOffset !== null) {
        sites.push({
          offset: off,
          bank,
          randomCpuAddr: target,
          freeSpaceOffset,
          kind: 'bc_dv',
          role: target === randomAddr ? 'Starters / Dons / Événements' : 'Rencontres sauvages',
        });
      }
    }
  }

  // Also detect Gen 2 egg DV inheritance (breeding.asm / InitEgg)
  const eggSigLen = EGG_DV_INHERIT_SIG.length;
  for (let off = 0x4000; off <= bytes.length - eggSigLen; off++) {
    let ok = true;
    for (let i = 0; i < eggSigLen; i++) {
      if (bytes[off + i] !== EGG_DV_INHERIT_SIG[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    const bank = off >> 14;
    const freeSpaceOffset = allocStub(bank, 'egg_dv', randomAddr, 44);
    if (freeSpaceOffset !== null) {
      // Hook the last 4 bytes (`and $f8; add b; ld [hl], a`)
      sites.push({
        offset: off + eggSigLen - 4,
        bank,
        randomCpuAddr: randomAddr,
        freeSpaceOffset,
        kind: 'egg_dv',
        role: 'Œufs (Pension)',
      });
    }
    break;
  }

  return { randomCpuAddr: randomAddr, sites };
}

export function analyzeGbcRom(bytes: Uint8Array): GbcAnalysis {
  const header = parseGbcHeader(bytes);
  const warnings: string[] = [];

  if (!header.isOfficialGen2) {
    warnings.push(`Titre "${header.title}" non reconnu comme Pokémon Or, Argent ou Cristal.`);
  }

  const { randomCpuAddr, sites } = findGbcDvSites(bytes);
  if (randomCpuAddr === null) {
    warnings.push('Routine PRNG Random() (rDIV) introuvable en banque 0.');
  } else if (sites.length === 0) {
    warnings.push('Aucune routine de génération de DVs (call Random/BattleRandom) trouvée.');
  }

  return {
    header,
    randomCpuAddr,
    sites,
    readyToPatch: randomCpuAddr !== null && sites.length > 0,
    warnings,
  };
}

export interface GbcPatchOptions {
  wild?: boolean;
  staticGift?: boolean;
  egg?: boolean;
}

export function patchGbcRom(
  sourceBytes: Uint8Array,
  analysis: GbcAnalysis,
  targetDenominator: number,
  options: GbcPatchOptions = {}
): GbcPatchResult {
  if (!analysis.readyToPatch || analysis.randomCpuAddr === null || analysis.sites.length === 0) {
    throw new Error('ROM GBC non prête pour le patch.');
  }

  const allowWild = options.wild ?? true;
  const allowStatic = options.staticGift ?? true;
  const allowEgg = options.egg ?? true;
  const selectedSites = analysis.sites.filter((site) => {
    if (site.kind === 'egg_dv') return allowEgg;
    return site.randomCpuAddr === analysis.randomCpuAddr ? allowStatic : allowWild;
  });
  if (selectedSites.length === 0) {
    throw new Error('Active au moins une source de rencontre GBC (sauvages, starters/dons ou œufs).');
  }

  const rate = computeGbcShinyThreshold(targetDenominator);
  const patched = new Uint8Array(sourceBytes);
  const hunks: PatchHunk[] = [];

  // One stub per bank/kind (uses that bank's RNG call: Random or BattleRandom)
  const bankStubWritten = new Set<string>();
  let primaryStub: AssembledStub | null = null;

  for (const site of selectedSites) {
    const stubCpuAddr = romOffsetToGbAddr(site.freeSpaceOffset);
    const stubKey = `${site.bank}:${site.kind}:${site.randomCpuAddr}`;

    if (!bankStubWritten.has(stubKey)) {
      const stub =
        site.kind === 'egg_dv'
          ? assembleGbcEggShinyStub(site.freeSpaceOffset, site.randomCpuAddr, rate.threshold16)
          : assembleGbcShinyDvStub(site.freeSpaceOffset, site.randomCpuAddr, rate.threshold16);
      if (primaryStub === null) primaryStub = stub;
      hunks.push({
        offset: site.freeSpaceOffset,
        label: `Routine SM83 DVs shiny légaux — ${site.role} (Banque $${site.bank.toString(16).toUpperCase()})`,
        before: sourceBytes.slice(site.freeSpaceOffset, site.freeSpaceOffset + stub.bytes.length),
        after: stub.bytes,
      });
      patched.set(stub.bytes, site.freeSpaceOffset);
      bankStubWritten.add(stubKey);
    }

    const hookBytes =
      site.kind === 'egg_dv'
        ? encodeSm83EggHook(stubCpuAddr)
        : encodeSm83CallHook(stubCpuAddr);
    hunks.push({
      offset: site.offset,
      label: `Hook DVs — ${site.role} (Banque $${site.bank.toString(16).toUpperCase()})`,
      before: sourceBytes.slice(site.offset, site.offset + hookBytes.length),
      after: hookBytes,
    });
    patched.set(hookBytes, site.offset);
  }

  // Recalculate and update Game Boy global checksum (0x014E..0x014F, big-endian)
  const checksum = computeGbGlobalChecksum(patched);
  const csumBytes = new Uint8Array([(checksum >> 8) & 0xff, checksum & 0xff]);
  hunks.push({
    offset: 0x014e,
    label: 'Checksum global GBC (0x014E–0x014F)',
    before: sourceBytes.slice(0x014e, 0x0150),
    after: csumBytes,
  });
  patched.set(csumBytes, 0x014e);
  assertDifferentialPatch(sourceBytes, patched, hunks);

  const ipsPatch = encodeIpsPatch(hunks, sourceBytes);

  return {
    patched,
    ipsPatch,
    hunks,
    stub: primaryStub!,
    actualDenominator: rate.actualDenominator,
    percent: rate.percent,
    threshold16: rate.threshold16,
  };
}

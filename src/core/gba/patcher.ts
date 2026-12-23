// GBA Pokémon (Gen 3) legal PID-reroll patcher.
// Keeps IsShinyOtIdPersonality (< 8) untouched — hooks CreateBoxMon's player OTID branch.

import {
  assembleGbaRerollStub,
  encodeThumbLongJump,
  GBA_STUB_POOL_EXTRA,
  GBA_STUB_POOL_MAGIC,
  GBA_STUB_SIZE,
  type AssembledStub,
  type GbaStubRegisters,
} from '../asm/thumb.ts';
import { readAscii } from '../bytes.ts';
import { GBA_STUB_MAGIC, UNBOUNDED_ROLLS } from '../constants.ts';
import { encodeIpsPatch, type PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';
import { assertDifferentialPatch } from '../patch-validator.ts';
import { detectGbaPlugin } from '../plugins/registry.ts';
import type { GbaHookPluginData } from '../plugins/gba-cfru.ts';

const NINTENDO_LOGO_PREFIX = [0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21];

// Unique Thumb sequence in CreateBoxMon (OT_ID_PLAYER_ID branch):
// ldrb r1,[r2,#0xA]; ldrb r0,[r2,#0xB]; lsl r0,#8; orr r1,r0;
// ldrb r0,[r2,#0xC]; lsl r0,#16; orr r1,r0; ldrb r0,[r2,#0xD]; lsl r0,#24; orr r1,r0;
// str r1,[sp,#0x18]
const CREATE_BOX_MON_OTID_SIG = [
  0x91, 0x7a, 0xd0, 0x7a, 0x00, 0x02, 0x01, 0x43, 0x10, 0x7b, 0x00, 0x04,
  0x01, 0x43, 0x50, 0x7b, 0x00, 0x06, 0x01, 0x43, 0x06, 0x91,
];

const GAMES: Record<string, string> = {
  AXV: 'Pokémon Rubis',
  AXP: 'Pokémon Saphir',
  BPE: 'Pokémon Émeraude',
  BPR: 'Pokémon Rouge Feu',
  BPG: 'Pokémon Vert Feuille',
};

const REGIONS: Record<string, string> = {
  E: 'US / EN',
  F: 'FR',
  D: 'DE',
  S: 'ES',
  I: 'IT',
  J: 'JP',
};

export interface GbaHeader {
  title: string;
  gameCode: string;
  makerCode: string;
  version: number;
  gameName: string | null;
  region: string;
  isOfficialGen3: boolean;
  sizeBytes: number;
}

export interface GbaAnalysis {
  header: GbaHeader;
  randomOffset: number | null;
  rngStateAddr: number | null;
  hookOffset: number | null;
  returnOffset: number | null;
  freeSpaceOffset: number | null;
  alreadyPatched: boolean;
  existingExtraRolls: number | null;
  stubRegisters?: GbaStubRegisters;
  pluginMatch: { pluginId: string; pluginName: string; summary: string } | null;
  readyToPatch: boolean;
  warnings: string[];
}

export interface GbaPatchResult {
  patched: Uint8Array;
  ipsPatch: Uint8Array | null;
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
}

export function parseGbaHeader(bytes: Uint8Array): GbaHeader {
  if (bytes.length < 0xc0) {
    throw new Error('Fichier trop petit pour être une ROM GBA valide.');
  }
  const hasLogo = NINTENDO_LOGO_PREFIX.every((b, i) => bytes[0x04 + i] === b);
  if (!hasLogo) {
    throw new Error('En-tête GBA invalide (signature Nintendo manquante).');
  }

  const title = readAscii(bytes, 0xa0, 12);
  const gameCode = readAscii(bytes, 0xac, 4);
  const makerCode = readAscii(bytes, 0xb0, 2);
  const version = bytes[0xbc];
  const family = gameCode.slice(0, 3);
  const regionCode = gameCode.slice(3, 4);

  return {
    title,
    gameCode,
    makerCode,
    version,
    gameName: GAMES[family] ?? null,
    region: REGIONS[regionCode] ?? regionCode,
    isOfficialGen3: Boolean(GAMES[family]),
    sizeBytes: bytes.length,
  };
}

// Locate the main Gen 3 Random() via LCG constants (0x41C64E6D, 0x00006073)
// paired with an IWRAM gRngValue pointer (0x03xxxxxx) and the standard `ldr r2,[pc]; ldr r1,[r2]` prologue.
export function findRandomFunction(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fallback: number | null = null;

  for (let off = 0x200; off < bytes.length - 8; off += 4) {
    if (view.getUint32(off, true) !== 0x41c64e6d) continue;
    if (view.getUint32(off + 4, true) !== 0x00006073) continue;

    const rngPtr = view.getUint32(off - 4, true);
    const isIwram = (rngPtr & 0xff000000) === 0x03000000;

    // Walk backward up to 36 bytes for `ldr r2, [pc, #..]; ldr r1, [r2]` (0x4Axx, 0x6811)
    // or `ldr r1, [pc, #..]` (0x49xx)
    let entry: number | null = null;
    const start = Math.max(0x200, off - 36);
    for (let p = start; p < off - 2; p += 2) {
      const hw = view.getUint16(p, true);
      const next = view.getUint16(p + 2, true);
      if ((hw & 0xff00) === 0x4a00 && next === 0x6811) {
        entry = p;
        break;
      }
      if (entry === null && (hw & 0xfe00) === 0x4800) {
        entry = p;
      }
    }

    if (entry !== null) {
      if (isIwram) return entry; // Main gRngValue lives in IWRAM (0x03005D80 in Emerald)
      if (fallback === null) fallback = entry;
    }
  }
  return fallback;
}

// Extract gRngValue RAM address (0x03xxxxxx IWRAM or 0x02xxxxxx EWRAM) from Random()'s literal pool.
export function findRngStateAddress(bytes: Uint8Array, randomOffset: number): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = (randomOffset + 3) & ~3;
  const end = Math.min(bytes.length - 8, start + 0x48);
  for (let off = start; off <= end; off += 4) {
    if (view.getUint32(off, true) === 0x41c64e6d && view.getUint32(off + 4, true) === 0x00006073) {
      if (off >= 4) {
        const ptr = view.getUint32(off - 4, true);
        const hi = ptr & 0xff000000;
        if (hi === 0x03000000 || hi === 0x02000000) return ptr;
      }
    }
  }
  return null;
}

// Find CreateBoxMon's playerTrainerId assembly sequence (`OT_ID_PLAYER_ID` branch).
export function findCreateBoxMonHook(bytes: Uint8Array): { hookOffset: number; returnOffset: number } | null {
  const sigLen = CREATE_BOX_MON_OTID_SIG.length;
  for (let off = 0x200; off <= bytes.length - sigLen; off += 2) {
    let ok = true;
    for (let i = 0; i < sigLen; i++) {
      if (bytes[off + i] !== CREATE_BOX_MON_OTID_SIG[i]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return { hookOffset: off, returnOffset: off + sigLen };
    }
  }
  return null;
}

// Scan aligned 32-bit ROM words for pointers (0x08xxxxxx / 0x09xxxxxx) targeting [startOff, startOff + len)
export function findRomPointerIntoRange(
  bytes: Uint8Array,
  startOff: number,
  len: number
): number | null {
  const lo = (0x08000000 + startOff) >>> 0;
  const hi = (lo + len) >>> 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let off = 0x200; off <= bytes.length - 4; off += 4) {
    if (off >= startOff && off < startOff + len) continue;
    const w = view.getUint32(off, true);
    if (w >= lo && w < hi) return off;
  }
  return null;
}

// Find a 4-byte-aligned block of 0xFF free space anywhere in the ROM (scanning from the end).
// Skips candidate blocks referenced by any aligned 0x08xxxxxx/0x09xxxxxx word (up to 16 retries),
// falling back to the first 0xFF block if every candidate has a reference.
export function findFreeSpace(bytes: Uint8Array, neededBytes: number): number | null {
  const margin = 32;
  const totalRun = neededBytes + margin * 2;
  let run = 0;
  let fallback: number | null = null;
  let retries = 0;

  for (let i = bytes.length - 1; i >= 0x1000; i--) {
    if (bytes[i] === 0xff) {
      run++;
      if (run >= totalRun) {
        const candidate = (i + margin + 3) & ~3;
        if (candidate + neededBytes + margin <= i + run) {
          if (findRomPointerIntoRange(bytes, candidate, neededBytes) === null) {
            return candidate;
          }
          if (fallback === null) fallback = candidate;
          if (++retries >= 16) return fallback;
          run = 0;
          i = Math.max(0x1000, candidate - margin);
        }
      }
    } else {
      run = 0;
    }
  }
  return fallback;
}

// Detect whether a ShinyForge Thumb reroll stub is already injected into this GBA ROM and read its extraRolls.
function detectAlreadyPatchedGba(bytes: Uint8Array): { offset: number; extraRolls: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let off = 0x200; off <= bytes.length - 0x64; off += 4) {
    if (bytes[off] !== 0x70 || bytes[off + 1] !== 0xb5) continue;
    // v6 inline LCG stub (0x90 bytes, cmp r1, #8 @ 0x26, SFv1 magic @ 0x8C)
    if (
      bytes[off + 0x26] === 0x08 &&
      bytes[off + 0x27] === 0x29 &&
      off + GBA_STUB_SIZE <= bytes.length &&
      view.getUint32(off + GBA_STUB_POOL_MAGIC, true) === GBA_STUB_MAGIC
    ) {
      return { offset: off, extraRolls: view.getUint32(off + GBA_STUB_POOL_EXTRA, true) };
    }
    // v5.1 / v5.0 / legacy stubs (cmp r0, #8 @ 0x2A)
    if (bytes[off + 0x2a] === 0x08 && bytes[off + 0x2b] === 0x28) {
      if (off + 0x74 <= bytes.length && view.getUint32(off + 0x70, true) === GBA_STUB_MAGIC) {
        return { offset: off, extraRolls: view.getUint32(off + 0x64, true) };
      }
      const hasLegacyV5 = off + 0x68 <= bytes.length && view.getUint32(off + 0x64, true) === GBA_STUB_MAGIC;
      const isLegacy = bytes[off + 2] === 0x94 && bytes[off + 3] === 0x7a && bytes[off + 0x54] === 0x18 && bytes[off + 0x55] === 0x47;
      if (hasLegacyV5 || isLegacy) {
        return { offset: off, extraRolls: view.getUint32(off + 0x58, true) };
      }
    }
  }
  return null;
}

function describeExistingRolls(extraRolls: number): string {
  if (extraRolls === UNBOUNDED_ROLLS) return '1/1 garanti';
  const rolls = extraRolls + 1;
  const prob = 1 - Math.pow(1 - 1 / 8192, rolls);
  return `~1/${(1 / prob).toFixed(1)} (${rolls} tirages PID)`;
}

export function analyzeGbaRom(bytes: Uint8Array): GbaAnalysis {
  const header = parseGbaHeader(bytes);
  const warnings: string[] = [];
  const existing = detectAlreadyPatchedGba(bytes);
  const alreadyPatched = existing !== null;
  const existingExtraRolls = existing?.extraRolls ?? null;

  if (existing !== null) {
    warnings.push(
      `ROM GBA déjà patchée par ShinyForge (taux actuel : ${describeExistingRolls(existing.extraRolls)}). Utilise ta ROM originale pour changer de taux.`
    );
  }

  // Scan Random() and free space ONCE (avoids re-scanning 32 MB ROMs across plugins + vanilla)
  const randomOffset = findRandomFunction(bytes);
  const rngStateAddr = randomOffset !== null ? findRngStateAddress(bytes, randomOffset) : null;
  const freeSpaceOffset = findFreeSpace(bytes, GBA_STUB_SIZE);

  const validateGbaPluginData = (d: GbaHookPluginData): string | null => {
    if (
      !Number.isInteger(d.hookOffset) ||
      !Number.isInteger(d.returnOffset) ||
      !Number.isInteger(d.freeSpaceOffset) ||
      d.hookOffset < 0 ||
      d.returnOffset <= d.hookOffset ||
      d.freeSpaceOffset < 0 ||
      (d.hookOffset & 1) !== 0 ||
      (d.returnOffset & 1) !== 0 ||
      (d.freeSpaceOffset & 3) !== 0 ||
      d.returnOffset > bytes.length ||
      d.freeSpaceOffset + GBA_STUB_SIZE > bytes.length ||
      d.returnOffset - d.hookOffset < 8
    ) {
      return 'Sortie plugin GBA rejetée : offsets ou alignement hors limites.';
    }
    const hookEnd = d.returnOffset;
    const freeEnd = d.freeSpaceOffset + GBA_STUB_SIZE;
    if (d.hookOffset < freeEnd && d.freeSpaceOffset < hookEnd) {
      return 'Sortie plugin GBA rejetée : chevauchement entre le hook et la zone libre.';
    }
    const ptrRef = findRomPointerIntoRange(bytes, d.freeSpaceOffset, GBA_STUB_SIZE);
    if (ptrRef !== null) {
      warnings.push(
        `Attention : un pointeur ROM à 0x${ptrRef.toString(16).toUpperCase()} référence le bloc 0xFF candidat du plugin (0x${d.freeSpaceOffset.toString(16).toUpperCase()}).`
      );
    }
    return null;
  };

  const pluginHit = detectGbaPlugin({ bytes, header, randomOffset, freeSpaceOffset });
  if (pluginHit && pluginHit.plugin.priority >= 100) {
    const d = pluginHit.detection.data as GbaHookPluginData;
    const pluginErr = validateGbaPluginData(d);
    const pluginRngState = findRngStateAddress(bytes, d.randomOffset) ?? rngStateAddr;
    if (pluginHit.detection.warnings) warnings.push(...pluginHit.detection.warnings);
    if (pluginErr) warnings.push(pluginErr);
    if (pluginRngState === null) warnings.push('Adresse RAM gRngValue introuvable dans le pool de Random().');
    return {
      header,
      randomOffset: d.randomOffset,
      rngStateAddr: pluginRngState,
      hookOffset: pluginErr ? null : d.hookOffset,
      returnOffset: pluginErr ? null : d.returnOffset,
      freeSpaceOffset: pluginErr ? null : d.freeSpaceOffset,
      alreadyPatched: alreadyPatched || pluginHit.detection.alreadyPatched,
      existingExtraRolls,
      stubRegisters: { rBase: d.rBase, rOut: d.rOut, otIdSpOffset: d.otIdSpOffset },
      pluginMatch: {
        pluginId: pluginHit.detection.pluginId,
        pluginName: pluginHit.detection.pluginName,
        summary: pluginHit.detection.summary,
      },
      readyToPatch: !alreadyPatched && !pluginHit.detection.alreadyPatched && pluginErr === null && pluginRngState !== null,
      warnings,
    };
  }

  const hook = findCreateBoxMonHook(bytes);

  if (hook === null && pluginHit) {
    const d = pluginHit.detection.data as GbaHookPluginData;
    const pluginErr = validateGbaPluginData(d);
    const pluginRngState = findRngStateAddress(bytes, d.randomOffset) ?? rngStateAddr;
    if (pluginHit.detection.warnings) warnings.push(...pluginHit.detection.warnings);
    if (pluginErr) warnings.push(pluginErr);
    if (pluginRngState === null) warnings.push('Adresse RAM gRngValue introuvable dans le pool de Random().');
    return {
      header,
      randomOffset: d.randomOffset,
      rngStateAddr: pluginRngState,
      hookOffset: pluginErr ? null : d.hookOffset,
      returnOffset: pluginErr ? null : d.returnOffset,
      freeSpaceOffset: pluginErr ? null : d.freeSpaceOffset,
      alreadyPatched: alreadyPatched || pluginHit.detection.alreadyPatched,
      existingExtraRolls,
      stubRegisters: { rBase: d.rBase, rOut: d.rOut, otIdSpOffset: d.otIdSpOffset },
      pluginMatch: {
        pluginId: pluginHit.detection.pluginId,
        pluginName: pluginHit.detection.pluginName,
        summary: pluginHit.detection.summary,
      },
      readyToPatch: !alreadyPatched && !pluginHit.detection.alreadyPatched && pluginErr === null && pluginRngState !== null,
      warnings,
    };
  }

  if (!header.isOfficialGen3) {
    warnings.push(`Game Code "${header.gameCode}" non reconnu comme un jeu Pokémon G3 officiel.`);
  }
  if (randomOffset === null) {
    warnings.push('Routine PRNG Random() (constantes LCG 0x41C64E6D / 0x6073) introuvable.');
  } else if (rngStateAddr === null) {
    warnings.push('Adresse RAM gRngValue (0x03xxxxxx / 0x02xxxxxx) introuvable dans le pool de Random().');
  }
  if (hook === null) {
    warnings.push('Routine CreateBoxMon (chargement OTID joueur) introuvable dans cette ROM.');
  } else if (header.isOfficialGen3 && header.gameCode.slice(0, 3) !== 'BPE' && header.gameCode.slice(0, 3) !== 'BPR') {
    warnings.push(
      `Note ${header.gameName} : hook CreateBoxMon validé sur Émeraude & Rouge Feu ; vérifie la stabilité en émulateur sur cette révision.`
    );
  }
  if (freeSpaceOffset === null) {
    warnings.push(`Aucun bloc libre (0xFF, ${GBA_STUB_SIZE} octets) trouvé dans cette ROM.`);
  } else {
    const ptrRef = findRomPointerIntoRange(bytes, freeSpaceOffset, GBA_STUB_SIZE);
    if (ptrRef !== null) {
      warnings.push(
        `Attention : un pointeur ROM à 0x${ptrRef.toString(16).toUpperCase()} référence le bloc 0xFF candidat (0x${freeSpaceOffset.toString(16).toUpperCase()}). Vérifie la ROM en émulateur.`
      );
    }
    if (freeSpaceOffset + GBA_STUB_SIZE > 0xffffff) {
      warnings.push(
        'Espace libre au-delà de 16 Mo : export ROM .gba et patch .bps actifs (.ips limité à 16 Mo).'
      );
    }
  }

  return {
    header,
    randomOffset,
    rngStateAddr,
    hookOffset: hook?.hookOffset ?? null,
    returnOffset: hook?.returnOffset ?? null,
    freeSpaceOffset,
    alreadyPatched,
    existingExtraRolls,
    pluginMatch: null,
    readyToPatch: !alreadyPatched && randomOffset !== null && rngStateAddr !== null && hook !== null && freeSpaceOffset !== null,
    warnings,
  };
}

export function patchGbaRom(
  sourceBytes: Uint8Array,
  analysis: GbaAnalysis,
  targetDenominator: number
): GbaPatchResult {
  if (
    !analysis.readyToPatch ||
    analysis.randomOffset === null ||
    analysis.rngStateAddr === null ||
    analysis.hookOffset === null ||
    analysis.returnOffset === null ||
    analysis.freeSpaceOffset === null
  ) {
    throw new Error('ROM non prête pour le patch (analyse incomplète).');
  }

  const plan = computeRerollPlan(targetDenominator, 8192);
  const stub = assembleGbaRerollStub(
    analysis.freeSpaceOffset,
    analysis.rngStateAddr,
    analysis.returnOffset,
    plan.extraRolls,
    analysis.stubRegisters
  );
  const hookBytes = encodeThumbLongJump(analysis.hookOffset, analysis.freeSpaceOffset);
  if (hookBytes.length > analysis.returnOffset - analysis.hookOffset) {
    throw new Error(
      `Fenêtre de hook GBA trop étroite (${analysis.returnOffset - analysis.hookOffset} o < ${hookBytes.length} o).`
    );
  }

  const patched = new Uint8Array(sourceBytes);
  const hookLabel = analysis.pluginMatch
    ? `Hook ${analysis.pluginMatch.pluginName} (saut long ARMv4T)`
    : 'Hook CreateBoxMon (saut long ARMv4T vers routine PID)';

  const hunks: PatchHunk[] = [
    {
      offset: analysis.hookOffset,
      label: hookLabel,
      before: sourceBytes.slice(analysis.hookOffset, analysis.hookOffset + hookBytes.length),
      after: hookBytes,
    },
    {
      offset: analysis.freeSpaceOffset,
      label: `Routine Thumb légale (${plan.extraRolls === 0xffffffff ? 'shiny garanti' : `${plan.extraRolls} relances PID`})`,
      before: sourceBytes.slice(analysis.freeSpaceOffset, analysis.freeSpaceOffset + stub.bytes.length),
      after: stub.bytes,
    },
  ];

  for (const hunk of hunks) {
    patched.set(hunk.after, hunk.offset);
  }
  assertDifferentialPatch(sourceBytes, patched, hunks);

  const fitsIps = hunks.every((h) => h.offset + h.after.length <= 0xffffff);
  const ipsPatch = fitsIps ? encodeIpsPatch(hunks, sourceBytes) : null;

  return { patched, ipsPatch, hunks, stub, plan };
}

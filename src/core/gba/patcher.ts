// GBA Pokémon (Gen 3) legal PID-reroll patcher.
// Keeps IsShinyOtIdPersonality (< 8) untouched — hooks CreateBoxMon's player OTID branch.

import {
  assembleGbaRerollStub,
  encodeThumbLongJump,
  type AssembledStub,
} from '../asm/thumb.ts';
import { encodeIpsPatch, type PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';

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
  hookOffset: number | null;
  returnOffset: number | null;
  freeSpaceOffset: number | null;
  readyToPatch: boolean;
  warnings: string[];
}

export interface GbaPatchResult {
  patched: Uint8Array;
  ipsPatch: Uint8Array;
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = start; i < start + len && i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 0x20 && c <= 0x7e) out += String.fromCharCode(c);
  }
  return out.trim();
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

// Find a 4-byte-aligned block of 0xFF free space anywhere in the ROM (scanning from the end).
export function findFreeSpace(bytes: Uint8Array, neededBytes: number): number | null {
  const margin = 32;
  const totalRun = neededBytes + margin * 2;
  let run = 0;

  for (let i = bytes.length - 1; i >= 0x1000; i--) {
    if (bytes[i] === 0xff) {
      run++;
      if (run >= totalRun) {
        const candidate = (i + margin + 3) & ~3;
        if (candidate + neededBytes + margin <= i + run) {
          return candidate;
        }
      }
    } else {
      run = 0;
    }
  }
  return null;
}

export function analyzeGbaRom(bytes: Uint8Array): GbaAnalysis {
  const header = parseGbaHeader(bytes);
  const warnings: string[] = [];

  if (!header.isOfficialGen3) {
    warnings.push(`Game Code "${header.gameCode}" non reconnu comme un jeu Pokémon G3 officiel.`);
  }

  const randomOffset = findRandomFunction(bytes);
  if (randomOffset === null) {
    warnings.push('Routine PRNG Random() (constantes LCG 0x41C64E6D / 0x6073) introuvable.');
  }

  const hook = findCreateBoxMonHook(bytes);
  if (hook === null) {
    warnings.push('Routine CreateBoxMon (chargement OTID joueur) introuvable dans cette ROM.');
  } else if (header.isOfficialGen3 && header.gameCode.slice(0, 3) !== 'BPE') {
    warnings.push(
      `Note ${header.gameName} : hook CreateBoxMon validé sur Émeraude ; vérifie la stabilité en émulateur sur cette révision.`
    );
  }

  const freeSpaceOffset = findFreeSpace(bytes, 0x64);
  if (freeSpaceOffset === null) {
    warnings.push('Aucun bloc libre (0xFF, 100 octets) trouvé dans cette ROM.');
  }

  return {
    header,
    randomOffset,
    hookOffset: hook?.hookOffset ?? null,
    returnOffset: hook?.returnOffset ?? null,
    freeSpaceOffset,
    readyToPatch: randomOffset !== null && hook !== null && freeSpaceOffset !== null,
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
    analysis.hookOffset === null ||
    analysis.returnOffset === null ||
    analysis.freeSpaceOffset === null
  ) {
    throw new Error('ROM non prête pour le patch (analyse incomplète).');
  }

  const plan = computeRerollPlan(targetDenominator, 8192);
  const stub = assembleGbaRerollStub(
    analysis.freeSpaceOffset,
    analysis.randomOffset,
    analysis.returnOffset,
    plan.extraRolls
  );
  const hookBytes = encodeThumbLongJump(analysis.hookOffset, analysis.freeSpaceOffset);

  const patched = new Uint8Array(sourceBytes);

  const hunks: PatchHunk[] = [
    {
      offset: analysis.hookOffset,
      label: 'Hook CreateBoxMon (saut long ARMv4T vers routine PID)',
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

  const ipsPatch = encodeIpsPatch(hunks, sourceBytes);

  return { patched, ipsPatch, hunks, stub, plan };
}

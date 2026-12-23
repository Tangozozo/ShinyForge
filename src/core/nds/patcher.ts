// Nintendo DS (Gen 4 & Gen 5) NitroFS parser and legal PID-reroll patcher.
// Reads only the 512-byte header + arm9.bin (~600 KB) so 512 MB ROMs run in < 50 ms in browser.

import type { AsmLine, AssembledStub } from '../asm/thumb.ts';
import { readAscii } from '../bytes.ts';
import { normalizeHunks } from '../hunks.ts';
import type { PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';
import { assertDifferentialPatch } from '../patch-validator.ts';
import { ndsBoundlessBw2Plugin, type BoundlessBw2Data } from '../plugins/nds-boundless-bw2.ts';
import type { DrayanoModData } from '../plugins/nds-drayano.ts';
import { detectNdsPlugin } from '../plugins/registry.ts';
import type { PluginDetection } from '../plugins/types.ts';
import {
  blzCompress,
  blzDecompress,
  blzDecompressInPlace,
  computeNdsCrc16,
  findCompStaticEndOffset,
  isArm9BlzCompressed,
} from './blz.ts';

const NDS_GAMES: Record<string, { name: string; gen: 4 | 5 }> = {
  ADA: { name: 'Pokémon Diamant', gen: 4 },
  APA: { name: 'Pokémon Perle', gen: 4 },
  CPU: { name: 'Pokémon Platine', gen: 4 },
  IPK: { name: 'Pokémon HeartGold', gen: 4 },
  IPG: { name: 'Pokémon SoulSilver', gen: 4 },
  IRB: { name: 'Pokémon Noir', gen: 5 },
  IRA: { name: 'Pokémon Blanc', gen: 5 },
  IRE: { name: 'Pokémon Noir 2', gen: 5 },
  IRD: { name: 'Pokémon Blanc 2', gen: 5 },
  IMW: { name: 'Pokémon Boundless Black 2 (Hack G5)', gen: 5 },
};

const NDS_REGIONS: Record<string, string> = {
  E: 'US / EN',
  F: 'FR',
  D: 'DE',
  S: 'ES',
  I: 'IT',
  J: 'JP',
  O: 'US / EU',
};

export interface NdsHeader {
  title: string;
  gameCode: string;
  makerCode: string;
  version: number;
  gameName: string | null;
  gen: 4 | 5 | null;
  region: string;
  arm9Offset: number;
  arm9Entry: number;
  arm9RamAddr: number;
  arm9Size: number;
  sizeBytes: number;
}

export interface NdsRerollSite {
  decompOffset: number;
  compOffset: number; // Offset inside arm9.bin (compressed or uncompressed)
  romOffset: number;  // Absolute offset in the .nds file
  opcodeByte: number; // Thumb opcode byte (0x25, 0x26, 0x36)
  currentImm: number;
  addBias: number;    // 0 for `mov rX, #N`, 2 for `add r6, #(N-2)` where r6==2
  label: string;
}

export type NdsHookMode = 'gen4-official' | 'gen5-official' | 'inplace-counters' | 'unsupported';

export interface NdsOfficialHook {
  gen: 4 | 5;
  hookDecompOffset: number; // 4-byte BL site inside arm9Dec
  caveDecompOffset: number; // 4-byte aligned free cave inside uncompressed [SDK+NINTENDO:
  caveSize: number;
  rngAddr: number;          // LCRNG (G4) or Random (G5) RAM address
  setValueAddr?: number;    // BoxPokemon_SetValue RAM address (G4 only)
  gSaveDataPtrAddr?: number;     // &gSaveData global pointer in RAM (G4 only)
  getTrainerInfoAddr?: number;   // SaveData_GetTrainerInfo RAM address (G4 only)
}

export interface NdsAnalysis {
  header: NdsHeader;
  arm9Compressed: boolean;
  arm9DecompSize: number;
  mode: NdsHookMode;
  isShinyOffset: number | null;
  restoreIsShinyOffset: number | null;
  officialHook: NdsOfficialHook | null;
  rerollSites: NdsRerollSite[];
  alreadyPatched: boolean;
  existingExtraRolls: number | null;
  pluginMatch: { pluginId: string; pluginName: string; summary: string } | null;
  boundlessDetection?: PluginDetection<BoundlessBw2Data>;
  readyToPatch: boolean;
  warnings: string[];
}

export interface NdsPatchResult {
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
}

export function parseNdsHeader(headerBytes: Uint8Array, totalRomSize: number): NdsHeader {
  if (headerBytes.length < 0x160) {
    throw new Error('En-tête NDS trop court.');
  }
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const title = readAscii(headerBytes, 0x00, 12);
  const gameCode = readAscii(headerBytes, 0x0c, 4);
  const makerCode = readAscii(headerBytes, 0x10, 2);
  const version = headerBytes[0x1e];
  const arm9Offset = view.getUint32(0x20, true);
  const arm9Entry = view.getUint32(0x24, true);
  const arm9RamAddr = view.getUint32(0x28, true);
  const arm9Size = view.getUint32(0x2c, true);

  if (
    arm9Offset < 0x200 ||
    arm9Size === 0 ||
    arm9Size > 16 * 1024 * 1024 ||
    arm9Offset + arm9Size > totalRomSize
  ) {
    throw new Error('En-tête NDS invalide (offsets ARM9 incohérents).');
  }

  const info = NDS_GAMES[gameCode.slice(0, 3)] ?? null;
  const regionCode = gameCode.slice(3, 4);

  return {
    title,
    gameCode,
    makerCode,
    version,
    gameName: info?.name ?? null,
    gen: info?.gen ?? null,
    region: NDS_REGIONS[regionCode] ?? regionCode,
    arm9Offset,
    arm9Entry,
    arm9RamAddr,
    arm9Size,
    sizeBytes: totalRomSize,
  };
}

// Locate vanilla isShiny(tid_sid, pid):
// Gen 5: `cmp r0, #8; bcs +2; mov r0, #1; bx lr; mov r0, #0; bx lr`
// Gen 4: `cmp r0, #8; bcs +2; mov r0, #1; b +2; mov r0, #0; lsl r0, #24; lsr r0, #24; bx lr`
function findIsShinyOffset(arm9Dec: Uint8Array): number | null {
  const sigs = [
    [0x08, 0x28, 0x01, 0xd2, 0x01, 0x20, 0x70, 0x47, 0x00, 0x20, 0x70, 0x47],
    [0x08, 0x28, 0x01, 0xd2, 0x01, 0x20, 0x00, 0xe0, 0x00, 0x20, 0x00, 0x06, 0x00, 0x0e, 0x70, 0x47],
  ];
  for (const sig of sigs) {
    for (let off = 0; off <= arm9Dec.length - sig.length; off += 2) {
      let ok = true;
      for (let i = 0; i < sig.length; i++) {
        if (arm9Dec[off + i] !== sig[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return off;
    }
  }
  return null;
}

function decodeThumbBlTarget(buf: Uint8Array, off: number, baseAddr: number): number | null {
  if (off < 0 || off + 4 > buf.length) return null;
  const ins1 = buf[off] | (buf[off + 1] << 8);
  const ins2 = buf[off + 2] | (buf[off + 3] << 8);
  if ((ins1 & 0xf800) !== 0xf000 || (ins2 & 0xf800) !== 0xf800) return null;
  let imm = ((ins1 & 0x7ff) << 12) | ((ins2 & 0x7ff) << 1);
  if (imm & 0x400000) imm -= 0x800000;
  return (baseAddr + off + 4 + imm) >>> 0;
}

function encodeThumbBl(fromOff: number, toOff: number): Uint8Array {
  const rel = toOff - (fromOff + 4);
  if (rel < -0x400000 || rel > 0x3ffffe || (rel & 1) !== 0) {
    throw new Error(`Branche Thumb BL hors portée (rel=${rel}).`);
  }
  const hi = 0xf000 | ((rel >>> 12) & 0x7ff);
  const lo = 0xf800 | ((rel >>> 1) & 0x7ff);
  return new Uint8Array([hi & 0xff, (hi >>> 8) & 0xff, lo & 0xff, (lo >>> 8) & 0xff]);
}

// Locate NitroSDK static Lotcheck version strings (`[SDK+NINTENDO:...`) in uncompressed prefix (< 0x4000)
function findSdkStringCave(arm9Dec: Uint8Array, minBytes: number): { offset: number; size: number } | null {
  const needle = '[SDK+NINTENDO:';
  const limit = Math.min(arm9Dec.length - needle.length, 0x3e00);
  for (let off = 0x800; off < limit; off++) {
    let ok = true;
    for (let i = 0; i < needle.length; i++) {
      if (arm9Dec[off + i] !== needle.charCodeAt(i)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let end = off;
    while (end < 0x3f00 && end < arm9Dec.length && (arm9Dec[end] === 0 || (arm9Dec[end] >= 0x20 && arm9Dec[end] <= 0x7e))) {
      end++;
    }
    const alignedStart = (off + 3) & ~3;
    const size = end - alignedStart;
    if (size >= minBytes) return { offset: alignedStart, size };
  }
  return null;
}

// Locate Gen 4 SaveData_GetTrainerInfo + &gSaveData (DPPl / HGSS)
function findGen4SaveDataInfo(
  arm9Dec: Uint8Array,
  ramAddr: number
): { gSaveDataPtrAddr: number; getTrainerInfoAddr: number } | null {
  const view = new DataView(arm9Dec.buffer, arm9Dec.byteOffset, arm9Dec.byteLength);
  // SaveData_GetTrainerInfo: `push {r3, lr}; mov r1, #1; bl SaveData_GetSubstruct; add r0, #4; pop {r3, pc}`
  for (let off = 0x4000; off <= arm9Dec.length - 12; off += 2) {
    if (
      arm9Dec[off] === 0x08 && arm9Dec[off + 1] === 0xb5 &&
      arm9Dec[off + 2] === 0x01 && arm9Dec[off + 3] === 0x21 &&
      arm9Dec[off + 8] === 0x00 && arm9Dec[off + 9] === 0x1d &&
      arm9Dec[off + 10] === 0x08 && arm9Dec[off + 11] === 0xbd
    ) {
      const getSubAddr = decodeThumbBlTarget(arm9Dec, off + 4, ramAddr);
      if (getSubAddr === null) continue;
      const getSubOff = getSubAddr - ramAddr;
      // SaveData_Ptr() sits right before SaveData_GetSubstruct (-0x18 on Pl/HGSS, up to -0x24 on DP)
      for (const delta of [0x18, 0x14, 0x1c, 0x20, 0x24]) {
        const ptrFn = getSubOff - delta;
        if (ptrFn < 0 || ptrFn + 4 > arm9Dec.length) continue;
        if (
          arm9Dec[ptrFn] === 0x08 &&
          arm9Dec[ptrFn + 1] === 0xb5 &&
          arm9Dec[ptrFn + 3] === 0x48
        ) {
          const poolOff = (((ptrFn + 2) + 4) & ~3) + arm9Dec[ptrFn + 2] * 4;
          if (poolOff + 4 <= arm9Dec.length) {
            return {
              gSaveDataPtrAddr: view.getUint32(poolOff, true),
              getTrainerInfoAddr: (ramAddr + off) >>> 0,
            };
          }
        }
      }
    }
  }
  return null;
}

// Gen 4 (DPPl / HGSS): BoxPokemon_InitWith PID setup right before `bl BoxPokemon_SetValue`
function findGen4OfficialHook(arm9Dec: Uint8Array, ramAddr: number): NdsOfficialHook | null {
  // 0c 98 00 28 07 d1 [bl LCRNG] 04 1c [bl LCRNG] 00 04 20 43 0d 90 28 1c 00 21 0d aa [bl SetValue]
  for (let off = 0x4000; off <= arm9Dec.length - 32; off += 2) {
    if (
      arm9Dec[off] === 0x0c && arm9Dec[off + 1] === 0x98 &&
      arm9Dec[off + 2] === 0x00 && arm9Dec[off + 3] === 0x28 &&
      arm9Dec[off + 4] === 0x07 && arm9Dec[off + 5] === 0xd1 &&
      arm9Dec[off + 10] === 0x04 && arm9Dec[off + 11] === 0x1c &&
      arm9Dec[off + 16] === 0x00 && arm9Dec[off + 17] === 0x04 &&
      arm9Dec[off + 18] === 0x20 && arm9Dec[off + 19] === 0x43 &&
      arm9Dec[off + 20] === 0x0d && arm9Dec[off + 21] === 0x90 &&
      arm9Dec[off + 22] === 0x28 && arm9Dec[off + 23] === 0x1c &&
      arm9Dec[off + 24] === 0x00 && arm9Dec[off + 25] === 0x21 &&
      arm9Dec[off + 26] === 0x0d && arm9Dec[off + 27] === 0xaa
    ) {
      const lcrng1 = decodeThumbBlTarget(arm9Dec, off + 6, ramAddr);
      const lcrng2 = decodeThumbBlTarget(arm9Dec, off + 12, ramAddr);
      const setVal = decodeThumbBlTarget(arm9Dec, off + 28, ramAddr);
      if (lcrng1 !== null && lcrng1 === lcrng2 && setVal !== null) {
        const cave = findSdkStringCave(arm9Dec, 116);
        const saveInfo = findGen4SaveDataInfo(arm9Dec, ramAddr);
        if (!cave || !saveInfo) return null;
        return {
          gen: 4,
          hookDecompOffset: off + 28,
          caveDecompOffset: cave.offset,
          caveSize: cave.size,
          rngAddr: lcrng1,
          setValueAddr: setVal,
          gSaveDataPtrAddr: saveInfo.gSaveDataPtrAddr,
          getTrainerInfoAddr: saveInfo.getTrainerInfoAddr,
        };
      }
    }
  }
  return null;
}

// Gen 5 (BW1 / BW2): CalcPID ability-bit finalize + `mov r0, r4; pop {r3-r7, pc}`
function findGen5OfficialHook(arm9Dec: Uint8Array, ramAddr: number): NdsOfficialHook | null {
  const tail = [
    0x01, 0x20, 0x06, 0x99, 0x00, 0x04, 0x22, 0x1c, 0x02, 0x40,
    0x09, 0x04, 0x8a, 0x42, 0x00, 0xd0, 0x44, 0x40, 0x20, 0x1c, 0xf8, 0xbd,
  ];
  for (let off = 0x4000; off <= arm9Dec.length - tail.length; off += 2) {
    let ok = true;
    for (let i = 0; i < tail.length; i++) {
      if (arm9Dec[off + i] !== tail[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const hookOff = off + 18; // `mov r0, r4; pop {r3-r7, pc}` (4 bytes)
    // Extract Random(0) from CalcPID's `mov r0, #0; bl Random` (canonically at hookOff - 0xb0, fallback window -0xe0..-0x80)
    let randAddr: number | null = null;
    const tryRandAt = (blOff: number): number | null => {
      if (blOff < 2 || arm9Dec[blOff - 2] !== 0x00 || arm9Dec[blOff - 1] !== 0x20) return null;
      return decodeThumbBlTarget(arm9Dec, blOff, ramAddr);
    };
    randAddr = tryRandAt(hookOff - 0xb0);
    if (randAddr === null) {
      const winStart = Math.max(0x4002, hookOff - 0xe0);
      const winEnd = Math.max(winStart, hookOff - 0x80);
      for (let p = winEnd; p >= winStart; p -= 2) {
        randAddr = tryRandAt(p);
        if (randAddr !== null) break;
      }
    }
    if (randAddr === null) continue;
    const cave = findSdkStringCave(arm9Dec, 88);
    if (!cave) return null;
    return {
      gen: 5,
      hookDecompOffset: hookOff,
      caveDecompOffset: cave.offset,
      caveSize: cave.size,
      rngAddr: randAddr,
    };
  }
  return null;
}

// Detect whether a ShinyForge G4 or G5 Thumb stub is already injected in the ARM9 SDK cave (< 0x4000)
// and read its currently encoded extraRolls.
function detectAlreadyPatchedNds(arm9Dec: Uint8Array): { gen: 4 | 5; offset: number; extraRolls: number } | null {
  const view = new DataView(arm9Dec.buffer, arm9Dec.byteOffset, arm9Dec.byteLength);
  const limit = Math.min(arm9Dec.length - 0x64, 0x3f00);
  for (let off = 0x800; off < limit; off += 4) {
    // Gen 4 stub: `push {r0-r2, r4-r7, lr}` (f7 b5) + `cmp r0, #8` (08 28) at +0x3c -> extraRolls at +0x60
    if (
      arm9Dec[off] === 0xf7 &&
      arm9Dec[off + 1] === 0xb5 &&
      arm9Dec[off + 0x3c] === 0x08 &&
      arm9Dec[off + 0x3d] === 0x28
    ) {
      return { gen: 4, offset: off, extraRolls: view.getUint32(off + 0x60, true) };
    }
    // Gen 5 stub: `ldr r0, [sp, #0x1c]` (07 98) + `cmp r0, #1/#2` (01/02 28) + `cmp r0, #8` (08 28) at +0x1e -> extraRolls at +0x50
    if (
      arm9Dec[off] === 0x07 &&
      arm9Dec[off + 1] === 0x98 &&
      (arm9Dec[off + 2] === 0x01 || arm9Dec[off + 2] === 0x02) &&
      arm9Dec[off + 3] === 0x28 &&
      arm9Dec[off + 0x1e] === 0x08 &&
      arm9Dec[off + 0x1f] === 0x28
    ) {
      return { gen: 5, offset: off, extraRolls: view.getUint32(off + 0x50, true) };
    }
  }
  return null;
}

function describeExistingNdsRolls(extraRolls: number): string {
  if (extraRolls === 0xffffffff) return '1/1 garanti';
  const rolls = extraRolls + 1;
  const prob = 1 - Math.pow(1 - 1 / 8192, rolls);
  return `~1/${(1 / prob).toFixed(1)} (${rolls} tirages PID)`;
}

function assembleGen4Stub(hook: NdsOfficialHook, extraRolls: number): AssembledStub {
  if (
    hook.setValueAddr === undefined ||
    hook.gSaveDataPtrAddr === undefined ||
    hook.getTrainerInfoAddr === undefined
  ) {
    throw new Error('Symboles Gen 4 (SetValue / SaveData) manquants.');
  }
  const base = hook.caveDecompOffset;
  const bytes = new Uint8Array(116);
  const view = new DataView(bytes.buffer);
  const lines: AsmLine[] = [];

  const emit16 = (off: number, hw: number, mnemonic: string, comment?: string) => {
    view.setUint16(off, hw, true);
    lines.push({
      offset: base + off,
      hex: `${(hw & 0xff).toString(16).padStart(2, '0')} ${(hw >>> 8).toString(16).padStart(2, '0')}`,
      mnemonic,
      comment,
    });
  };
  const emit32 = (off: number, w: number, mnemonic: string, comment?: string) => {
    view.setUint32(off, w >>> 0, true);
    const b = bytes.subarray(off, off + 4);
    lines.push({
      offset: base + off,
      hex: Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' '),
      mnemonic,
      comment,
    });
  };

  emit16(0x00, 0xb5f7, 'push {r0-r2, r4-r7, lr}', 'Sauvegarde contexte BoxPokemon_InitWith');
  emit16(0x02, 0x6853, 'ldr r3, [r2, #4]', 'otIdType (0=wild/starter, 1=preset, 2=PNJ)');
  emit16(0x04, 0x2b02, 'cmp r3, #2');
  emit16(0x06, 0xd026, 'beq .done', 'Ignore dresseurs PNJ');
  emit16(0x08, 0x2b01, 'cmp r3, #1');
  emit16(0x0a, 0xd102, 'bne .from_save', 'otIdType == 0 -> lit TID|SID depuis SaveData');
  emit16(0x0c, 0x6895, 'ldr r5, [r2, #8]', 'OTID fourni en argument');
  emit16(0x0e, 0x2d00, 'cmp r5, #0');
  emit16(0x10, 0xd108, 'bne .have_otid');
  // .from_save (0x12):
  emit16(0x12, 0x4816, 'ldr r0, [pc, #0x58]', `gSaveData = 0x${hook.gSaveDataPtrAddr.toString(16)}`);
  emit16(0x14, 0x6800, 'ldr r0, [r0, #0]');
  emit16(0x16, 0x2800, 'cmp r0, #0');
  emit16(0x18, 0xd01d, 'beq .done', 'Ignore si aucune sauvegarde chargée');
  emit16(0x1a, 0x4915, 'ldr r1, [pc, #0x54]', `GetTrainerInfo = 0x${hook.getTrainerInfoAddr.toString(16)}`);
  emit16(0x1c, 0x4788, 'blx r1', 'r0 = TrainerInfo*');
  emit16(0x1e, 0x6905, 'ldr r5, [r0, #0x10]', 'r5 = TID | (SID << 16) du joueur');
  emit16(0x20, 0x9a02, 'ldr r2, [sp, #8]', 'Recharge &pid');
  emit16(0x22, 0x46c0, 'nop');
  // .have_otid (0x24):
  emit16(0x24, 0x0c28, 'lsr r0, r5, #16');
  emit16(0x26, 0x4045, 'eor r5, r0');
  emit16(0x28, 0x042d, 'lsl r5, r5, #16');
  emit16(0x2a, 0x0c2d, 'lsr r5, r5, #16', 'r5 = (TID ^ SID) & 0xFFFF');
  emit16(0x2c, 0x6814, 'ldr r4, [r2, #0]', 'PID initial');
  emit16(0x2e, 0x4e0c, 'ldr r6, [pc, #0x30]', `extraRolls = ${extraRolls}`);
  emit16(0x30, 0x4f0c, 'ldr r7, [pc, #0x30]', `LCRNG = 0x${hook.rngAddr.toString(16)}`);
  // .loop (0x32):
  emit16(0x32, 0x0c20, 'lsr r0, r4, #16', '.loop: test shiny vanilla (< 8)');
  emit16(0x34, 0x4060, 'eor r0, r4');
  emit16(0x36, 0x4068, 'eor r0, r5');
  emit16(0x38, 0x0400, 'lsl r0, r0, #16');
  emit16(0x3a, 0x0c00, 'lsr r0, r0, #16');
  emit16(0x3c, 0x2808, 'cmp r0, #8', 'Seuil shiny 100% légal');
  emit16(0x3e, 0xd308, 'bcc .store');
  emit16(0x40, 0x2e00, 'cmp r6, #0');
  emit16(0x42, 0xd006, 'beq .store');
  emit16(0x44, 0x3e01, 'sub r6, #1');
  emit16(0x46, 0x47b8, 'blx r7', 'LCRNG() -> PID_lo');
  emit16(0x48, 0x1c04, 'mov r4, r0');
  emit16(0x4a, 0x47b8, 'blx r7', 'LCRNG() -> PID_hi');
  emit16(0x4c, 0x0400, 'lsl r0, r0, #16');
  emit16(0x4e, 0x4304, 'orr r4, r0', 'Nouveau PID 32-bit');
  emit16(0x50, 0xe7ef, 'b .loop');
  // .store (0x52):
  emit16(0x52, 0x9a02, 'ldr r2, [sp, #8]', '.store: recharge &pid');
  emit16(0x54, 0x6014, 'str r4, [r2, #0]');
  // .done (0x56):
  emit16(0x56, 0xbcf7, 'pop {r0-r2, r4-r7}', '.done: restaure registres');
  emit16(0x58, 0x4b03, 'ldr r3, [pc, #0x0c]', `SetValue = 0x${hook.setValueAddr.toString(16)}`);
  emit16(0x5a, 0x4798, 'blx r3', 'BoxPokemon_SetValue(mon, PID, &pid)');
  emit16(0x5c, 0xbd00, 'pop {pc}');
  emit16(0x5e, 0x46c0, 'nop', 'Alignement pool 32-bit');
  emit32(0x60, extraRolls, `.word 0x${(extraRolls >>> 0).toString(16)}`);
  emit32(0x64, (hook.rngAddr | 1) >>> 0, `.word 0x${((hook.rngAddr | 1) >>> 0).toString(16)}`, 'LCRNG | 1');
  emit32(0x68, (hook.setValueAddr | 1) >>> 0, `.word 0x${((hook.setValueAddr | 1) >>> 0).toString(16)}`, 'SetValue | 1');
  emit32(0x6c, hook.gSaveDataPtrAddr >>> 0, `.word 0x${(hook.gSaveDataPtrAddr >>> 0).toString(16)}`, '&gSaveData');
  emit32(0x70, (hook.getTrainerInfoAddr | 1) >>> 0, `.word 0x${((hook.getTrainerInfoAddr | 1) >>> 0).toString(16)}`, 'GetTrainerInfo | 1');

  return { bytes, lines };
}

function assembleGen5Stub(
  hook: NdsOfficialHook,
  extraRolls: number,
  unlockShinyLocks = false
): AssembledStub {
  const base = hook.caveDecompOffset;
  const bytes = new Uint8Array(88);
  const view = new DataView(bytes.buffer);
  const lines: AsmLine[] = [];

  const emit16 = (off: number, hw: number, mnemonic: string, comment?: string) => {
    view.setUint16(off, hw, true);
    lines.push({
      offset: base + off,
      hex: `${(hw & 0xff).toString(16).padStart(2, '0')} ${(hw >>> 8).toString(16).padStart(2, '0')}`,
      mnemonic,
      comment,
    });
  };
  const emit32 = (off: number, w: number, mnemonic: string, comment?: string) => {
    view.setUint32(off, w >>> 0, true);
    const b = bytes.subarray(off, off + 4);
    lines.push({
      offset: base + off,
      hex: Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' '),
      mnemonic,
      comment,
    });
  };

  emit16(0x00, 0x9807, 'ldr r0, [sp, #0x1c]', 'shinyMode (0=lock, 1=forcé, 2=normal)');
  if (unlockShinyLocks) {
    emit16(0x02, 0x2801, 'cmp r0, #1');
    emit16(0x04, 0xd021, 'beq .ret', 'Shiny-locks (0) levés ; forcé (1) préservé');
  } else {
    emit16(0x02, 0x2802, 'cmp r0, #2');
    emit16(0x04, 0xd121, 'bne .ret', 'Respecte shiny-lock (0) et forcé (1)');
  }
  emit16(0x06, 0x0c30, 'lsr r0, r6, #16');
  emit16(0x08, 0x4046, 'eor r6, r0');
  emit16(0x0a, 0x0436, 'lsl r6, r6, #16');
  emit16(0x0c, 0x0c36, 'lsr r6, r6, #16', 'r6 = (TID ^ SID) & 0xFFFF');
  emit16(0x0e, 0x25ff, 'mov r5, #0xff');
  emit16(0x10, 0x4025, 'and r5, r4', 'r5 = octet genre (bits 0..7)');
  emit16(0x12, 0x4f0f, 'ldr r7, [pc, #0x3c]', `extraRolls = ${extraRolls}`);
  // .loop (0x14):
  emit16(0x14, 0x0c20, 'lsr r0, r4, #16', '.loop: test shiny vanilla (< 8)');
  emit16(0x16, 0x4060, 'eor r0, r4');
  emit16(0x18, 0x4070, 'eor r0, r6');
  emit16(0x1a, 0x0400, 'lsl r0, r0, #16');
  emit16(0x1c, 0x0c00, 'lsr r0, r0, #16');
  emit16(0x1e, 0x2808, 'cmp r0, #8', 'Seuil shiny 100% légal');
  emit16(0x20, 0xd313, 'bcc .ret');
  emit16(0x22, 0x2f00, 'cmp r7, #0');
  emit16(0x24, 0xd011, 'beq .ret');
  emit16(0x26, 0x3f01, 'sub r7, #1');
  emit16(0x28, 0x2000, 'mov r0, #0');
  emit16(0x2a, 0x490a, 'ldr r1, [pc, #0x28]', `Random = 0x${hook.rngAddr.toString(16)}`);
  emit16(0x2c, 0x4788, 'blx r1', 'Random(0) -> 32-bit');
  emit16(0x2e, 0x21ff, 'mov r1, #0xff');
  emit16(0x30, 0x4388, 'bic r0, r1');
  emit16(0x32, 0x4328, 'orr r0, r5', 'Préserve genre légal');
  emit16(0x34, 0x1c04, 'mov r4, r0');
  emit16(0x36, 0x2001, 'mov r0, #1');
  emit16(0x38, 0x0400, 'lsl r0, r0, #16', 'Masque talent (bit 16)');
  emit16(0x3a, 0x9906, 'ldr r1, [sp, #0x18]');
  emit16(0x3c, 0x0409, 'lsl r1, r1, #16');
  emit16(0x3e, 0x1c22, 'mov r2, r4');
  emit16(0x40, 0x4002, 'and r2, r0');
  emit16(0x42, 0x428a, 'cmp r2, r1');
  emit16(0x44, 0xd0e6, 'beq .loop');
  emit16(0x46, 0x4044, 'eor r4, r0', 'Préserve slot talent');
  emit16(0x48, 0xe7e4, 'b .loop');
  // .ret (0x4a):
  emit16(0x4a, 0x1c20, 'mov r0, r4', '.ret: retourne PID');
  emit16(0x4c, 0xbdf8, 'pop {r3-r7, pc}');
  emit16(0x4e, 0x46c0, 'nop', 'Alignement pool 32-bit');
  emit32(0x50, extraRolls, `.word 0x${(extraRolls >>> 0).toString(16)}`);
  emit32(0x54, (hook.rngAddr | 1) >>> 0, `.word 0x${((hook.rngAddr | 1) >>> 0).toString(16)}`, 'Random | 1');

  return { bytes, lines };
}

export function analyzeNdsArm9(header: NdsHeader, arm9Raw: Uint8Array): NdsAnalysis {
  const warnings: string[] = [];
  const arm9Compressed = isArm9BlzCompressed(arm9Raw, header.arm9RamAddr);

  const firstPass = arm9Compressed ? blzDecompress(arm9Raw) : null;
  const arm9Dec = firstPass ? firstPass.data : arm9Raw;

  const isShinyOffset = findIsShinyOffset(arm9Dec);
  const existing = detectAlreadyPatchedNds(arm9Dec);
  const alreadyPatched = existing !== null;
  const existingExtraRolls = existing?.extraRolls ?? null;
  if (existing !== null) {
    warnings.push(
      `ROM NDS déjà patchée par ShinyForge (G${existing.gen}, taux actuel : ${describeExistingNdsRolls(existing.extraRolls)}). Utilise ta ROM originale pour changer de taux.`
    );
  }

  // Run declarative NDS ROM-hack plugins (Boundless Black 2, Drayano threshold restore, etc.)
  const pluginHit = detectNdsPlugin({ header, arm9Raw, arm9Dec, arm9Compressed });
  if (pluginHit && pluginHit.plugin.id === 'nds-boundless-bw2') {
    const det = pluginHit.detection as PluginDetection<BoundlessBw2Data>;
    if (det.warnings) warnings.push(...det.warnings);
    return {
      header,
      arm9Compressed,
      arm9DecompSize: arm9Dec.length,
      mode: 'inplace-counters',
      isShinyOffset,
      restoreIsShinyOffset: null,
      officialHook: null,
      rerollSites: det.data.sites,
      alreadyPatched,
      existingExtraRolls,
      pluginMatch: {
        pluginId: det.pluginId,
        pluginName: det.pluginName,
        summary: det.summary,
      },
      boundlessDetection: det,
      readyToPatch: !alreadyPatched && det.data.sites.length > 0 && warnings.length === 0,
      warnings,
    };
  }

  let restoreIsShinyOffset: number | null = null;
  let pluginMatch: { pluginId: string; pluginName: string; summary: string } | null = null;
  if (pluginHit && pluginHit.plugin.id === 'nds-drayano') {
    const det = pluginHit.detection as PluginDetection<DrayanoModData>;
    if (
      Number.isInteger(det.data.isShinyOffset) &&
      det.data.isShinyOffset >= 0 &&
      det.data.isShinyOffset < arm9Dec.length
    ) {
      restoreIsShinyOffset = det.data.isShinyOffset;
      pluginMatch = {
        pluginId: det.pluginId,
        pluginName: det.pluginName,
        summary: det.summary,
      };
      if (det.warnings) warnings.push(...det.warnings);
    } else {
      warnings.push('Sortie plugin NDS Drayano rejetée : offset isShiny hors limites.');
    }
  }

  // Official Gen 4 (DPPl/HGSS) or Gen 5 (BW1/BW2) detection by ASM signature
  const officialHook =
    findGen4OfficialHook(arm9Dec, header.arm9RamAddr) ??
    findGen5OfficialHook(arm9Dec, header.arm9RamAddr);

  if (officialHook) {
    return {
      header,
      arm9Compressed,
      arm9DecompSize: arm9Dec.length,
      mode: officialHook.gen === 4 ? 'gen4-official' : 'gen5-official',
      isShinyOffset: isShinyOffset ?? restoreIsShinyOffset,
      restoreIsShinyOffset,
      officialHook,
      rerollSites: [],
      alreadyPatched,
      existingExtraRolls,
      pluginMatch,
      readyToPatch: !alreadyPatched,
      warnings,
    };
  }

  if (!alreadyPatched) {
    warnings.push(
      `Routine PID non reconnue sur ${header.gameName ?? header.gameCode} (ARM9 ${arm9Compressed ? 'BLZ' : 'non compressé'}).`
    );
  }
  return {
    header,
    arm9Compressed,
    arm9DecompSize: arm9Dec.length,
    mode: 'unsupported',
    isShinyOffset,
    restoreIsShinyOffset,
    officialHook: null,
    rerollSites: [],
    alreadyPatched,
    existingExtraRolls,
    pluginMatch,
    readyToPatch: false,
    warnings,
  };
}

export interface NdsPatchOptions {
  unlockShinyLocks?: boolean;
}

export function patchNdsArm9(
  headerBytes: Uint8Array,
  arm9Raw: Uint8Array,
  analysis: NdsAnalysis,
  targetDenominator: number,
  options: NdsPatchOptions = {}
): NdsPatchResult {
  if (headerBytes.length < 0x160) {
    throw new Error('En-tête NDS trop court pour le patch (< 0x160 octets).');
  }
  if (analysis.mode === 'inplace-counters' && analysis.boundlessDetection && ndsBoundlessBw2Plugin.patch) {
    const arm9Dec = analysis.arm9Compressed ? blzDecompress(arm9Raw).data : arm9Raw.slice();
    const pluginResult = ndsBoundlessBw2Plugin.patch(
      { header: analysis.header, headerBytes: headerBytes.slice(), arm9Raw: arm9Raw.slice(), arm9Dec, arm9Compressed: analysis.arm9Compressed },
      analysis.boundlessDetection,
      targetDenominator
    );
    normalizeHunks(pluginResult.hunks, analysis.header.sizeBytes);
    return pluginResult;
  }
  if (!analysis.readyToPatch || !analysis.officialHook) {
    throw new Error('ROM NDS non prête pour le patch.');
  }

  const hook = analysis.officialHook;
  const plan = computeRerollPlan(targetDenominator, 8192);
  const stub =
    hook.gen === 4
      ? assembleGen4Stub(hook, plan.extraRolls)
      : assembleGen5Stub(hook, plan.extraRolls, Boolean(options.unlockShinyLocks));

  const arm9Dec = analysis.arm9Compressed ? blzDecompress(arm9Raw).data : new Uint8Array(arm9Raw);
  const patchedDec = new Uint8Array(arm9Dec);

  const blBytes = encodeThumbBl(hook.hookDecompOffset, hook.caveDecompOffset);
  const hookBefore = arm9Dec.slice(hook.hookDecompOffset, hook.hookDecompOffset + 4);
  const caveBefore = arm9Dec.slice(hook.caveDecompOffset, hook.caveDecompOffset + stub.bytes.length);

  patchedDec.set(blBytes, hook.hookDecompOffset);
  patchedDec.set(stub.bytes, hook.caveDecompOffset);

  const restoreOff = analysis.restoreIsShinyOffset;
  const restoreBefore = restoreOff !== null ? arm9Dec.slice(restoreOff, restoreOff + 1) : null;
  if (restoreOff !== null) {
    patchedDec[restoreOff] = 0x08; // Restore legal vanilla `cmp r0, #8`
  }

  if (!analysis.arm9Compressed) {
    // Uncompressed ARM9 (e.g. Platine / Renegade Platinum): patch directly in-place inside arm9.bin
    const hunks: PatchHunk[] = [
      {
        offset: analysis.header.arm9Offset + hook.caveDecompOffset,
        label: `Routine Thumb G${hook.gen} (relance PID légale, ${stub.bytes.length} o)`,
        before: caveBefore,
        after: stub.bytes,
      },
      {
        offset: analysis.header.arm9Offset + hook.hookDecompOffset,
        label: hook.gen === 4 ? 'Hook BL BoxPokemon_InitWith' : 'Hook BL CalcPID',
        before: hookBefore,
        after: blBytes,
      },
    ];
    const localHunks: PatchHunk[] = [
      { offset: hook.caveDecompOffset, label: 'cave', before: caveBefore, after: stub.bytes },
      { offset: hook.hookDecompOffset, label: 'hook', before: hookBefore, after: blBytes },
    ];
    if (restoreOff !== null && restoreBefore !== null) {
      localHunks.push({ offset: restoreOff, label: 'restore', before: restoreBefore, after: new Uint8Array([0x08]) });
      hunks.push({
        offset: analysis.header.arm9Offset + restoreOff,
        label: 'Restauration seuil isShiny légal (cmp r0, #8)',
        before: restoreBefore,
        after: new Uint8Array([0x08]),
      });
    }
    assertDifferentialPatch(arm9Dec, patchedDec, localHunks);
    normalizeHunks(hunks, analysis.header.sizeBytes);
    return { hunks, stub, plan };
  }

  // Compressed ARM9 (HGSS, BW1, BW2): recompress with BLZ, update comp_static_end + header arm9Size + CRC-16
  const recomp = blzCompress(patchedDec, 0x4000);
  if (recomp.length > arm9Raw.length) {
    throw new Error(
      `ARM9 recompressé BLZ trop grand (${recomp.length} > ${arm9Raw.length} octets).`
    );
  }

  const mp = findCompStaticEndOffset(recomp);
  if (!mp) {
    throw new Error('NitroSDK moduleParams introuvable dans ARM9 recompressé.');
  }
  const newCompEnd = (analysis.header.arm9RamAddr + recomp.length) >>> 0;
  new DataView(recomp.buffer, recomp.byteOffset, recomp.byteLength).setUint32(
    mp.fieldOffset,
    newCompEnd,
    true
  );

  // Round-trip verification: true in-place MIi_UncompressBackward simulation
  const roundTrip = blzDecompressInPlace(recomp);
  if (roundTrip.length !== patchedDec.length) {
    throw new Error(`Échec vérification BLZ round-trip (taille ${roundTrip.length} != ${patchedDec.length}).`);
  }
  for (let i = 0; i < patchedDec.length; i++) {
    if (i >= mp.fieldOffset && i < mp.fieldOffset + 4) continue;
    if (roundTrip[i] !== patchedDec[i]) {
      throw new Error(`Échec vérification BLZ round-trip à l'offset 0x${i.toString(16)}.`);
    }
  }

  // Update NDS header: arm9Size (0x2C) + Modbus CRC-16 (0x15E)
  const patchedHeader = new Uint8Array(headerBytes.subarray(0, 0x200));
  const hView = new DataView(patchedHeader.buffer);
  hView.setUint32(0x2c, recomp.length, true);
  hView.setUint16(0x15e, computeNdsCrc16(patchedHeader, 0, 0x15e), true);

  // Pad recompressed ARM9 to original slot length with zeros so ROM layout stays 100% intact
  const arm9Slot = new Uint8Array(arm9Raw.length);
  arm9Slot.set(recomp, 0);

  const hunks: PatchHunk[] = [
    {
      offset: 0x2c,
      label: 'En-tête NDS : taille ARM9 BLZ (0x2C)',
      before: headerBytes.slice(0x2c, 0x30),
      after: patchedHeader.slice(0x2c, 0x30),
    },
    {
      offset: 0x15e,
      label: 'En-tête NDS : CRC-16 Modbus (0x15E)',
      before: headerBytes.slice(0x15e, 0x160),
      after: patchedHeader.slice(0x15e, 0x160),
    },
    {
      offset: analysis.header.arm9Offset,
      label: `ARM9 recompressé BLZ (G${hook.gen}, ${recomp.length} o, round-trip vérifié)`,
      before: arm9Raw.slice(),
      after: arm9Slot,
    },
  ];

  return { hunks, stub, plan };
}

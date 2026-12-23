// Nintendo 3DS (Gen 6 & Gen 7) NCSD/NCCH/ExeFS parser and legal PID-reroll patcher.
// Reads either a decrypted .3ds (via targeted File.slice() on ExeFS, never loading 2-4 GB in RAM)
// or a standalone code.bin, and exports a lightweight code.ips for Azahar / Citra / Luma3DS.

import type { AsmLine, AssembledStub } from '../asm/thumb.ts';
import { fmtWordLE, readAscii, u32le } from '../bytes.ts';
import { readOptionalSha256Hex, verifyBufferSha256, type InternalHashCheckResult } from '../diagnostic.ts';
import { encodeIpsPatch, type PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';
import { blzDecompress } from '../nds/blz.ts';

const CTR_TITLES: Record<string, { name: string; gen: 6 | 7 }> = {
  '0004000000055d00': { name: 'Pokémon X', gen: 6 },
  '0004000000055e00': { name: 'Pokémon Y', gen: 6 },
  '000400000011c400': { name: 'Pokémon Rubis Oméga', gen: 6 },
  '000400000011c500': { name: 'Pokémon Saphir Alpha', gen: 6 },
  '0004000000164800': { name: 'Pokémon Soleil', gen: 7 },
  '0004000000175e00': { name: 'Pokémon Lune', gen: 7 },
  '00040000001b5000': { name: 'Pokémon Ultra-Soleil', gen: 7 },
  '00040000001b5100': { name: 'Pokémon Ultra-Lune', gen: 7 },
};

export interface CtrContainerInfo {
  sourceKind: '3ds' | 'code.bin';
  titleId: string | null;
  productCode: string | null;
  gameName: string | null;
  gen: 6 | 7 | null;
  encrypted: boolean;
  codeCompressed: boolean;
  codeOffsetInFile: number;
  codeSizeInFile: number;
  codeSha256?: string | null; // Optional ExeFS header SHA-256 of raw `.code` (before BLZ decompression)
  fileSize: number;
}

export interface CtrRerollSite {
  kind: 'core-setup' | 'egg';
  label: string;
  patchOffset: number; // Offset inside decompressed code.bin
  regCount: number;    // rA (core-setup) or rC (egg)
  regLoop: number;     // rC (loop counter)
  isRareCallerOffset: number;
}

export interface CtrAnalysis {
  info: CtrContainerInfo;
  codeDecompSize: number;
  isRareColorOffset: number | null;
  noRareBranchOffset: number | null; // Optional `beq <NO_RARE>` inside CoreData::Setup
  sites: CtrRerollSite[];
  readyToPatch: boolean;
  warnings: string[];
}

export interface CtrPatchOptions {
  unlockShinyLocks?: boolean;
  encounters?: boolean;
  egg?: boolean;
}

export interface CtrPatchResult {
  ipsPatch: Uint8Array;
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
  encodedRolls: number;
}

export const MAX_3DS_CODE_BYTES = 32 * 1024 * 1024;

function parseExefsCodeEntry(
  exefsHdr: Uint8Array,
  exefsAbsOff: number,
  totalFileSize: number
): { codeOffsetInFile: number; codeSizeInFile: number; codeSha256: string | null } {
  if (exefsHdr.length < 0x200) {
    throw new Error('En-tête ExeFS tronqué.');
  }
  const view = new DataView(exefsHdr.buffer, exefsHdr.byteOffset, exefsHdr.byteLength);
  for (let i = 0; i < 10; i++) {
    const ent = i * 16;
    const name = readAscii(exefsHdr, ent, 8);
    if (name === '.code') {
      const relOff = view.getUint32(ent + 8, true);
      const size = view.getUint32(ent + 12, true);
      const codeOffsetInFile = exefsAbsOff + 0x200 + relOff;
      if (size === 0 || size > MAX_3DS_CODE_BYTES || codeOffsetInFile + size > totalFileSize) {
        throw new Error(`Section ExeFS .code invalide ou hors limites (${size} o à 0x${codeOffsetInFile.toString(16)}).`);
      }
      // ExeFS stores the 10 SHA-256 hashes in reverse order at 0x0C0..0x1FF: entry i -> 0x1E0 - i * 0x20
      const codeSha256 = readOptionalSha256Hex(exefsHdr, 0x1e0 - i * 0x20);
      return { codeOffsetInFile, codeSizeInFile: size, codeSha256 };
    }
  }
  throw new Error('Section ExeFS .code introuvable dans ce fichier .3ds.');
}

export async function verify3dsExefsCodeHash(
  info: CtrContainerInfo,
  codeRaw: Uint8Array
): Promise<InternalHashCheckResult> {
  return verifyBufferSha256(codeRaw, info.codeSha256);
}

// Parse NCSD (0x200) -> Partition 0 NCCH + ExHeader + ExeFS header via a shared slice helper
export function parse3dsHeader(headBytes: Uint8Array, totalFileSize: number): CtrContainerInfo {
  const slice = (start: number, end: number) => {
    if (end > headBytes.length) {
      throw new Error(`Section .3ds (0x${start.toString(16)}) hors de la tranche d'en-tête.`);
    }
    return headBytes.subarray(start, end);
  };
  return parse3dsContainerSync(slice, totalFileSize);
}

function parse3dsContainerSync(
  getSlice: (start: number, end: number) => Uint8Array,
  totalFileSize: number
): CtrContainerInfo {
  if (totalFileSize < 0x200) throw new Error('Fichier .3ds trop court.');
  const ncsd = getSlice(0, 0x200);
  if (readAscii(ncsd, 0x100, 4) !== 'NCSD') {
    throw new Error('Signature NCSD introuvable (fichier .3ds invalide).');
  }
  const part0Off = new DataView(ncsd.buffer, ncsd.byteOffset, ncsd.byteLength).getUint32(0x120, true) * 0x200;
  if (part0Off + 0x400 > totalFileSize) {
    throw new Error(`Partition 0 NCCH hors limites (0x${part0Off.toString(16)}).`);
  }
  const ncchAndExHdr = getSlice(part0Off, part0Off + 0x400);
  const { info, exefsAbsOff } = parseNcchAndExHeader(ncchAndExHdr, part0Off, totalFileSize);
  if (info.encrypted) return info;
  if (exefsAbsOff + 0x200 > totalFileSize) {
    throw new Error(`En-tête ExeFS hors limites (0x${exefsAbsOff.toString(16)}).`);
  }
  const exefsHdr = getSlice(exefsAbsOff, exefsAbsOff + 0x200);
  const { codeOffsetInFile, codeSizeInFile, codeSha256 } = parseExefsCodeEntry(exefsHdr, exefsAbsOff, totalFileSize);
  return { ...info, codeOffsetInFile, codeSizeInFile, codeSha256 };
}

function parseNcchAndExHeader(
  ncchAndExHdr: Uint8Array,
  part0Off: number,
  totalFileSize: number
): { info: CtrContainerInfo; exefsAbsOff: number } {
  if (ncchAndExHdr.length < 0x400) {
    throw new Error('En-tête NCCH/ExHeader tronqué (< 0x400 octets).');
  }
  if (readAscii(ncchAndExHdr, 0x100, 4) !== 'NCCH') {
    throw new Error('Signature NCCH Partition 0 introuvable.');
  }
  const nv = new DataView(ncchAndExHdr.buffer, ncchAndExHdr.byteOffset, ncchAndExHdr.byteLength);
  const tidLo = nv.getUint32(0x108, true);
  const tidHi = nv.getUint32(0x10c, true);
  const titleId = tidHi.toString(16).padStart(8, '0') + tidLo.toString(16).padStart(8, '0');
  const productCode = readAscii(ncchAndExHdr, 0x150, 16);
  const noCrypto = (ncchAndExHdr[0x18f] & 0x04) !== 0;
  const exefsMediaOff = nv.getUint32(0x1a0, true);
  if (exefsMediaOff === 0) {
    throw new Error('En-tête NCCH invalide (offset ExeFS nul).');
  }
  const exefsAbsOff = part0Off + exefsMediaOff * 0x200;
  const meta = CTR_TITLES[titleId] ?? null;

  return {
    exefsAbsOff,
    info: {
      sourceKind: '3ds',
      titleId,
      productCode,
      gameName: meta?.name ?? null,
      gen: meta?.gen ?? null,
      encrypted: !noCrypto,
      codeCompressed: noCrypto && (ncchAndExHdr[0x20d] & 0x01) !== 0,
      codeOffsetInFile: 0,
      codeSizeInFile: 0,
      fileSize: totalFileSize,
    },
  };
}

// Targeted multi-slice .3ds parser: works for any Partition 0 / ExeFS offset without loading > 1.5 KB
export async function parse3dsHeaderFromSlices(
  readSlice: (start: number, end: number) => Promise<Uint8Array>,
  totalFileSize: number
): Promise<CtrContainerInfo> {
  if (totalFileSize < 0x200) throw new Error('Fichier .3ds trop court.');
  const ncsd = await readSlice(0, 0x200);
  if (readAscii(ncsd, 0x100, 4) !== 'NCSD') {
    throw new Error('Signature NCSD introuvable (fichier .3ds invalide).');
  }
  const part0Off = new DataView(ncsd.buffer, ncsd.byteOffset, ncsd.byteLength).getUint32(0x120, true) * 0x200;
  if (part0Off + 0x400 > totalFileSize) {
    throw new Error(`Partition 0 NCCH hors limites (0x${part0Off.toString(16)}).`);
  }
  const ncchAndExHdr = await readSlice(part0Off, part0Off + 0x400);
  const { info, exefsAbsOff } = parseNcchAndExHeader(ncchAndExHdr, part0Off, totalFileSize);
  if (info.encrypted) return info;
  if (exefsAbsOff + 0x200 > totalFileSize) {
    throw new Error(`En-tête ExeFS hors limites (0x${exefsAbsOff.toString(16)}).`);
  }
  const exefsHdr = await readSlice(exefsAbsOff, exefsAbsOff + 0x200);
  const { codeOffsetInFile, codeSizeInFile, codeSha256 } = parseExefsCodeEntry(exefsHdr, exefsAbsOff, totalFileSize);
  return { ...info, codeOffsetInFile, codeSizeInFile, codeSha256 };
}

// Encode an integer as nearest ARM rotated 12-bit immediate (imm8 ROR 2*rot)
export function encodeArmImm12(target: number): { imm12: number; value: number } {
  const clamped = Math.max(1, Math.min(4096, Math.round(target)));
  let bestImm12 = 1;
  let bestVal = 1;
  let bestErr = Infinity;
  for (let rot = 0; rot < 16; rot++) {
    const shift = (32 - rot * 2) & 31;
    for (let imm8 = 0; imm8 < 256; imm8++) {
      const val = ((imm8 << shift) | (imm8 >>> (32 - shift))) >>> 0;
      const err = Math.abs(val - clamped);
      if (err < bestErr) {
        bestErr = err;
        bestVal = val;
        bestImm12 = (rot << 8) | imm8;
        if (err === 0) return { imm12: bestImm12, value: bestVal };
      }
    }
  }
  return { imm12: bestImm12, value: bestVal };
}

function findIsRareColorOffset(codeDec: Uint8Array): number | null {
  const view = new DataView(codeDec.buffer, codeDec.byteOffset, codeDec.byteLength);
  const limit = codeDec.length - 36;
  // Exact ARM11 Gen 6/7 CalcTool::IsRareColor:
  // uxth r3, r0; eor r0, r3, r0, lsr #16; uxth r2, r1; eor r0, r0, r1, lsr #16; eor r0, r0, r2; cmp r0, #16
  for (let off = 0; off <= limit; off += 4) {
    if (
      view.getUint32(off, true) === 0xe6ff3070 &&
      view.getUint32(off + 4, true) === 0xe0230820 &&
      view.getUint32(off + 8, true) === 0xe6ff2071 &&
      view.getUint32(off + 12, true) === 0xe0200821 &&
      view.getUint32(off + 16, true) === 0xe0200002 &&
      view.getUint32(off + 20, true) === 0xe3500010
    ) {
      return off;
    }
  }
  // Fallback (ORAS / G7 SM / USUM): generic ARM11 `cmp rX, #16` preceded by >= 2 EORs and followed by `bx lr`
  for (let off = 16; off <= limit; off += 4) {
    const w = view.getUint32(off, true);
    if (((w & 0xfff0ffff) >>> 0) !== 0xe3500010) continue;
    const scanStart = Math.max(0, off - 32);
    let eors = 0;
    for (let j = scanStart; j < off; j += 4) {
      if (((view.getUint32(j, true) & 0x0fe00000) >>> 0) === 0x00200000) eors++;
    }
    if (eors < 2) continue;
    let hasBxLr = false;
    for (let k = 4; k <= 20 && off + k <= codeDec.length - 4; k += 4) {
      if (view.getUint32(off + k, true) === 0xe12fff1e) {
        hasBxLr = true;
        break;
      }
    }
    if (!hasBxLr) continue;

    // Resolve actual function entry dynamically instead of assuming fixed -20 bytes
    for (let cand = off - 4; cand >= scanStart; cand -= 4) {
      if (findArmBlCallers(codeDec, cand).length > 0) return cand;
      if (cand >= 4) {
        const prev = view.getUint32(cand - 4, true);
        if (prev === 0xe12fff1e || ((prev & 0x0fff8000) >>> 0) === 0x08bd8000) return cand;
      }
    }
    if (off >= 20) return off - 20;
  }
  return null;
}

function findArmBlCallers(codeDec: Uint8Array, targetOff: number): number[] {
  const view = new DataView(codeDec.buffer, codeDec.byteOffset, codeDec.byteLength);
  const callers: number[] = [];
  for (let off = 0; off <= codeDec.length - 4; off += 4) {
    const w = view.getUint32(off, true);
    if (((w >>> 24) & 0x0f) !== 0x0b) continue;
    let imm24 = w & 0xffffff;
    if (imm24 & 0x800000) imm24 -= 0x1000000;
    if (off + 8 + imm24 * 4 === targetOff) callers.push(off);
  }
  return callers;
}

export function decompress3dsCodeIfNeeded(raw: Uint8Array, isCompressed: boolean): Uint8Array {
  if (!isCompressed) return raw;
  return blzDecompress(raw, undefined, MAX_3DS_CODE_BYTES).data;
}

// Auto-detect whether a standalone code.bin dropped by the user is still BLZ-compressed.
export function autoDecompress3dsCode(raw: Uint8Array): { data: Uint8Array; wasCompressed: boolean } {
  if (raw.length >= 36 && findIsRareColorOffset(raw) !== null) {
    return { data: raw, wasCompressed: false };
  }
  if (raw.length >= 12) {
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const incLen = view.getUint32(raw.length - 4, true);
    const word = view.getUint32(raw.length - 8, true);
    const hdrLen = word >>> 24;
    const cmpLen = word & 0x00ffffff;
    if (incLen > 0 && hdrLen >= 8 && hdrLen <= cmpLen && cmpLen <= raw.length && raw.length + incLen <= MAX_3DS_CODE_BYTES) {
      try {
        return { data: blzDecompress(raw, undefined, MAX_3DS_CODE_BYTES).data, wasCompressed: true };
      } catch {
        // Not a valid BLZ stream — fall through and analyze raw bytes
      }
    }
  }
  return { data: raw, wasCompressed: false };
}

export function analyze3dsCode(info: CtrContainerInfo, codeDec: Uint8Array): CtrAnalysis {
  const warnings: string[] = [];
  if (info.encrypted) {
    warnings.push(
      'ROM .3ds chiffrée détectée : décrypte-la (GodMode9 / Batch CIA 3DS Decryptor) ou dépose directement code.bin décompressé.'
    );
    return {
      info,
      codeDecompSize: 0,
      isRareColorOffset: null,
      noRareBranchOffset: null,
      sites: [],
      readyToPatch: false,
      warnings,
    };
  }

  const isRareColorOffset = findIsRareColorOffset(codeDec);
  if (isRareColorOffset === null) {
    warnings.push('Routine IsRareColor (< 16) introuvable dans code.bin.');
    return {
      info,
      codeDecompSize: codeDec.length,
      isRareColorOffset: null,
      noRareBranchOffset: null,
      sites: [],
      readyToPatch: false,
      warnings,
    };
  }

  const view = new DataView(codeDec.buffer, codeDec.byteOffset, codeDec.byteLength);
  const callers = findArmBlCallers(codeDec, isRareColorOffset);
  const sites: CtrRerollSite[] = [];

  for (const callerOff of callers) {
    const end = Math.min(codeDec.length - 16, callerOff + 0x80);
    for (let p = callerOff + 8; p <= end; p += 4) {
      const w0 = view.getUint32(p, true);
      const w1 = view.getUint32(p + 4, true);
      const w2 = view.getUint32(p + 8, true);
      const w3 = view.getUint32(p + 12, true);

      // Pattern A (CoreData::Setup G6/G7):
      // ldrb rA, [rB, #imm]; add rC, rC, #1; (cmp rA, rC; bgt <back> | cmp rC, rA; blt/bcc <back>)
      const brCond = (w3 & 0xff800000) >>> 0;
      const isGtBack = brCond === 0xca800000;
      const isLtBack = brCond === 0xba800000 || brCond === 0x3a800000;
      if (
        ((w0 & 0xfff00000) >>> 0) === 0xe5d00000 &&
        ((w1 & 0xfff00fff) >>> 0) === 0xe2800001 &&
        ((w2 & 0xfff0fff0) >>> 0) === 0xe1500000 &&
        (isGtBack || isLtBack)
      ) {
        const regCount = (w0 >>> 12) & 0xf;
        const regLoop = (w1 >>> 12) & 0xf;
        const cmpRn = (w2 >>> 16) & 0xf;
        const cmpRm = w2 & 0xf;
        const regsMatch = isGtBack
          ? cmpRn === regCount && cmpRm === regLoop
          : cmpRn === regLoop && cmpRm === regCount;
        if (((w1 >>> 16) & 0xf) === regLoop && regsMatch) {
          sites.push({
            kind: 'core-setup',
            label: 'CoreData::Setup (sauvages, starters, dons, fixes)',
            patchOffset: p,
            regCount,
            regLoop,
            isRareCallerOffset: callerOff,
          });
          break;
        }
      }

      // Pattern B (CreateEgg): add rC, rC, #1; cmp rC, rD; bcc <back>
      if (
        ((w0 & 0xfff00fff) >>> 0) === 0xe2800001 &&
        ((w1 & 0xfff0fff0) >>> 0) === 0xe1500000 &&
        ((w2 & 0xff800000) >>> 0) === 0x3a800000
      ) {
        const regLoop = (w0 >>> 12) & 0xf;
        const regCount = w1 & 0xf;
        if (((w0 >>> 16) & 0xf) === regLoop && ((w1 >>> 16) & 0xf) === regLoop) {
          sites.push({
            kind: 'egg',
            label: 'CreateEgg (œufs Pension / Masuda)',
            patchOffset: p,
            regCount,
            regLoop,
            isRareCallerOffset: callerOff,
          });
          break;
        }
      }
    }
  }

  // Locate optional `cmp rX, #2; beq <forward>` (RareType::NO_RARE) before CoreData::Setup's IsRareColor call
  let noRareBranchOffset: number | null = null;
  const coreSite = sites.find((s) => s.kind === 'core-setup');
  if (coreSite) {
    const start = Math.max(0, coreSite.isRareCallerOffset - 0xc0);
    for (let p = coreSite.isRareCallerOffset - 8; p >= start; p -= 4) {
      const wCmp = view.getUint32(p, true);
      const wBeq = view.getUint32(p + 4, true);
      if (((wCmp & 0xfff0ffff) >>> 0) === 0xe3500002 && ((wBeq & 0xff800000) >>> 0) === 0x0a000000) {
        noRareBranchOffset = p + 4;
        break;
      }
    }
  }

  if (sites.length === 0) {
    warnings.push('Boucle de relances PID (rareTryCount) introuvable autour de IsRareColor.');
  }

  return {
    info,
    codeDecompSize: codeDec.length,
    isRareColorOffset,
    noRareBranchOffset,
    sites,
    readyToPatch: sites.length > 0 && warnings.length === 0,
    warnings,
  };
}

export function patch3dsCode(
  codeDec: Uint8Array,
  analysis: CtrAnalysis,
  targetDenominator: number,
  options: CtrPatchOptions = {}
): CtrPatchResult {
  if (!analysis.readyToPatch || analysis.sites.length === 0) {
    throw new Error('Exécutable 3DS code.bin non prêt pour le patch.');
  }

  const plan = computeRerollPlan(targetDenominator, 4096);
  const isGuaranteed = targetDenominator === 1;
  const enc = isGuaranteed ? { imm12: 1, value: 0xffffffff } : encodeArmImm12(plan.totalRolls);

  const hunks: PatchHunk[] = [];
  const lines: AsmLine[] = [];
  const NOP = 0xe320f000;

  const allowEncounters = options.encounters ?? true;
  const allowEgg = options.egg ?? true;
  const selectedSites = analysis.sites.filter((site) =>
    site.kind === 'core-setup' ? allowEncounters : allowEgg
  );
  if (selectedSites.length === 0) {
    throw new Error('Active au moins une source 3DS (rencontres/fixes ou œufs).');
  }

  for (const site of selectedSites) {
    if (site.kind === 'core-setup') {
      if (isGuaranteed) {
        // mov rA, #1; nop (loop counter stays 0, 1 > 0 until IsRareColor returns 1)
        const w0 = (0xe3a00001 | (site.regCount << 12)) >>> 0;
        const after = new Uint8Array(8);
        after.set(u32le(w0), 0);
        after.set(u32le(NOP), 4);
        hunks.push({
          offset: site.patchOffset,
          label: `${site.label} (1/1 garanti légal)`,
          before: codeDec.slice(site.patchOffset, site.patchOffset + 8),
          after,
        });
        lines.push(
          { offset: site.patchOffset, hex: fmtWordLE(w0), mnemonic: `mov r${site.regCount}, #1`, comment: 'Relance PID jusqu’à IsRareColor (< 16)' },
          { offset: site.patchOffset + 4, hex: fmtWordLE(NOP), mnemonic: 'nop', comment: `Neutralise add r${site.regLoop}, #1` }
        );
      } else {
        // mov rA, #R (replaces ldrb rA, [rB, #imm])
        const w0 = (0xe3a00000 | (site.regCount << 12) | enc.imm12) >>> 0;
        const after = u32le(w0);
        hunks.push({
          offset: site.patchOffset,
          label: `${site.label} (${enc.value} tirages PID)`,
          before: codeDec.slice(site.patchOffset, site.patchOffset + 4),
          after,
        });
        lines.push({
          offset: site.patchOffset,
          hex: fmtWordLE(w0),
          mnemonic: `mov r${site.regCount}, #${enc.value}`,
          comment: `${enc.value} tirages légaux (IsRareColor < 16 intact)`,
        });
      }
    } else {
      // Egg loop: `add rC, rC, #1; cmp rC, rD; bcc <back>`
      if (isGuaranteed) {
        const after = u32le(NOP);
        hunks.push({
          offset: site.patchOffset,
          label: `${site.label} (1/1 garanti légal)`,
          before: codeDec.slice(site.patchOffset, site.patchOffset + 4),
          after,
        });
        lines.push({
          offset: site.patchOffset,
          hex: fmtWordLE(NOP),
          mnemonic: 'nop',
          comment: `Neutralise add r${site.regLoop}, #1 (œufs 1/1 légal)`,
        });
      } else {
        const w1 = (0xe3500000 | (site.regLoop << 16) | enc.imm12) >>> 0;
        const after = u32le(w1);
        hunks.push({
          offset: site.patchOffset + 4,
          label: `${site.label} (${enc.value} tirages PID)`,
          before: codeDec.slice(site.patchOffset + 4, site.patchOffset + 8),
          after,
        });
        lines.push({
          offset: site.patchOffset + 4,
          hex: fmtWordLE(w1),
          mnemonic: `cmp r${site.regLoop}, #${enc.value}`,
          comment: `${enc.value} tirages œufs (IsRareColor < 16 intact)`,
        });
      }
    }
  }

  if (options.unlockShinyLocks && analysis.noRareBranchOffset !== null) {
    const off = analysis.noRareBranchOffset;
    hunks.push({
      offset: off,
      label: 'CoreData::Setup : levée shiny-lock (NO_RARE → nop)',
      before: codeDec.slice(off, off + 4),
      after: u32le(NOP),
    });
    lines.push({
      offset: off,
      hex: fmtWordLE(NOP),
      mnemonic: 'nop',
      comment: 'Ignore RareType::NO_RARE (shiny-locks levés · hors légalité PKHeX)',
    });
  }

  return {
    ipsPatch: encodeIpsPatch(hunks, codeDec),
    hunks,
    stub: { bytes: new Uint8Array(0), lines },
    plan,
    encodedRolls: enc.value,
  };
}

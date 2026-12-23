// Nintendo Switch 1 (Gen 8 & Gen 9) AArch64 legal PID-reroll patcher.
// Scans decompressed NSO0 `.text` for IsRareColor (< 16) and its reroll loops,
// exporting `<BUILD_ID>.ips` (IPS32) and `<BUILD_ID>.pchtxt` for Atmosphere / Ryujinx / Eden.

import type { AsmLine, AssembledStub } from '../asm/thumb.ts';
import { fmtWordLE, u32le } from '../bytes.ts';
import { IPS32_EEOF_MARKER } from '../constants.ts';
import type { InternalHashCheckResult } from '../diagnostic.ts';
import { normalizeHunks } from '../hunks.ts';
import type { PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';
import { extractNsoTextSegment, NSO_HEADER_SIZE, parseNsoHeader, type NsoHeader } from './nso.ts';

const AARCH64_NOP = 0xd503201f;

export interface NxRerollSite {
  blOffset: number;       // Offset inside `.text` of `bl IsRareColor`
  addOffset: number;      // Offset inside `.text` of `add wC, wC, #1`
  cmpOffset: number;      // Offset inside `.text` of `cmp wC, wMax` / `cmp wMax, wC` / `cmp wC, #imm`
  branchOffset: number;   // Offset inside `.text` of loop-exit or loop-back conditional branch
  counterReg: number;     // w0..w30 loop counter register
  reversedCmp: boolean;   // true when original was `cmp wMax, wC; b.gt/b.hi/b.ls/b.le`
  exitBranchOnlyIn1of1?: boolean; // true for `cmp; b.hs/b.ge exit; add; tbz/cbz loop` (SwSh Overworld8 / CreateEgg)
  guardCbzOffset?: number; // optional preheader `cbz wMax, <skip>` right after `ldrb wMax, [...]`
  guardCbzInsn?: number;   // original preheader `cbz` word
  addInsn: number;        // Original `add` word (avoids re-decompressing LZ4 on rate change)
  cmpInsn: number;        // Original `cmp` word
  branchInsn: number;     // Original conditional branch word
  label: string;
}

export interface NxDynamaxSite {
  denomOffset: number; // `.text` offset of `ldr wD, [xBase, #imm]` loading Dynamax Adventures denominator (300)
  denomReg: number;
  denomInsn: number;
  numOffset: number;   // `.text` offset of `csinc wN, wT, wzr, ne` (3 with Shiny Charm, 1 without)
  numReg: number;
  numInsn: number;
}

export interface NxAnalysis {
  header: NsoHeader;
  isRareColorOffset: number | null; // Offset inside `.text`
  sites: NxRerollSite[];
  dynamaxSite?: NxDynamaxSite;      // Optional SwSh Crown Tundra Dynamax Adventures (1/300 / 1/100) site
  textHashCheck?: InternalHashCheckResult; // Optional async SHA-256 verification of `.text` vs NSO0 0xA0..0xBF
  textSize: number;
  readyToPatch: boolean;
  warnings: string[];
  diagnosticHints?: string[]; // Populated only when sites.length === 0 to ease calibration from browser
}

export interface NxPatchResult {
  ips32Patch: Uint8Array;
  pchtxt: string;
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
}

// Encode AArch64 `cmp wN, #imm12` (`subs wzr, wN, #imm12`) for 0 <= imm12 <= 4095
export function encodeAArch64CmpImm12(reg: number, imm12: number): number {
  if (reg < 0 || reg > 30 || imm12 < 0 || imm12 > 4095) {
    throw new Error(`Encodage AArch64 cmp w${reg}, #${imm12} hors bornes.`);
  }
  return (0x7100001f | ((imm12 & 0xfff) << 10) | ((reg & 31) << 5)) >>> 0;
}

// Encode AArch64 `movz wN, #imm16` (`mov wN, #imm16`) for 0 <= imm16 <= 65535
export function encodeAArch64MovzImm16(reg: number, imm16: number): number {
  if (reg < 0 || reg > 30 || imm16 < 0 || imm16 > 65535) {
    throw new Error(`Encodage AArch64 mov w${reg}, #${imm16} hors bornes.`);
  }
  return (0x52800000 | ((imm16 & 0xffff) << 5) | (reg & 31)) >>> 0;
}

// Check whether an AArch64 instruction belongs to an `IsRareColor(id, pid)` XOR-fold prologue
function isIsRareColorPrologueInsn(w: number): boolean {
  return (
    (w & 0xffe0fc00) === 0x4a000000 || // `eor wD, wN, wM` (unshifted, e.g. `eor w8, w1, w0` in SwSh)
    (w & 0xffe0fc00) === 0x4a404000 || // `eor wD, wN, wM, lsr #16`
    (w & 0xfffffc00) === 0x53003c00 || // `uxth wD, wN`
    (w & 0xfffffc00) === 0x12003c00 || // `and wD, wN, #0xffff`
    (w & 0xfffffc00) === 0x121c2c00 || // `and wD, wN, #0xfff0`
    (w & 0xfffffc00) === 0x53107c00    // `lsr wD, wN, #16`
  );
}

// Locate all standalone AArch64 IsRareColor(id, pid) routines:
// XOR fold (`eor w?, w?, w?, lsr #16`) + `cmp wN, #0x10` + `cset w0, lo` + `ret`
export function findAllAArch64IsRareColor(text: Uint8Array): number[] {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const found: number[] = [];
  const seen = new Set<number>();

  for (let off = 24; off <= text.length - 12; off += 4) {
    const insn = view.getUint32(off, true);
    // `cmp wN, #0x10` -> (insn & 0xfffffc1f) === 0x7100401f
    if ((insn & 0xfffffc1f) !== 0x7100401f) continue;

    // Look for `cset w0, lo` (0x1a9f27e0) and `ret` (0xd65f03c0) within next 3 instructions
    let hasCset = false;
    let hasRet = false;
    for (let k = 4; k <= 12 && off + k + 4 <= text.length; k += 4) {
      const w = view.getUint32(off + k, true);
      if (w === 0x1a9f27e0) hasCset = true;
      if (w === 0xd65f03c0) {
        hasRet = true;
        break;
      }
    }
    if (!hasCset || !hasRet) continue;

    // Walk backward up to 10 instructions for `eor wD, wN, wM, lsr #16` (`(w & 0xffe0fc00) === 0x4a404000`)
    let entryOff: number | null = null;
    const minOff = Math.max(0, off - 40);
    for (let p = off - 4; p >= minOff; p -= 4) {
      const w = view.getUint32(p, true);
      if (w === 0xd65f03c0) break; // stop at previous function's `ret`
      if ((w & 0xffe0fc00) === 0x4a404000) {
        entryOff = p;
      }
    }
    if (entryOff !== null) {
      // Back up across up to 4 pure XOR-fold prologue instructions (e.g. SwSh `eor w8, w1, w0` at entry)
      for (let step = 0; step < 4 && entryOff >= 4; step++) {
        const prev = view.getUint32(entryOff - 4, true);
        if (prev === 0xd65f03c0 || !isIsRareColorPrologueInsn(prev)) break;
        entryOff -= 4;
      }
      if (!seen.has(entryOff)) {
        seen.add(entryOff);
        found.push(entryOff);
      }
    }
  }
  return found;
}

// Locate first AArch64 IsRareColor(id, pid) routine (backward-compatible helper)
export function findAArch64IsRareColor(text: Uint8Array): number | null {
  return findAllAArch64IsRareColor(text)[0] ?? null;
}

// Locate preheader `ldrb wMax, [xBase, #imm]; cbz wMax, <skip>` guarding a `CoreData::Setup` reroll loop
function findPreheaderRareCountCbz(
  view: DataView,
  loopStart: number,
  maxReg: number
): { offset: number; insn: number } | undefined {
  if (maxReg < 0 || maxReg > 30 || loopStart < 8) return undefined;
  const scanMin = Math.max(4, loopStart - 0x24);
  for (let p = loopStart - 4; p >= scanMin; p -= 4) {
    const w = view.getUint32(p, true);
    if ((w & 0xff00001f) !== ((0x34000000 | maxReg) >>> 0)) continue; // not `cbz w<maxReg>, ...`
    let imm19 = (w >>> 5) & 0x7ffff;
    if (imm19 & 0x40000) imm19 -= 0x80000;
    if (imm19 <= 0 || p + imm19 * 4 <= loopStart) continue; // must jump forward past loop start
    const prev = view.getUint32(p - 4, true);
    if ((prev & 0xffc0001f) !== ((0x39400000 | maxReg) >>> 0)) continue; // preceded by `ldrb w<maxReg>, [xBase, #imm]`
    return { offset: p, insn: w };
  }
  return undefined;
}

// Shared matcher for `add wC, wC, #1` + `cmp wC, wMax/#imm` (or reversed) + backward `b.<cond>`
function matchAArch64LoopTail(
  view: DataView,
  textLen: number,
  scanStart: number,
  scanEnd: number,
  loopMustWrapOffset: number | null,
  originOffset: number,
  siteIndexBase: number,
  labelPrefix: string
): NxRerollSite | null {
  const end = Math.min(textLen - 12, scanEnd);
  for (let p = scanStart; p <= end; p += 4) {
    const wAdd = view.getUint32(p, true);
    // `add wC, wC, #1`: (w & 0xfffffc00) === 0x11000400 and Rn === Rd !== 31
    if ((wAdd & 0xfffffc00) !== 0x11000400) continue;
    const cReg = wAdd & 31;
    if (((wAdd >>> 5) & 31) !== cReg || cReg === 31) continue;

    const wCmp = view.getUint32(p + 4, true);
    const wBr = view.getUint32(p + 8, true);

    // Verify `wBr` is a backward conditional branch `b.<cond>` ((wBr & 0xff000010) === 0x54000000)
    if ((wBr & 0xff000010) !== 0x54000000) continue;
    let imm19 = (wBr >>> 5) & 0x7ffff;
    if (imm19 & 0x40000) imm19 -= 0x80000;
    if (imm19 >= 0) continue; // must jump backward
    const branchTarget = p + 8 + imm19 * 4;
    if (loopMustWrapOffset !== null && branchTarget >= loopMustWrapOffset) continue;

    const cond = wBr & 0x0f;
    const isCmpReg = (wCmp & 0xffe0fc1f) === 0x6b00001f;
    const isCmpImm = (wCmp & 0xffc0001f) === 0x7100001f;
    if (!isCmpReg && !isCmpImm) continue;

    const rn = (wCmp >>> 5) & 31;
    const rm = (wCmp >>> 16) & 31;

    if (rn === cReg && (cond === 0x0b || cond === 0x03 || cond === 0x01)) {
      const guard = isCmpReg ? findPreheaderRareCountCbz(view, branchTarget, rm) : undefined;
      return {
        blOffset: originOffset,
        addOffset: p,
        cmpOffset: p + 4,
        branchOffset: p + 8,
        counterReg: cReg,
        reversedCmp: false,
        guardCbzOffset: guard?.offset,
        guardCbzInsn: guard?.insn,
        addInsn: wAdd,
        cmpInsn: wCmp,
        branchInsn: wBr,
        label: `${labelPrefix} #${siteIndexBase}`,
      };
    }
    if (isCmpReg && rm === cReg && (cond === 0x0c || cond === 0x08)) {
      const guard = findPreheaderRareCountCbz(view, branchTarget, rn);
      return {
        blOffset: originOffset,
        addOffset: p,
        cmpOffset: p + 4,
        branchOffset: p + 8,
        counterReg: cReg,
        reversedCmp: true,
        guardCbzOffset: guard?.offset,
        guardCbzInsn: guard?.insn,
        addInsn: wAdd,
        cmpInsn: wCmp,
        branchInsn: wBr,
        label: `${labelPrefix} #${siteIndexBase}`,
      };
    }
  }
  return null;
}

// Matcher for post-call exit-check reroll loops (e.g. SwSh Overworld8 & CreateEgg):
// `bl IsRareColor` + [0..3 insns] + `cmp wC, wMax` + forward `b.hs/b.ge <exit>` + `add wC, wC, #1` + backward `tbz/cbz w0, <loop>`
function matchAArch64PostCallCmpExitLoop(
  view: DataView,
  textLen: number,
  blOffset: number,
  siteIndexBase: number
): NxRerollSite | null {
  const end = Math.min(textLen - 16, blOffset + 0x14);
  for (let p = blOffset + 4; p <= end; p += 4) {
    const wCmp = view.getUint32(p, true);
    const isCmpReg = (wCmp & 0xffe0fc1f) === 0x6b00001f;
    const isCmpImm = (wCmp & 0xffc0001f) === 0x7100001f;
    if (!isCmpReg && !isCmpImm) continue;

    const wExit = view.getUint32(p + 4, true);
    if ((wExit & 0xff000010) !== 0x54000000) continue; // not `b.<cond>`
    let exitImm19 = (wExit >>> 5) & 0x7ffff;
    if (exitImm19 & 0x40000) exitImm19 -= 0x80000;
    if (exitImm19 <= 0) continue; // exit branch must jump forward

    const wAdd = view.getUint32(p + 8, true);
    if ((wAdd & 0xfffffc00) !== 0x11000400) continue; // not `add wC, wC, #1`
    const cReg = wAdd & 31;
    if (((wAdd >>> 5) & 31) !== cReg || cReg === 31) continue;

    const wBack = view.getUint32(p + 12, true);
    let backTarget: number | null = null;
    if (((wBack & 0xfff8001f) >>> 0) === 0x36000000) {
      // `tbz w0, #0, <loop>`
      let imm14 = (wBack >>> 5) & 0x3fff;
      if (imm14 & 0x2000) imm14 -= 0x4000;
      if (imm14 < 0) backTarget = p + 12 + imm14 * 4;
    } else if (((wBack & 0xff00001f) >>> 0) === 0x34000000) {
      // `cbz w0, <loop>`
      let imm19 = (wBack >>> 5) & 0x7ffff;
      if (imm19 & 0x40000) imm19 -= 0x80000;
      if (imm19 < 0) backTarget = p + 12 + imm19 * 4;
    }
    if (backTarget === null || backTarget >= blOffset || blOffset - backTarget > 0x200) continue;

    const exitCond = wExit & 0x0f;
    const rn = (wCmp >>> 5) & 31;
    const rm = (wCmp >>> 16) & 31;
    if (rn === cReg && (exitCond === 0x02 || exitCond === 0x0a)) {
      return {
        blOffset,
        addOffset: p + 8,
        cmpOffset: p,
        branchOffset: p + 4,
        counterReg: cReg,
        reversedCmp: false,
        exitBranchOnlyIn1of1: true,
        addInsn: wAdd,
        cmpInsn: wCmp,
        branchInsn: wExit,
        label: `Boucle PID Switch Overworld/Œuf #${siteIndexBase}`,
      };
    }
    if (isCmpReg && rm === cReg && (exitCond === 0x09 || exitCond === 0x0d)) {
      return {
        blOffset,
        addOffset: p + 8,
        cmpOffset: p,
        branchOffset: p + 4,
        counterReg: cReg,
        reversedCmp: true,
        exitBranchOnlyIn1of1: true,
        addInsn: wAdd,
        cmpInsn: wCmp,
        branchInsn: wExit,
        label: `Boucle PID Switch Overworld/Œuf #${siteIndexBase}`,
      };
    }
  }
  return null;
}

// Find all `bl <isRareOff>` callers (across one or more standalone IsRareColor routines)
function findAArch64RerollSites(text: Uint8Array, isRareTargets: readonly number[]): NxRerollSite[] {
  if (isRareTargets.length === 0) return [];
  const targetSet = new Set(isRareTargets);
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const sites: NxRerollSite[] = [];

  for (let off = 0; off <= text.length - 4; off += 4) {
    const insn = view.getUint32(off, true);
    if (((insn & 0xfc000000) >>> 0) !== 0x94000000) continue; // not `bl`
    let imm26 = insn & 0x03ffffff;
    if (imm26 & 0x02000000) imm26 -= 0x04000000;
    if (!targetSet.has(off + imm26 * 4)) continue;

    const site =
      matchAArch64LoopTail(
        view,
        text.length,
        off + 4,
        off + 0x40,
        off, // backward branch MUST wrap `bl IsRareColor` (prevents matching unrelated trailing loops!)
        off,
        sites.length + 1,
        'Boucle PID Switch'
      ) ?? matchAArch64PostCallCmpExitLoop(view, text.length, off, sites.length + 1);
    if (site) sites.push(site);
  }

  return sites;
}

// Find Clang/LLVM inlined IsRareColor (< 16) reroll loops (e.g. Pokémon Legends: Arceus CoreData::Setup):
// Form A (post-check counter): `eor lsr #16` + `cmp wN, #0x10` + `b.lo <exit>` + `add wC, wC, #1` + `cmp wC, wMax` + backward `b.<cond>`
// Form B (pre-check counter, Xoroshiro128+): `add wC, wC, #1` + `cmp wC, wMax` + `b.hs/b.ge <exit>` + `eor lsr #16` + `cmp wN, #0x0F/#0x10` + backward `b.hi/b.hs`
export function findAArch64InlinedRerollSites(text: Uint8Array): NxRerollSite[] {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const sites: NxRerollSite[] = [];

  for (let off = 24; off <= text.length - 16; off += 4) {
    const insn = view.getUint32(off, true);
    const isCmp16 = (insn & 0xfffffc1f) === 0x7100401f; // `cmp wN, #0x10`
    const isCmp15 = (insn & 0xfffffc1f) === 0x71003c1f; // `cmp wN, #0x0F` (LLVM `> 15` == `>= 16`)
    if (!isCmp16 && !isCmp15) continue;

    // Require XOR fold (`eor wD, wN, wM, lsr #16`) within preceding 10 instructions
    let hasXorFold = false;
    for (let p = Math.max(0, off - 40); p < off; p += 4) {
      if ((view.getUint32(p, true) & 0xffe0fc00) === 0x4a404000) {
        hasXorFold = true;
        break;
      }
    }
    if (!hasXorFold) continue;

    const next = view.getUint32(off + 4, true);

    // Form A: `cmp wN, #0x10` + `b.lo <exit>` followed by `add wC, wC, #1; cmp; b.<cond>`
    if (isCmp16 && (next & 0xff00001f) === 0x54000003) {
      const site = matchAArch64LoopTail(
        view,
        text.length,
        off + 8,
        off + 0x40,
        off,
        off,
        sites.length + 1,
        'Boucle PID Switch (inlinée)'
      );
      if (site) {
        sites.push(site);
        continue;
      }
    }

    // Form B: `cmp wN, #0x0F; b.hi <loop>` OR `cmp wN, #0x10; b.hs <loop>` (backward branch)
    // preceded within [-0x30 .. -0x0C] by `add wC, wC, #1; cmp wC, wMax; b.hs/b.ge <exit>`
    const wantCond = isCmp15 ? 0x08 : 0x02; // b.hi (0x8) for #15, b.hs (0x2) for #16
    if ((next & 0xff00001f) === (0x54000000 | wantCond)) {
      let imm19 = (next >>> 5) & 0x7ffff;
      if (imm19 & 0x40000) imm19 -= 0x80000;
      if (imm19 >= 0) continue; // must jump backward
      const loopStart = off + 4 + imm19 * 4;
      if (loopStart < 0 || loopStart >= off) continue;

      const scanMin = Math.max(loopStart, off - 0x38);
      for (let p = off - 12; p >= scanMin; p -= 4) {
        const wAdd = view.getUint32(p, true);
        if ((wAdd & 0xfffffc00) !== 0x11000400) continue;
        const cReg = wAdd & 31;
        if (((wAdd >>> 5) & 31) !== cReg || cReg === 31) continue;

        const wCmp = view.getUint32(p + 4, true);
        const wExitBr = view.getUint32(p + 8, true);
        if ((wExitBr & 0xff000010) !== 0x54000000) continue;
        let exitImm19 = (wExitBr >>> 5) & 0x7ffff;
        if (exitImm19 & 0x40000) exitImm19 -= 0x80000;
        if (exitImm19 <= 0) continue; // exit branch jumps forward past shiny check

        const exitCond = wExitBr & 0x0f;
        const isCmpReg = (wCmp & 0xffe0fc1f) === 0x6b00001f;
        const isCmpImm = (wCmp & 0xffc0001f) === 0x7100001f;
        if (!isCmpReg && !isCmpImm) continue;

        const rn = (wCmp >>> 5) & 31;
        const rm = (wCmp >>> 16) & 31;
        if (rn === cReg && (exitCond === 0x02 || exitCond === 0x0a)) {
          // `cmp wC, wMax/#imm` + forward `b.hs` (0x2) / `b.ge` (0xA)
          const guard = isCmpReg ? findPreheaderRareCountCbz(view, loopStart, rm) : undefined;
          sites.push({
            blOffset: off,
            addOffset: p,
            cmpOffset: p + 4,
            branchOffset: p + 8,
            counterReg: cReg,
            reversedCmp: false,
            guardCbzOffset: guard?.offset,
            guardCbzInsn: guard?.insn,
            addInsn: wAdd,
            cmpInsn: wCmp,
            branchInsn: wExitBr,
            label: `Boucle PID Switch Xoroshiro #${sites.length + 1}`,
          });
          break;
        }
        if (isCmpReg && rm === cReg && (exitCond === 0x09 || exitCond === 0x0d)) {
          // `cmp wMax, wC` + forward `b.ls` (0x9) / `b.le` (0xD)
          const guard = findPreheaderRareCountCbz(view, loopStart, rn);
          sites.push({
            blOffset: off,
            addOffset: p,
            cmpOffset: p + 4,
            branchOffset: p + 8,
            counterReg: cReg,
            reversedCmp: true,
            guardCbzOffset: guard?.offset,
            guardCbzInsn: guard?.insn,
            addInsn: wAdd,
            cmpInsn: wCmp,
            branchInsn: wExitBr,
            label: `Boucle PID Switch Xoroshiro #${sites.length + 1}`,
          });
          break;
        }
      }
    }
  }

  return sites;
}

// Compact read-only diagnostic hints collected ONLY when no reroll loop matched (for browser-only calibration)
function collectNxLoopHints(text: Uint8Array): string[] {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const h = (n: number, w = 8) => (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
  const hints: string[] = [];
  const standaloneFns = new Set<number>();

  for (let off = 24; off <= text.length - 16; off += 4) {
    const w = view.getUint32(off, true);
    const isCmp16 = (w & 0xfffffc1f) === 0x7100401f;
    const isCmp15 = (w & 0xfffffc1f) === 0x71003c1f;
    const isTstFFF0 = (w & 0xfffffc1f) === 0x721c2c1f;
    if (!isCmp16 && !isCmp15 && !isTstFFF0) continue;

    let hasXor = false;
    for (let p = Math.max(0, off - 40); p < off; p += 4) {
      if ((view.getUint32(p, true) & 0xffe0fc00) === 0x4a404000) {
        hasXor = true;
        break;
      }
    }
    if (!hasXor) continue;

    // Detect standalone small function (ret within +24)
    for (let k = 4; k <= 24 && off + k + 4 <= text.length; k += 4) {
      if (view.getUint32(off + k, true) === 0xd65f03c0) {
        for (let p = off - 4; p >= Math.max(0, off - 0x40); p -= 4) {
          const pw = view.getUint32(p, true);
          if (pw === 0xd65f03c0) {
            standaloneFns.add(p + 4);
            break;
          }
          if (((pw & 0xffc00000) >>> 0) === 0xa9800000) {
            standaloneFns.add(p);
            break;
          }
        }
        break;
      }
    }

    if (hints.length >= 4) continue;
    // Look for backward conditional/cbz/cbnz branch wrapping `off`
    for (let p = off + 4; p <= Math.min(text.length - 4, off + 0x90); p += 4) {
      const b = view.getUint32(p, true);
      if ((b & 0xff000010) !== 0x54000000 && (b & 0x7e000000) !== 0x34000000) continue;
      let imm19 = (b >>> 5) & 0x7ffff;
      if (imm19 & 0x40000) imm19 -= 0x80000;
      if (imm19 >= 0) continue;
      const target = p + imm19 * 4;
      if (target >= off || off - target > 0x200) continue;
      const start = Math.max(0, Math.min(off - 0x20, p - 0x30));
      const end = Math.min(text.length - 4, Math.max(p + 8, off + 0x20));
      const words: string[] = [];
      for (let q = start; q <= end && words.length < 24; q += 4) {
        words.push(h(view.getUint32(q, true)));
      }
      const tag = isCmp16 ? 'cmp16' : isCmp15 ? 'cmp15' : 'tstFFF0';
      hints.push(`inlined@0x${h(off, 7)} [${tag}] back@0x${h(p, 7)}->0x${h(target, 7)} (from 0x${h(start, 7)}): ${words.join(' ')}`);
      break;
    }
  }

  // Also check BL callers of standalone IsRareColor functions (e.g. non-inlined SwSh)
  if (standaloneFns.size > 0 && hints.length < 6) {
    const callers = new Map<number, number[]>();
    for (let off = 0; off <= text.length - 4; off += 4) {
      const insn = view.getUint32(off, true);
      if (((insn & 0xfc000000) >>> 0) !== 0x94000000) continue;
      let imm26 = insn & 0x03ffffff;
      if (imm26 & 0x02000000) imm26 -= 0x04000000;
      const target = off + imm26 * 4;
      if (standaloneFns.has(target)) {
        const list = callers.get(target) ?? [];
        list.push(off);
        callers.set(target, list);
      }
    }
    for (const [fn, list] of callers) {
      if (hints.length >= 6) break;
      const sample = list.slice(0, 3).map((c) => {
        const start = Math.max(0, c - 0x10);
        const end = Math.min(text.length - 4, c + 0x38);
        const words: string[] = [];
        for (let q = start; q <= end; q += 4) words.push(h(view.getUint32(q, true)));
        return `bl@0x${h(c, 7)}(from 0x${h(start, 7)}): ${words.join(' ')}`;
      });
      hints.push(`fn@0x${h(fn, 7)} (${list.length} callers): ${sample.join(' | ')}`);
    }
  }

  return hints;
}

// Locate SwSh Crown Tundra Dynamax Adventures (Max Lair) shiny rate check:
// `mov w1, #632` (Shiny Charm item ID 0x278) -> `ldr wD, [xBase, #imm]` (300) + `orr wT, wzr, #3` + `csinc wN, wT, wzr, ne`
// verified by `cmp wD, #1` fast-path within +0x80 bytes.
function findAArch64DynamaxAdventureSite(text: Uint8Array): NxDynamaxSite | undefined {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  for (let off = 0; off <= text.length - 0x90; off += 4) {
    if (view.getUint32(off, true) !== 0x52804f01) continue; // `mov w1, #632` (Shiny Charm)
    const scanEnd = Math.min(text.length - 12, off + 0x2c);
    for (let p = off + 0x0c; p <= scanEnd; p += 4) {
      const wLdr = view.getUint32(p, true);
      if (((wLdr & 0xffc00000) >>> 0) !== 0xb9400000) continue; // `ldr wD, [xBase, #imm]`
      const denomReg = wLdr & 31;
      if (denomReg === 31) continue;

      const wOrr = view.getUint32(p + 4, true);
      if (((wOrr & 0xffffffe0) >>> 0) !== 0x320007e0) continue; // `orr wT, wzr, #3`
      const tmpReg = wOrr & 31;

      const wCsinc = view.getUint32(p + 8, true);
      if (((wCsinc & 0xfffffc00) >>> 0) !== 0x1a9f1400) continue; // `csinc wN, wT, wzr, ne`
      if (((wCsinc >>> 5) & 31) !== tmpReg) continue;
      const numReg = wCsinc & 31;
      if (numReg === 31) continue;

      // Confirm `cmp wD, #1` fast-path exists within +0x40..+0x80 bytes
      const wantCmp1 = encodeAArch64CmpImm12(denomReg, 1);
      const cmpEnd = Math.min(text.length - 4, p + 0x80);
      for (let q = p + 0x20; q <= cmpEnd; q += 4) {
        if (view.getUint32(q, true) === wantCmp1) {
          return {
            denomOffset: p,
            denomReg,
            denomInsn: wLdr,
            numOffset: p + 8,
            numReg,
            numInsn: wCsinc,
          };
        }
      }
    }
  }
  return undefined;
}

export function analyzeSwitchNso(nsoBytes: Uint8Array): NxAnalysis {
  const header = parseNsoHeader(nsoBytes);
  const warnings: string[] = [];
  const text = extractNsoTextSegment(nsoBytes, header);

  const isRareTargets = findAllAArch64IsRareColor(text);
  let isRareColorOffset = isRareTargets[0] ?? null;
  const blSites = findAArch64RerollSites(text, isRareTargets);
  const inlinedSites = findAArch64InlinedRerollSites(text);
  const dynamaxSite = findAArch64DynamaxAdventureSite(text);

  // Merge without duplicates (keyed by cmpOffset)
  const seenCmp = new Set<number>();
  const sites: NxRerollSite[] = [];
  for (const s of [...blSites, ...inlinedSites]) {
    if (seenCmp.has(s.cmpOffset)) continue;
    seenCmp.add(s.cmpOffset);
    sites.push(s);
  }
  if (isRareColorOffset === null && sites.length > 0) {
    isRareColorOffset = sites[0].blOffset;
  }

  if (isRareColorOffset === null) {
    warnings.push(
      'Routine AArch64 IsRareColor (< 16) introuvable dans le segment .text de ce NSO0.'
    );
    return {
      header,
      isRareColorOffset: null,
      sites: [],
      textSize: text.length,
      readyToPatch: false,
      warnings,
      diagnosticHints: collectNxLoopHints(text),
    };
  }

  const diagnosticHints = sites.length === 0 ? collectNxLoopHints(text) : undefined;
  if (sites.length === 0) {
    warnings.push(
      'IsRareColor (< 16) localisé, mais aucune boucle de relances PID compatible n’a été trouvée autour de ses appelants.'
    );
  }

  return {
    header,
    isRareColorOffset,
    sites,
    dynamaxSite,
    textSize: text.length,
    readyToPatch: sites.length > 0,
    warnings,
    diagnosticHints,
  };
}

// IPS32 encoder (`IPS32` + 4-byte BE offset + 2-byte BE size + payload + `EEOF`)
export function encodeIps32Patch(hunks: PatchHunk[]): Uint8Array {
  const sorted = normalizeHunks(hunks, 0xffffffff);
  const chunks: Uint8Array[] = [new Uint8Array([0x49, 0x50, 0x53, 0x33, 0x32])]; // "IPS32"

  for (const h of sorted) {
    if (h.after.length > 0xffff) {
      throw new Error(`Hunk IPS32 trop grand (${h.after.length} > 65535 o).`);
    }
    if (h.offset === IPS32_EEOF_MARKER) {
      throw new Error('Collision offset IPS32 avec le marqueur EEOF (0x45454F46).');
    }
    const rec = new Uint8Array(6 + h.after.length);
    const rv = new DataView(rec.buffer);
    rv.setUint32(0, h.offset >>> 0, false); // big-endian 32-bit offset
    rv.setUint16(4, h.after.length, false); // big-endian 16-bit size
    rec.set(h.after, 6);
    chunks.push(rec);
  }

  chunks.push(new Uint8Array([0x45, 0x45, 0x4f, 0x46])); // "EEOF"
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function encodePchtxtPatch(
  buildId: string,
  hunks: PatchHunk[],
  targetDenominator: number,
  totalRolls: number
): string {
  const sorted = normalizeHunks(hunks, 0xffffffff);
  const lines: string[] = [
    `@nsobid-${buildId}`,
    '',
    `# ShinyForge — Taux 1/${targetDenominator} (${targetDenominator === 1 ? 'relance infinie légale' : `${totalRolls} tirages PID`}, IsRareColor < 16 intact)`,
    '@flag offset_shift 0x100',
    '@enabled',
  ];
  for (const h of sorted) {
    if (h.offset < NSO_HEADER_SIZE) {
      throw new Error(
        `Offset PCHTXT invalide (0x${h.offset.toString(16)} < 0x${NSO_HEADER_SIZE.toString(16)}).`
      );
    }
    const textOff = h.offset - NSO_HEADER_SIZE;
    const offHex = textOff.toString(16).toUpperCase().padStart(8, '0');
    const dataHex = Array.from(h.after, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
    lines.push(`${offHex} ${dataHex}`);
  }
  lines.push('@stop', '');
  return lines.join('\n');
}

export function patchSwitchNso(
  analysis: NxAnalysis,
  targetDenominator: number
): NxPatchResult {
  if (!analysis.readyToPatch || analysis.sites.length === 0) {
    throw new Error('Binaire NSO Switch non prêt pour le patch.');
  }

  const plan = computeRerollPlan(targetDenominator, 4096);
  const hunks: PatchHunk[] = [];
  const lines: AsmLine[] = [];
  const patchedGuardOffsets = new Set<number>();

  for (const site of analysis.sites) {
    if (
      site.guardCbzOffset !== undefined &&
      site.guardCbzInsn !== undefined &&
      !patchedGuardOffsets.has(site.guardCbzOffset)
    ) {
      patchedGuardOffsets.add(site.guardCbzOffset);
      const nsoGuardOff = NSO_HEADER_SIZE + site.guardCbzOffset;
      hunks.push({
        offset: nsoGuardOff,
        label: `${site.label} : levée garde rareTryCount=0 (cbz -> nop)`,
        before: u32le(site.guardCbzInsn),
        after: u32le(AARCH64_NOP),
      });
      lines.push({
        offset: nsoGuardOff,
        hex: fmtWordLE(AARCH64_NOP),
        mnemonic: 'nop',
        comment: 'Entre dans la boucle même si rareTryCount == 0 (fossiles / sans Charme)',
      });
    }

    if (targetDenominator === 1) {
      if (site.exitBranchOnlyIn1of1) {
        // Post-call `cmp; b.hs/b.ge exit; add; tbz/cbz w0, loop`: NOPing the exit branch keeps looping until IsRareColor < 16.
        const nsoBrOff = NSO_HEADER_SIZE + site.branchOffset;
        hunks.push({
          offset: nsoBrOff,
          label: `${site.label} : sortie boucle désactivée (1/1 légal)`,
          before: u32le(site.branchInsn),
          after: u32le(AARCH64_NOP),
        });
        lines.push({
          offset: nsoBrOff,
          hex: fmtWordLE(AARCH64_NOP),
          mnemonic: 'nop',
          comment: `${site.label} : relance jusqu'à IsRareColor < 16`,
        });
        continue;
      }

      // NOP `add wC, wC, #1` (keeps wC = 0) AND force `cmp wC, #1` so `0 < 1` holds even when
      // vanilla `rareTryCount == 0` (e.g. Pokémon Sword/Shield without Shiny Charm).
      const nsoAddOff = NSO_HEADER_SIZE + site.addOffset;
      hunks.push({
        offset: nsoAddOff,
        label: `${site.label} : incrément désactivé (1/1 légal)`,
        before: u32le(site.addInsn),
        after: u32le(AARCH64_NOP),
      });
      lines.push({
        offset: nsoAddOff,
        hex: fmtWordLE(AARCH64_NOP),
        mnemonic: 'nop',
        comment: `${site.label} : relance jusqu'à IsRareColor < 16`,
      });

      const cmpOne = encodeAArch64CmpImm12(site.counterReg, 1);
      const nsoCmpOff = NSO_HEADER_SIZE + site.cmpOffset;
      hunks.push({
        offset: nsoCmpOff,
        label: `${site.label} : cmp w${site.counterReg}, #1 (garde rareTryCount=0)`,
        before: u32le(site.cmpInsn),
        after: u32le(cmpOne),
      });
      lines.push({
        offset: nsoCmpOff,
        hex: fmtWordLE(cmpOne),
        mnemonic: `cmp w${site.counterReg}, #1`,
        comment: 'Garantit 0 < 1 même si rareTryCount == 0 (SwSh vanilla)',
      });
    } else {
      // Every rate from 1/4096 to 1/2 has 1 <= totalRolls <= 2839 <= 4095 -> exact AArch64 cmp imm12
      const newCmp = encodeAArch64CmpImm12(site.counterReg, plan.totalRolls);
      const nsoCmpOff = NSO_HEADER_SIZE + site.cmpOffset;
      hunks.push({
        offset: nsoCmpOff,
        label: `${site.label} : cmp w${site.counterReg}, #${plan.totalRolls}`,
        before: u32le(site.cmpInsn),
        after: u32le(newCmp),
      });
      lines.push({
        offset: nsoCmpOff,
        hex: fmtWordLE(newCmp),
        mnemonic: `cmp w${site.counterReg}, #${plan.totalRolls}`,
        comment: `${plan.totalRolls} tirages PID (taux ~1/${plan.actualDenominator.toFixed(1)}, < 16 intact)`,
      });
    }

    if (site.reversedCmp) {
      const oldCond = site.branchInsn & 0x0f;
      const flipped =
        oldCond === 0x0c
          ? { cond: 0x0b, name: 'b.lt' }
          : oldCond === 0x09
            ? { cond: 0x02, name: 'b.hs' }
            : oldCond === 0x0d
              ? { cond: 0x0a, name: 'b.ge' }
              : { cond: 0x03, name: 'b.lo' };
      const newBr = ((site.branchInsn & ~0x0f) | flipped.cond) >>> 0;
      const nsoBrOff = NSO_HEADER_SIZE + site.branchOffset;
      hunks.push({
        offset: nsoBrOff,
        label: `${site.label} : inversion branche (${flipped.name})`,
        before: u32le(site.branchInsn),
        after: u32le(newBr),
      });
      lines.push({
        offset: nsoBrOff,
        hex: fmtWordLE(newBr),
        mnemonic: `${flipped.name} <target>`,
        comment: 'Alignement condition sur cmp wC, #R',
      });
    }
  }

  // SwSh Crown Tundra Dynamax Adventures (vanilla 1/300 base, 1/100 with Shiny Charm).
  // Only boost when target is strictly better than vanilla 1/300 so high denominators never nerf Max Lair.
  if (analysis.dynamaxSite && targetDenominator < 300) {
    const dm = analysis.dynamaxSite;
    const movDenom = encodeAArch64MovzImm16(dm.denomReg, targetDenominator);
    const nsoDenomOff = NSO_HEADER_SIZE + dm.denomOffset;
    hunks.push({
      offset: nsoDenomOff,
      label: `Antre Dynamax : dénominateur 1/${targetDenominator}`,
      before: u32le(dm.denomInsn),
      after: u32le(movDenom),
    });
    lines.push({
      offset: nsoDenomOff,
      hex: fmtWordLE(movDenom),
      mnemonic: `mov w${dm.denomReg}, #${targetDenominator}`,
      comment:
        targetDenominator === 1
          ? 'Antre Dynamax (Expéditions) : fast-path 1/1 légal (tous les Pokémon capturés shiny)'
          : `Antre Dynamax (Expéditions) : taux 1/${targetDenominator}`,
    });

    if (targetDenominator > 1 && targetDenominator <= 100) {
      const movNum = encodeAArch64MovzImm16(dm.numReg, 1);
      const nsoNumOff = NSO_HEADER_SIZE + dm.numOffset;
      hunks.push({
        offset: nsoNumOff,
        label: 'Antre Dynamax : numérateur exact (= 1)',
        before: u32le(dm.numInsn),
        after: u32le(movNum),
      });
      lines.push({
        offset: nsoNumOff,
        hex: fmtWordLE(movNum),
        mnemonic: `mov w${dm.numReg}, #1`,
        comment: `Probabilité exacte 1/${targetDenominator} (avec ou sans Charme Chroma)`,
      });
    }
  }

  const ips32Patch = encodeIps32Patch(hunks);
  const pchtxt = encodePchtxtPatch(analysis.header.buildId, hunks, targetDenominator, plan.totalRolls);

  return {
    ips32Patch,
    pchtxt,
    hunks,
    stub: { bytes: new Uint8Array(0), lines },
    plan,
  };
}

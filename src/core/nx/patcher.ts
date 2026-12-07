// Nintendo Switch 1 (Gen 8 & Gen 9) AArch64 legal PID-reroll patcher.
// Scans decompressed NSO0 `.text` for IsRareColor (< 16) and its reroll loops,
// exporting `<BUILD_ID>.ips` (IPS32) and `<BUILD_ID>.pchtxt` for Atmosphere / Ryujinx / Eden.

import type { AsmLine, AssembledStub } from '../asm/thumb.ts';
import { fmtWordLE, u32le } from '../bytes.ts';
import type { PatchHunk } from '../ips.ts';
import { computeRerollPlan, type RerollPlan } from '../math.ts';
import { extractNsoTextSegment, NSO_HEADER_SIZE, parseNsoHeader, type NsoHeader } from './nso.ts';

const AARCH64_NOP = 0xd503201f;

export interface NxRerollSite {
  blOffset: number;       // Offset inside `.text` of `bl IsRareColor`
  addOffset: number;      // Offset inside `.text` of `add wC, wC, #1`
  cmpOffset: number;      // Offset inside `.text` of `cmp wC, wMax` / `cmp wMax, wC` / `cmp wC, #imm`
  branchOffset: number;   // Offset inside `.text` of backward conditional branch
  counterReg: number;     // w0..w30 loop counter register
  reversedCmp: boolean;   // true when original was `cmp wMax, wC; b.gt/b.hi`
  addInsn: number;        // Original `add` word (avoids re-decompressing LZ4 on rate change)
  cmpInsn: number;        // Original `cmp` word
  branchInsn: number;     // Original conditional branch word
  label: string;
}

export interface NxAnalysis {
  header: NsoHeader;
  isRareColorOffset: number | null; // Offset inside `.text`
  sites: NxRerollSite[];
  textSize: number;
  readyToPatch: boolean;
  warnings: string[];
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

// Locate AArch64 IsRareColor(id, pid): XOR fold (`eor w?, w?, w?, lsr #16`) + `cmp wN, #0x10` + `cset w0, lo` + `ret`
export function findAArch64IsRareColor(text: Uint8Array): number | null {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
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
      if ((w & 0xffe0fc00) === 0x4a404000) {
        entryOff = p;
      }
    }
    if (entryOff !== null) {
      // Back up one instruction if `uxth` / `mov` precedes the first `eor`
      if (entryOff >= 4) {
        const prev = view.getUint32(entryOff - 4, true);
        if ((prev & 0xfffffc00) === 0x53003c00 || (prev & 0xfffffc00) === 0x12003c00) {
          entryOff -= 4;
        }
      }
      return entryOff;
    }
  }
  return null;
}

// Find all `bl <isRareOff>` callers and inspect their surrounding reroll loops
function findAArch64RerollSites(text: Uint8Array, isRareOff: number): NxRerollSite[] {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const sites: NxRerollSite[] = [];

  for (let off = 0; off <= text.length - 4; off += 4) {
    const insn = view.getUint32(off, true);
    if (((insn & 0xfc000000) >>> 0) !== 0x94000000) continue; // not `bl`
    let imm26 = insn & 0x03ffffff;
    if (imm26 & 0x02000000) imm26 -= 0x04000000;
    if (off + imm26 * 4 !== isRareOff) continue;

    // Scan forward up to +0x120 bytes for `add wC, wC, #1` + `cmp` + backward `b.<cond>`
    const end = Math.min(text.length - 12, off + 0x120);
    for (let p = off + 4; p <= end; p += 4) {
      const wAdd = view.getUint32(p, true);
      // `add wC, wC, #1`: (w & 0xfffffc00) === 0x11000400 and Rn === Rd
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
      const cond = wBr & 0x0f;

      const isCmpReg = (wCmp & 0xffe0fc1f) === 0x6b00001f;
      const isCmpImm = (wCmp & 0xffc0001f) === 0x7100001f;
      if (!isCmpReg && !isCmpImm) continue;

      const rn = (wCmp >>> 5) & 31;
      const rm = (wCmp >>> 16) & 31;

      if (rn === cReg && (cond === 0x0b || cond === 0x03 || cond === 0x01)) {
        // `cmp wC, wMax/#imm` + `b.lt` (0xB) / `b.lo` (0x3) / `b.ne` (0x1)
        sites.push({
          blOffset: off,
          addOffset: p,
          cmpOffset: p + 4,
          branchOffset: p + 8,
          counterReg: cReg,
          reversedCmp: false,
          addInsn: wAdd,
          cmpInsn: wCmp,
          branchInsn: wBr,
          label: `Boucle PID Switch #${sites.length + 1}`,
        });
        break;
      }
      if (isCmpReg && rm === cReg && (cond === 0x0c || cond === 0x08)) {
        // `cmp wMax, wC` + `b.gt` (0xC) / `b.hi` (0x8)
        sites.push({
          blOffset: off,
          addOffset: p,
          cmpOffset: p + 4,
          branchOffset: p + 8,
          counterReg: cReg,
          reversedCmp: true,
          addInsn: wAdd,
          cmpInsn: wCmp,
          branchInsn: wBr,
          label: `Boucle PID Switch #${sites.length + 1}`,
        });
        break;
      }
    }
  }

  return sites;
}

export function analyzeSwitchNso(nsoBytes: Uint8Array): NxAnalysis {
  const header = parseNsoHeader(nsoBytes);
  const warnings: string[] = [];
  const text = extractNsoTextSegment(nsoBytes, header);

  const isRareColorOffset = findAArch64IsRareColor(text);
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
    };
  }

  const sites = findAArch64RerollSites(text, isRareColorOffset);
  if (sites.length === 0) {
    warnings.push(
      'IsRareColor (< 16) localisé, mais aucune boucle de relances PID compatible n’a été trouvée autour de ses appelants.'
    );
  }

  return {
    header,
    isRareColorOffset,
    sites,
    textSize: text.length,
    readyToPatch: sites.length > 0,
    warnings,
  };
}

// IPS32 encoder (`IPS32` + 4-byte BE offset + 2-byte BE size + payload + `EEOF`)
export function encodeIps32Patch(hunks: PatchHunk[]): Uint8Array {
  const sorted = [...hunks].sort((a, b) => a.offset - b.offset);
  const chunks: Uint8Array[] = [new Uint8Array([0x49, 0x50, 0x53, 0x33, 0x32])]; // "IPS32"

  for (const h of sorted) {
    if (h.offset < 0 || h.offset > 0xffffffff) {
      throw new Error(`Offset IPS32 invalide : 0x${h.offset.toString(16)}`);
    }
    if (h.after.length > 0xffff) {
      throw new Error(`Hunk IPS32 trop grand (${h.after.length} > 65535 o).`);
    }
    if (h.offset === 0x45454f46) {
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
  const lines: string[] = [
    `@nsobid-${buildId}`,
    '',
    `# ShinyForge — Taux 1/${targetDenominator} (${targetDenominator === 1 ? 'relance infinie légale' : `${totalRolls} tirages PID`}, IsRareColor < 16 intact)`,
    '@flag offset_shift 0x100',
    '@enabled',
  ];
  for (const h of hunks) {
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

  for (const site of analysis.sites) {
    if (targetDenominator === 1) {
      const nsoOff = NSO_HEADER_SIZE + site.addOffset;
      hunks.push({
        offset: nsoOff,
        label: `${site.label} : incrément désactivé (1/1 légal)`,
        before: u32le(site.addInsn),
        after: u32le(AARCH64_NOP),
      });
      lines.push({
        offset: nsoOff,
        hex: fmtWordLE(AARCH64_NOP),
        mnemonic: 'nop',
        comment: `${site.label} : relance jusqu'à IsRareColor < 16`,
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

      if (site.reversedCmp) {
        const oldCond = site.branchInsn & 0x0f;
        const newCond = oldCond === 0x0c ? 0x0b : 0x03;
        const newBr = ((site.branchInsn & ~0x0f) | newCond) >>> 0;
        const nsoBrOff = NSO_HEADER_SIZE + site.branchOffset;
        hunks.push({
          offset: nsoBrOff,
          label: `${site.label} : inversion branche (${newCond === 0x0b ? 'b.lt' : 'b.lo'})`,
          before: u32le(site.branchInsn),
          after: u32le(newBr),
        });
        lines.push({
          offset: nsoBrOff,
          hex: fmtWordLE(newBr),
          mnemonic: newCond === 0x0b ? 'b.lt <loop>' : 'b.lo <loop>',
          comment: 'Alignement condition sur cmp wC, #R',
        });
      }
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

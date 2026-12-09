// NDS Plugin: Boundless Black 2 / Swan-CTRMap legal PID reroll counters.
// Supports fast in-place 8-bit counter patching (1/8192..1/32, including native 1/512)
// and guaranteed 1/1 mode via NOPing the 3 loop decrements (`sub r6/r5, #1` -> `nop`) + BLZ in-place recompression.

import type { AsmLine } from '../asm/thumb.ts';
import { UNBOUNDED_ROLLS } from '../constants.ts';
import type { PatchHunk } from '../ips.ts';
import { computeRerollPlan } from '../math.ts';
import {
  blzCompress,
  blzDecompress,
  blzDecompressInPlace,
  computeNdsCrc16,
  findCompStaticEndOffset,
} from '../nds/blz.ts';
import type { NdsRerollSite } from '../nds/patcher.ts';
import { findAllPatterns, parseHexPattern } from './matcher.ts';
import type { NdsPluginContext, NdsPluginPatchOutput, NdsRomPlugin, PluginDetection } from './types.ts';

// Pattern 1: `cmp r3, #2; bne +0x28; mov r6, #N; mov r1, r4; mov r0, r5`
const SIG_PATTERN_1 = parseHexPattern('02 2b 14 d1 ?? 26 21 00 28 00');
// Pattern 2: `lsr r3, r5, #16; eor r3, r5; str r3, [sp, #0x14]; add r6, #(N-2)`
const SIG_PATTERN_2 = parseHexPattern('2b 0c 6b 40 05 93 ?? 36');
// Pattern 3: `mov r5, #N; b -10` (3 fixed bytes — only scanned when Pattern 1 or 2 matched)
const SIG_PATTERN_3 = parseHexPattern('?? 25 f6 e7');

export interface BoundlessSubSite {
  decompOffset: number;
  origHalfword: number; // 0x3e01 (sub r6, #1) or 0x3d01 (sub r5, #1)
  isNopped: boolean;
  label: string;
}

export interface BoundlessBw2Data {
  sites: NdsRerollSite[];
  subSites: BoundlessSubSite[];
}

function findNearbySubSite(
  arm9Dec: Uint8Array,
  start: number,
  end: number,
  targetHw: number,
  label: string
): BoundlessSubSite | null {
  const view = new DataView(arm9Dec.buffer, arm9Dec.byteOffset, arm9Dec.byteLength);
  const lo = Math.max(0, start & ~1);
  const hi = Math.min(arm9Dec.length - 4, end & ~1);
  const cmpHw = targetHw === 0x3e01 ? 0x2e00 : 0x2d00; // cmp r6, #0 or cmp r5, #0
  for (let o = lo; o <= hi; o += 2) {
    const hw = view.getUint16(o, true);
    if (hw !== targetHw && hw !== 0x46c0) continue;
    // Boundless loop tail: `sub r6/r5, #1; mov r4, r0 (0x0004); cmp r6/r5, #0`
    if (view.getUint16(o + 2, true) === 0x0004 && view.getUint16(o + 4, true) === cmpHw) {
      return { decompOffset: o, origHalfword: targetHw, isNopped: hw === 0x46c0, label };
    }
  }
  return null;
}

export function findBoundlessRerollCounters(
  arm9Dec: Uint8Array
): {
  decompOffset: number;
  opcodeByte: number;
  currentImm: number;
  addBias: number;
  label: string;
  subSite: BoundlessSubSite | null;
}[] {
  const found: {
    decompOffset: number;
    opcodeByte: number;
    currentImm: number;
    addBias: number;
    label: string;
    subSite: BoundlessSubSite | null;
  }[] = [];

  for (const off of findAllPatterns(arm9Dec, SIG_PATTERN_1, { step: 2 })) {
    found.push({
      decompOffset: off + 4,
      opcodeByte: 0x26,
      currentImm: arm9Dec[off + 4],
      addBias: 0,
      label: 'Routine PID #1 (mov r6, #N)',
      subSite: findNearbySubSite(arm9Dec, off + 6, off + 0x44, 0x3e01, 'Boucle PID #1 (sub r6, #1)'),
    });
  }

  for (const off of findAllPatterns(arm9Dec, SIG_PATTERN_2, { step: 2 })) {
    found.push({
      decompOffset: off + 6,
      opcodeByte: 0x36,
      currentImm: arm9Dec[off + 6],
      addBias: 2,
      label: 'Routine PID #2 (add r6, #(N-2))',
      subSite: findNearbySubSite(arm9Dec, off + 8, off + 0x4c, 0x3e01, 'Boucle PID #2 (sub r6, #1)'),
    });
  }

  if (found.length > 0) {
    for (const off of findAllPatterns(arm9Dec, SIG_PATTERN_3, { step: 2 })) {
      found.push({
        decompOffset: off,
        opcodeByte: 0x25,
        currentImm: arm9Dec[off],
        addBias: 0,
        label: 'Routine PID #3 (mov r5, #N)',
        subSite: findNearbySubSite(arm9Dec, off - 0x24, off - 2, 0x3d01, 'Boucle PID #3 (sub r5, #1)'),
      });
    }
  }

  return found;
}

function finalizeCompressedBoundlessArm9(
  ctx: NdsPluginContext,
  patchedDec: Uint8Array,
  label: string
): PatchHunk[] {
  if (!ctx.arm9Compressed) {
    return [
      {
        offset: ctx.header.arm9Offset,
        label,
        before: new Uint8Array(ctx.arm9Raw),
        after: patchedDec,
      },
    ];
  }
  if (!ctx.headerBytes || ctx.headerBytes.length < 0x200) {
    throw new Error('En-tête NDS manquant pour la recompression BLZ de Boundless Black 2.');
  }

  const recomp = blzCompress(patchedDec, 0x4000);
  if (recomp.length > ctx.arm9Raw.length) {
    throw new Error(`ARM9 Boundless recompressé BLZ trop grand (${recomp.length} > ${ctx.arm9Raw.length} octets).`);
  }
  const mp = findCompStaticEndOffset(recomp);
  if (!mp) {
    throw new Error('NitroSDK moduleParams introuvable dans ARM9 Boundless recompressé.');
  }
  const newCompEnd = (ctx.header.arm9RamAddr + recomp.length) >>> 0;
  new DataView(recomp.buffer, recomp.byteOffset, recomp.byteLength).setUint32(mp.fieldOffset, newCompEnd, true);

  const roundTrip = blzDecompressInPlace(recomp);
  if (roundTrip.length !== patchedDec.length) {
    throw new Error(`Échec vérification BLZ round-trip (${roundTrip.length} != ${patchedDec.length}).`);
  }
  for (let i = 0; i < patchedDec.length; i++) {
    if (i >= mp.fieldOffset && i < mp.fieldOffset + 4) continue;
    if (roundTrip[i] !== patchedDec[i]) {
      throw new Error(`Échec vérification BLZ round-trip à l'offset 0x${i.toString(16)}.`);
    }
  }

  const patchedHeader = new Uint8Array(ctx.headerBytes.subarray(0, 0x200));
  const hView = new DataView(patchedHeader.buffer);
  hView.setUint32(0x2c, recomp.length, true);
  hView.setUint16(0x15e, computeNdsCrc16(patchedHeader, 0, 0x15e), true);

  const arm9Slot = new Uint8Array(ctx.arm9Raw.length);
  arm9Slot.set(recomp, 0);

  return [
    {
      offset: 0x2c,
      label: 'En-tête NDS : taille ARM9 recompressée BLZ',
      before: ctx.headerBytes.slice(0x2c, 0x30),
      after: patchedHeader.slice(0x2c, 0x30),
    },
    {
      offset: 0x15e,
      label: 'En-tête NDS : checksum CRC-16 Modbus',
      before: ctx.headerBytes.slice(0x15e, 0x160),
      after: patchedHeader.slice(0x15e, 0x160),
    },
    {
      offset: ctx.header.arm9Offset,
      label: `${label} (${recomp.length} o BLZ)`,
      before: new Uint8Array(ctx.arm9Raw),
      after: arm9Slot,
    },
  ];
}

export const ndsBoundlessBw2Plugin: NdsRomPlugin<BoundlessBw2Data> = {
  id: 'nds-boundless-bw2',
  name: 'Boundless Black 2 / Swan-CTRMap (G5)',
  platform: 'nds',
  priority: 100,

  detect(ctx: NdsPluginContext): PluginDetection<BoundlessBw2Data> | null {
    const rawSites = findBoundlessRerollCounters(ctx.arm9Dec);
    if (rawSites.length === 0) return null;

    const warnings: string[] = [];
    const sites: NdsRerollSite[] = [];
    const subSites: BoundlessSubSite[] = rawSites
      .map((s) => s.subSite)
      .filter((s): s is BoundlessSubSite => s !== null);

    if (ctx.arm9Compressed) {
      const tracked = new Set(rawSites.map((s) => s.decompOffset));
      const mapped = blzDecompress(ctx.arm9Raw, tracked);
      for (const s of rawSites) {
        const compOff = mapped.literalMap.get(s.decompOffset);
        if (compOff !== undefined && !mapped.referenced.has(s.decompOffset)) {
          sites.push({
            decompOffset: s.decompOffset,
            opcodeByte: s.opcodeByte,
            currentImm: s.currentImm,
            addBias: s.addBias,
            label: s.label,
            compOffset: compOff,
            romOffset: ctx.header.arm9Offset + compOff,
          });
        } else {
          warnings.push(`Compteur 0x${s.decompOffset.toString(16)} compressé par référence BLZ.`);
        }
      }
    } else {
      for (const s of rawSites) {
        sites.push({
          decompOffset: s.decompOffset,
          opcodeByte: s.opcodeByte,
          currentImm: s.currentImm,
          addBias: s.addBias,
          label: s.label,
          compOffset: s.decompOffset,
          romOffset: ctx.header.arm9Offset + s.decompOffset,
        });
      }
    }

    if (sites.length === 0) return null;

    const alreadyGuaranteed = subSites.length > 0 && subSites.every((s) => s.isNopped);
    const nativeRolls = sites[0].currentImm + sites[0].addBias + 1;
    const rateDesc = alreadyGuaranteed
      ? '1/1 garanti actif'
      : `taux actuel ~1/${Math.round(8192 / nativeRolls)}`;

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: false, // Safely re-patchable to any rate (1/8192..1/32 or 1/1)
      summary: `${sites.length} compteur(s) PID Swan/CTRMap (${rateDesc})`,
      warnings: warnings.length > 0 ? warnings : undefined,
      data: { sites, subSites },
    };
  },

  patch(
    ctx: NdsPluginContext,
    detection: PluginDetection<BoundlessBw2Data>,
    targetDenominator: number
  ): NdsPluginPatchOutput {
    const { sites, subSites } = detection.data;
    const plan = computeRerollPlan(targetDenominator, 8192);
    const wantGuaranteed = plan.extraRolls === UNBOUNDED_ROLLS;
    const hasNoppedSub = subSites.some((s) => s.isNopped);

    // 1. Guaranteed 1/1 mode: NOP the 3 `sub r6/r5, #1` instructions + BLZ recompress in-place
    if (wantGuaranteed) {
      if (subSites.length !== sites.length) {
        throw new Error(
          'Mode 1/1 indisponible : boucles de décrémentation Swan/CTRMap incomplètes sur cette révision.'
        );
      }
      const patchedDec = new Uint8Array(ctx.arm9Dec);
      const view = new DataView(patchedDec.buffer);
      const lines: AsmLine[] = [];

      for (const site of sites) {
        // Ensure initial counter is non-zero so `cmp r6/r5, #0` never exits early
        const safeImm = Math.max(1, site.currentImm);
        patchedDec[site.decompOffset] = safeImm;
      }
      for (const sub of subSites) {
        view.setUint16(sub.decompOffset, 0x46c0, true); // nop (keeps r6/r5 > 0 until isShiny < 8)
        lines.push({
          offset: ctx.header.arm9RamAddr + sub.decompOffset,
          hex: 'c0 46',
          mnemonic: 'nop',
          comment: `${sub.label} désactivé -> 1/1 garanti (isShiny < 8 et shiny-locks intacts)`,
        });
      }

      const hunks = finalizeCompressedBoundlessArm9(ctx, patchedDec, 'Boundless Black 2 — 1/1 garanti (3× nop)');
      return { hunks, stub: { bytes: new Uint8Array(0), lines }, plan };
    }

    // 2. Finite rates: 8-bit immediate supports up to 255 extra rolls (~1/32.5, allow 1/32 clamped to 255)
    const effectiveExtraRolls =
      plan.extraRolls > 255 && targetDenominator === 32 ? 255 : plan.extraRolls;
    if (effectiveExtraRolls > 255) {
      throw new Error(
        'Boundless Black 2 supporte tous les taux de 1/8192 à 1/32 (ex. 1/512, 1/100, 1/50, 1/32) ainsi que le mode 1/1 garanti.'
      );
    }

    // If ROM was previously patched to 1/1 (nopped subs), restore subs + set finite counters via BLZ
    if (hasNoppedSub) {
      const patchedDec = new Uint8Array(ctx.arm9Dec);
      const view = new DataView(patchedDec.buffer);
      const lines: AsmLine[] = [];
      for (const sub of subSites) {
        view.setUint16(sub.decompOffset, sub.origHalfword, true);
      }
      for (const site of sites) {
        const newImm = Math.max(0, effectiveExtraRolls - site.addBias);
        patchedDec[site.decompOffset] = newImm;
        const mnem =
          site.opcodeByte === 0x36
            ? `add r6, #${newImm}`
            : site.opcodeByte === 0x26
              ? `mov r6, #${newImm}`
              : `mov r5, #${newImm}`;
        lines.push({
          offset: ctx.header.arm9RamAddr + site.decompOffset,
          hex: `${newImm.toString(16).padStart(2, '0')} ${site.opcodeByte.toString(16).padStart(2, '0')}`,
          mnemonic: mnem,
          comment: `${effectiveExtraRolls} relances (isShiny < 8 intact)`,
        });
      }
      const hunks = finalizeCompressedBoundlessArm9(
        ctx,
        patchedDec,
        `Boundless Black 2 — restauration ${effectiveExtraRolls} relances`
      );
      return { hunks, stub: { bytes: new Uint8Array(0), lines }, plan };
    }

    // 3. Fast in-place 3-byte counter patch (no BLZ recompression needed)
    const patchedArm9 = new Uint8Array(ctx.arm9Raw);
    const hunks: PatchHunk[] = [];
    const lines: AsmLine[] = [];
    let expectedDiffs = 0;

    for (const site of sites) {
      const newImm = Math.max(0, effectiveExtraRolls - site.addBias);
      const before = new Uint8Array([ctx.arm9Raw[site.compOffset]]);
      const after = new Uint8Array([newImm]);
      if (before[0] !== after[0]) expectedDiffs++;
      patchedArm9[site.compOffset] = newImm;

      hunks.push({
        offset: site.romOffset,
        label: `${site.label} (arm9 décomp. 0x${site.decompOffset.toString(16).toUpperCase()})`,
        before,
        after,
      });

      const mnem =
        site.opcodeByte === 0x36
          ? `add r6, #${newImm}`
          : site.opcodeByte === 0x26
            ? `mov r6, #${newImm}`
            : `mov r5, #${newImm}`;
      lines.push({
        offset: site.romOffset,
        hex: `${newImm.toString(16).padStart(2, '0')} ${site.opcodeByte.toString(16).padStart(2, '0')}`,
        mnemonic: mnem,
        comment: `${effectiveExtraRolls} relances (${effectiveExtraRolls + 1} tirages PID, isShiny < 8 intact)`,
      });
    }

    if (ctx.arm9Compressed) {
      const origDec = blzDecompress(ctx.arm9Raw).data;
      const newDec = blzDecompress(patchedArm9).data;
      let diffCount = 0;
      for (let i = 0; i < origDec.length; i++) {
        if (origDec[i] !== newDec[i]) diffCount++;
      }
      if (diffCount !== expectedDiffs) {
        throw new Error(`Échec vérification BLZ round-trip (${diffCount} != ${expectedDiffs} octets modifiés).`);
      }
    }

    return {
      hunks,
      stub: { bytes: new Uint8Array(0), lines },
      plan,
    };
  },
};

// NDS Plugin: Boundless Black 2 / Swan-CTRMap in-place legal PID reroll counters.
// Migrated from src/core/nds/patcher.ts into the declarative signature plugin registry.

import type { AsmLine } from '../asm/thumb.ts';
import type { PatchHunk } from '../ips.ts';
import { computeRerollPlan } from '../math.ts';
import { blzDecompress } from '../nds/blz.ts';
import type { NdsRerollSite } from '../nds/patcher.ts';
import { findAllPatterns, parseHexPattern } from './matcher.ts';
import type { NdsPluginContext, NdsPluginPatchOutput, NdsRomPlugin, PluginDetection } from './types.ts';

// Pattern 1: `cmp r3, #2; bne +0x28; mov r6, #N; mov r1, r4; mov r0, r5`
const SIG_PATTERN_1 = parseHexPattern('02 2b 14 d1 ?? 26 21 00 28 00');
// Pattern 2: `lsr r3, r5, #16; eor r3, r5; str r3, [sp, #0x14]; add r6, #(N-2)`
const SIG_PATTERN_2 = parseHexPattern('2b 0c 6b 40 05 93 ?? 36');
// Pattern 3: `mov r5, #N; b -10` (3 fixed bytes — only scanned when Pattern 1 or 2 matched)
const SIG_PATTERN_3 = parseHexPattern('?? 25 f6 e7');

export interface BoundlessBw2Data {
  sites: NdsRerollSite[];
}

export function findBoundlessRerollCounters(
  arm9Dec: Uint8Array
): { decompOffset: number; opcodeByte: number; currentImm: number; addBias: number; label: string }[] {
  const found: { decompOffset: number; opcodeByte: number; currentImm: number; addBias: number; label: string }[] = [];

  for (const off of findAllPatterns(arm9Dec, SIG_PATTERN_1, { step: 2 })) {
    found.push({
      decompOffset: off + 4,
      opcodeByte: 0x26,
      currentImm: arm9Dec[off + 4],
      addBias: 0,
      label: 'Routine PID #1 (mov r6, #N)',
    });
  }

  for (const off of findAllPatterns(arm9Dec, SIG_PATTERN_2, { step: 2 })) {
    found.push({
      decompOffset: off + 6,
      opcodeByte: 0x36,
      currentImm: arm9Dec[off + 6],
      addBias: 2,
      label: 'Routine PID #2 (add r6, #(N-2))',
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
      });
    }
  }

  return found;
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

    if (ctx.arm9Compressed) {
      const tracked = new Set(rawSites.map((s) => s.decompOffset));
      const mapped = blzDecompress(ctx.arm9Raw, tracked);
      for (const s of rawSites) {
        const compOff = mapped.literalMap.get(s.decompOffset);
        if (compOff !== undefined && !mapped.referenced.has(s.decompOffset)) {
          sites.push({
            ...s,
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
          ...s,
          compOffset: s.decompOffset,
          romOffset: ctx.header.arm9Offset + s.decompOffset,
        });
      }
    }

    if (sites.length === 0) return null;

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: false, // In-place counters are safely re-patchable to any rate
      summary: `${sites.length} compteur(s) PID Swan/CTRMap en place`,
      warnings: warnings.length > 0 ? warnings : undefined,
      data: { sites },
    };
  },

  patch(
    ctx: NdsPluginContext,
    detection: PluginDetection<BoundlessBw2Data>,
    targetDenominator: number
  ): NdsPluginPatchOutput {
    const { sites } = detection.data;
    const plan = computeRerollPlan(targetDenominator, 8192);
    if (plan.extraRolls > 255) {
      throw new Error(
        'Les compteurs 8-bit en place sur cette ROM NDS supportent au maximum 255 relances (taux max ~1/32).'
      );
    }

    const patchedArm9 = new Uint8Array(ctx.arm9Raw);
    const hunks: PatchHunk[] = [];
    const lines: AsmLine[] = [];

    for (const site of sites) {
      const newImm = Math.max(0, plan.extraRolls - site.addBias);
      const before = new Uint8Array([ctx.arm9Raw[site.compOffset]]);
      const after = new Uint8Array([newImm]);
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
        comment: `${plan.extraRolls} relances (${plan.totalRolls} tirages PID, isShiny < 8 intact)`,
      });
    }

    if (ctx.arm9Compressed) {
      const origDec = blzDecompress(ctx.arm9Raw).data;
      const newDec = blzDecompress(patchedArm9).data;
      let diffCount = 0;
      for (let i = 0; i < origDec.length; i++) {
        if (origDec[i] !== newDec[i]) diffCount++;
      }
      if (diffCount !== sites.length) {
        throw new Error(`Échec vérification BLZ round-trip (${diffCount} octets modifiés).`);
      }
    }

    return {
      hunks,
      stub: { bytes: new Uint8Array(0), lines },
      plan,
    };
  },
};

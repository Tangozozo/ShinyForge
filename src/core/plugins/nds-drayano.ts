// NDS Plugin: Drayano hacks (Renegade Platinum, Sacred Gold / Storm Silver, Blaze Black 2 / Volt White 2).
// Detects non-vanilla isShiny thresholds (e.g. Drayano's optional 1/512 patch `cmp r0, #0x80`),
// restores legal `< 8`, and delegates PID reroll injection to the official G4/G5 hook.

import { findPattern, parseHexPattern } from './matcher.ts';
import type { NdsPluginContext, NdsRomPlugin, PluginDetection } from './types.ts';

// Gen 4 isShiny with modified threshold: `cmp r0, #N; bcs +2; mov r0, #1; b +2; mov r0, #0; lsl r0, #24; lsr r0, #24; bx lr`
const SIG_IS_SHINY_G4_MOD = parseHexPattern('?? 28 01 d2 01 20 00 e0 00 20 00 06 00 0e 70 47');
// Gen 5 isShiny with modified threshold: `cmp r0, #N; bcs +2; mov r0, #1; bx lr; mov r0, #0; bx lr`
const SIG_IS_SHINY_G5_MOD = parseHexPattern('?? 28 01 d2 01 20 70 47 00 20 70 47');

const DRAYANO_FAMILIES = new Set(['CPU', 'IPK', 'IPG', 'IRE', 'IRD', 'IRB', 'IRA']);

export interface DrayanoModData {
  gen: 4 | 5;
  isShinyOffset: number;
  currentThreshold: number;
}

export function findModifiedIsShinyThreshold(
  arm9Dec: Uint8Array
): { gen: 4 | 5; offset: number; threshold: number } | null {
  const g5 = findPattern(arm9Dec, SIG_IS_SHINY_G5_MOD, { step: 2 });
  if (g5 !== null && arm9Dec[g5] !== 0x08) {
    return { gen: 5, offset: g5, threshold: arm9Dec[g5] };
  }
  const g4 = findPattern(arm9Dec, SIG_IS_SHINY_G4_MOD, { step: 2 });
  if (g4 !== null && arm9Dec[g4] !== 0x08) {
    return { gen: 4, offset: g4, threshold: arm9Dec[g4] };
  }
  return null;
}

// Note: Drayano ROMs with vanilla `< 8` already work seamlessly via official G4/G5 hooks.
// This plugin triggers specifically when a Drayano ROM has a modified `isShiny` threshold (e.g. 1/512 = < 0x80)
// so ShinyForge can flag it and restore `< 8` before injecting legal rerolls.
export const ndsDrayanoPlugin: NdsRomPlugin<DrayanoModData> = {
  id: 'nds-drayano',
  name: 'Drayano Hack (Renegade Pl / Sacred Gold / Blaze Black 2)',
  platform: 'nds',
  priority: 90,

  detect(ctx: NdsPluginContext): PluginDetection<DrayanoModData> | null {
    const family = ctx.header.gameCode.slice(0, 3);
    if (!DRAYANO_FAMILIES.has(family)) return null;

    const mod = findModifiedIsShinyThreshold(ctx.arm9Dec);
    if (!mod) return null;

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: false,
      summary: `Seuil isShiny modifié détecté (< ${mod.threshold}) — restauration < 8 légal + relances PID`,
      warnings: [
        `Patch shiny non-légal détecté (cmp r0, #${mod.threshold} au lieu de #8, ex. patch 1/512 Drayano). ShinyForge restaurera automatiquement cmp r0, #8 pour garantir 100 % de légalité PKHeX.`,
      ],
      data: {
        gen: mod.gen,
        isShinyOffset: mod.offset,
        currentThreshold: mod.threshold,
      },
    };
  },
};

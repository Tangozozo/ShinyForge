// GBA Plugin: pokeemerald-decomp / pokeemerald-expansion (modern GCC builds).
// Matches wildcard Thumb OTID assembly patterns emitted by modern arm-none-eabi-gcc.

import { findPattern, matchesAt, parseHexPattern } from './matcher.ts';
import type { GbaHookPluginData } from './gba-cfru.ts';
import type { GbaPluginContext, GbaRomPlugin, PluginDetection } from './types.ts';

// Modern GCC pokeemerald-decomp OT_ID_PLAYER_ID byte-assembly with wildcard base/temp registers
const POKEEMERALD_GCC_OTID_SIG = parseHexPattern(
  '?? 7a ?? 7a ?? 02 ?? 43 ?? 7b ?? 04 ?? 43 ?? 7b ?? 06 ?? 43 06 ??'
);

const SHINYFORGE_LONG_JUMP = parseHexPattern('00 4b 18 47');

export const gbaPokeemeraldPlugin: GbaRomPlugin<GbaHookPluginData> = {
  id: 'gba-pokeemerald',
  name: 'pokeemerald-decomp (GCC)',
  platform: 'gba',
  priority: 80,

  detect(ctx: GbaPluginContext): PluginDetection<GbaHookPluginData> | null {
    if (ctx.randomOffset === null || ctx.freeSpaceOffset === null) return null;

    const hookOffset = findPattern(ctx.bytes, POKEEMERALD_GCC_OTID_SIG, { start: 0x200, step: 2 });
    if (hookOffset === null) return null;

    // Validate trailing `str rX, [sp, #0x18]` (hi byte 0x90..0x97)
    const strHi = ctx.bytes[hookOffset + 21];
    if (strHi < 0x90 || strHi > 0x97) return null;

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: matchesAt(ctx.bytes, hookOffset, SHINYFORGE_LONG_JUMP),
      summary: `CreateBoxMon GCC @ 0x${hookOffset.toString(16).toUpperCase()}`,
      warnings: [
        'Build pokeemerald-decomp détecté (compilateur GCC) : vérifie la stabilité en émulateur si CreateBoxMon a été fortement modifié.',
      ],
      data: {
        randomOffset: ctx.randomOffset,
        hookOffset,
        returnOffset: hookOffset + POKEEMERALD_GCC_OTID_SIG.length,
        freeSpaceOffset: ctx.freeSpaceOffset,
        variant: 'pokeemerald-decomp GCC',
      },
    };
  },
};

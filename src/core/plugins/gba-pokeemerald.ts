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

    // Fail-closed register contract check: decode all 4 `ldrb Rd,[Rb,#0xA..#0xD]` and trailing `str rOut,[sp,#imm]`
    const view = new DataView(ctx.bytes.buffer, ctx.bytes.byteOffset, ctx.bytes.byteLength);
    const l0 = view.getUint16(hookOffset + 0, true);
    const l1 = view.getUint16(hookOffset + 2, true);
    const l2 = view.getUint16(hookOffset + 8, true);
    const l3 = view.getUint16(hookOffset + 14, true);
    const str = view.getUint16(hookOffset + 20, true);

    const isLdrb = (hw: number, imm5: number) => ((hw >>> 11) & 0x1f) === 0x0f && ((hw >>> 6) & 0x1f) === imm5;
    if (!isLdrb(l0, 0x0a) || !isLdrb(l1, 0x0b) || !isLdrb(l2, 0x0c) || !isLdrb(l3, 0x0d)) {
      return null;
    }

    const rBase = (l0 >>> 3) & 7;
    if (((l1 >>> 3) & 7) !== rBase || ((l2 >>> 3) & 7) !== rBase || ((l3 >>> 3) & 7) !== rBase) {
      return null;
    }
    if ((str & 0xf800) !== 0x9000) return null; // must be `str rOut, [sp, #imm8*4]`
    const rOut = (str >>> 8) & 7;
    const otIdSpOffset = (str & 0xff) * 4;

    // Fail-closed: reject rBase in {r0, r4, r7} (clobbered by stub byte-load or reserved for boxMon)
    // and reject unexpected accumulator/stack-slot layouts.
    if (rBase === 0 || rBase === 4 || rBase === 7 || (l0 & 7) !== rOut || otIdSpOffset !== 0x18) {
      return null;
    }

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: matchesAt(ctx.bytes, hookOffset, SHINYFORGE_LONG_JUMP),
      summary: `CreateBoxMon GCC @ 0x${hookOffset.toString(16).toUpperCase()} (rBase=r${rBase}, rOut=r${rOut})`,
      warnings: [
        `Build pokeemerald-decomp (expérimental) : registres décodés rBase=r${rBase}, rOut=r${rOut}, sp+0x18. Vérifie en émulateur si CreateBoxMon a été modifié.`,
      ],
      data: {
        randomOffset: ctx.randomOffset,
        hookOffset,
        returnOffset: hookOffset + POKEEMERALD_GCC_OTID_SIG.length,
        freeSpaceOffset: ctx.freeSpaceOffset,
        variant: 'pokeemerald-decomp GCC',
        rBase,
        rOut,
        otIdSpOffset,
      },
    };
  },
};

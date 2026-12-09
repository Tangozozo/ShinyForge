// GBA Plugin: CFRU (Complete FireRed Upgrade — Pokémon Unbound, Radical Red, etc.).
// Detects GCC-compiled CreateBoxMon / expanded 32 MB FireRed ROMs and flags >16 MB IPS limits.

import { GBA_STUB_SIZE } from '../asm/thumb.ts';
import { findPattern, matchesAt, parseHexPattern } from './matcher.ts';
import type { GbaPluginContext, GbaRomPlugin, PluginDetection } from './types.ts';

// CFRU / FireRed GCC OT_ID_PLAYER_ID byte-load variant
const CFRU_OTID_GCC_SIG = parseHexPattern(
  '90 7a d1 7a 09 02 08 43 11 7b 09 04 08 43 51 7b 09 06 08 43 06 90'
);

// Vanilla FireRed CreateBoxMon OTID signature (kept intact in some CFRU builds)
const FIRERED_OTID_SIG = parseHexPattern(
  '91 7a d0 7a 00 02 01 43 10 7b 00 04 01 43 50 7b 00 06 01 43 06 91'
);

// ShinyForge Thumb long-jump prefix (`ldr r3, [pc, #0]; bx r3`) for idempotence check
const SHINYFORGE_LONG_JUMP = parseHexPattern('00 4b 18 47');

export interface GbaHookPluginData {
  randomOffset: number;
  hookOffset: number;
  returnOffset: number;
  freeSpaceOffset: number;
  variant: string;
  rBase?: number;
  rOut?: number;
  otIdSpOffset?: number;
}

function isLikelyCfru(ctx: GbaPluginContext): boolean {
  const title = ctx.header.title.toUpperCase();
  const isExpandedFireRed = ctx.header.gameCode.startsWith('BPR') && ctx.bytes.length > 16 * 1024 * 1024;
  return (
    isExpandedFireRed ||
    title.includes('UNBOUND') ||
    title.includes('RADICAL') ||
    title.includes('CFRU') ||
    title.includes('DPE')
  );
}

export const gbaCfruPlugin: GbaRomPlugin<GbaHookPluginData> = {
  id: 'gba-cfru',
  name: 'CFRU (Unbound / Radical Red)',
  platform: 'gba',
  priority: 100,

  detect(ctx: GbaPluginContext): PluginDetection<GbaHookPluginData> | null {
    if (!isLikelyCfru(ctx) || ctx.randomOffset === null || ctx.freeSpaceOffset === null) return null;

    let hookOffset = findPattern(ctx.bytes, CFRU_OTID_GCC_SIG, { start: 0x200, step: 2 });
    let sigLen = CFRU_OTID_GCC_SIG.length;
    let variant = 'CFRU GCC CreateBoxMon';

    if (hookOffset === null) {
      hookOffset = findPattern(ctx.bytes, FIRERED_OTID_SIG, { start: 0x200, step: 2 });
      sigLen = FIRERED_OTID_SIG.length;
      variant = 'CFRU FireRed CreateBoxMon (ROM 32 Mo)';
    }
    if (hookOffset === null) return null;

    const warnings =
      ctx.freeSpaceOffset + GBA_STUB_SIZE > 0xffffff
        ? ['ROM GBA > 16 Mo (CFRU) : export ROM .gba et patch .bps actifs (.ips limité à 16 Mo).']
        : undefined;

    return {
      pluginId: this.id,
      pluginName: this.name,
      alreadyPatched: matchesAt(ctx.bytes, hookOffset, SHINYFORGE_LONG_JUMP),
      summary: `${variant} @ 0x${hookOffset.toString(16).toUpperCase()}`,
      warnings,
      data: {
        randomOffset: ctx.randomOffset,
        hookOffset,
        returnOffset: hookOffset + sigLen,
        freeSpaceOffset: ctx.freeSpaceOffset,
        variant,
        rBase: 2,
        rOut: variant.includes('GCC') ? 0 : 1,
        otIdSpOffset: 0x18,
      },
    };
  },
};

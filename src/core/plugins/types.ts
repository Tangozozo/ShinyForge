// Declarative ROM-hack plugin contracts for GBA and NDS patchers.

import type { AssembledStub } from '../asm/thumb.ts';
import type { PatchHunk } from '../ips.ts';
import type { RerollPlan } from '../math.ts';
import type { GbaHeader } from '../gba/patcher.ts';
import type { NdsHeader } from '../nds/patcher.ts';

export type PluginPlatform = 'gba' | 'nds';

export interface PluginDetection<T = unknown> {
  pluginId: string;
  pluginName: string;
  alreadyPatched: boolean;
  summary: string;
  warnings?: string[];
  data: T;
}

export interface GbaPluginContext {
  bytes: Uint8Array;
  header: GbaHeader;
  randomOffset: number | null;
  freeSpaceOffset: number | null;
}

export interface GbaRomPlugin<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly platform: 'gba';
  readonly priority: number;
  detect(ctx: GbaPluginContext): PluginDetection<T> | null;
}

export interface NdsPluginContext {
  header: NdsHeader;
  headerBytes?: Uint8Array;
  arm9Raw: Uint8Array;
  arm9Dec: Uint8Array;
  arm9Compressed: boolean;
}

export interface NdsPluginPatchOutput {
  hunks: PatchHunk[];
  stub: AssembledStub;
  plan: RerollPlan;
}

export interface NdsRomPlugin<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly platform: 'nds';
  readonly priority: number;
  detect(ctx: NdsPluginContext): PluginDetection<T> | null;
  patch?(ctx: NdsPluginContext, detection: PluginDetection<T>, targetDenominator: number): NdsPluginPatchOutput;
}

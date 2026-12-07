// Central declarative registry of ROM-hack signature plugins, ordered by priority.

import { gbaCfruPlugin, type GbaHookPluginData } from './gba-cfru.ts';
import { gbaPokeemeraldPlugin } from './gba-pokeemerald.ts';
import { ndsBoundlessBw2Plugin, type BoundlessBw2Data } from './nds-boundless-bw2.ts';
import { ndsDrayanoPlugin, type DrayanoModData } from './nds-drayano.ts';
import type {
  GbaPluginContext,
  GbaRomPlugin,
  NdsPluginContext,
  NdsRomPlugin,
  PluginDetection,
} from './types.ts';

export type AnyGbaPlugin = GbaRomPlugin<GbaHookPluginData>;
export type AnyNdsPlugin = NdsRomPlugin<BoundlessBw2Data> | NdsRomPlugin<DrayanoModData>;

const GBA_PLUGINS: readonly AnyGbaPlugin[] = [gbaCfruPlugin, gbaPokeemeraldPlugin].sort(
  (a, b) => b.priority - a.priority
);

const NDS_PLUGINS: readonly AnyNdsPlugin[] = [ndsBoundlessBw2Plugin, ndsDrayanoPlugin].sort(
  (a, b) => b.priority - a.priority
);

export function listGbaPlugins(): readonly AnyGbaPlugin[] {
  return GBA_PLUGINS;
}

export function listNdsPlugins(): readonly AnyNdsPlugin[] {
  return NDS_PLUGINS;
}

export function detectGbaPlugin(
  ctx: GbaPluginContext
): { plugin: AnyGbaPlugin; detection: PluginDetection<GbaHookPluginData> } | null {
  for (const plugin of GBA_PLUGINS) {
    const detection = plugin.detect(ctx);
    if (detection) return { plugin, detection };
  }
  return null;
}

export function detectNdsPlugin(
  ctx: NdsPluginContext
): { plugin: AnyNdsPlugin; detection: PluginDetection<BoundlessBw2Data | DrayanoModData> } | null {
  for (const plugin of NDS_PLUGINS) {
    const detection = plugin.detect(ctx);
    if (detection) return { plugin, detection };
  }
  return null;
}

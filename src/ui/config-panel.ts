// Config & Randomizer form controller extracted from src/main.ts for modularity and unit testing.

import {
  decodeSettingsString,
  matchRandomizerPreset,
  QUICK_PROFILES,
  RANDOMIZER_PRESETS,
  type QuickProfileId,
  type RandomizerConfig,
  type RandomizerPresetId,
  type StarterMode,
  type TrainerMode,
  type WildMode,
} from '../core/randomizer/types.ts';

export interface ConfigPanelElements {
  denomInput: { value: string };
  randoSeedInput: { value: string };
  chkRandoTradeEvo: { checked: boolean };
  numRandoCatch: { value: string };
  selRandoStarters: { value: string };
  selRandoWilds: { value: string };
  chkRandoNoLeg: { checked: boolean };
  selRandoTrainers: { value: string };
  numRandoBoost: { value: string };
  chkRandoAbilities: { checked: boolean };
  chkRandoStats: { checked: boolean };
  chkRandoTypes: { checked: boolean };
  chkRandoEvos: { checked: boolean };
}

export function readRandomizerConfigFromUi(els: ConfigPanelElements): RandomizerConfig {
  return {
    seed: els.randoSeedInput.value.trim() || 'SHINY-2026',
    removeTradeEvos: els.chkRandoTradeEvo.checked,
    minCatchRate: Math.max(0, Math.min(255, Math.round(Number(els.numRandoCatch.value) || 0))),
    starters: (els.selRandoStarters.value as StarterMode) || 'off',
    wilds: (els.selRandoWilds.value as WildMode) || 'off',
    noLegendariesInWilds: els.chkRandoNoLeg.checked,
    trainers: (els.selRandoTrainers.value as TrainerMode) || 'off',
    trainerLevelBoostPct: Math.max(0, Math.min(50, Math.round(Number(els.numRandoBoost.value) || 0))),
    randomizeAbilities: els.chkRandoAbilities.checked,
    banBrokenAbilities: true,
    shuffleBaseStats: els.chkRandoStats.checked,
    randomizeTypes: els.chkRandoTypes.checked,
    randomizeEvolutions: els.chkRandoEvos.checked,
  };
}

export function applyRandomizerConfigToUi(
  els: ConfigPanelElements,
  cfg: Omit<RandomizerConfig, 'seed'>,
  seed?: string
): void {
  if (seed !== undefined) els.randoSeedInput.value = seed;
  els.chkRandoTradeEvo.checked = cfg.removeTradeEvos;
  els.numRandoCatch.value = String(cfg.minCatchRate);
  els.selRandoStarters.value = cfg.starters;
  els.selRandoWilds.value = cfg.wilds;
  els.chkRandoNoLeg.checked = cfg.noLegendariesInWilds;
  els.selRandoTrainers.value = cfg.trainers;
  els.numRandoBoost.value = String(cfg.trainerLevelBoostPct);
  els.chkRandoAbilities.checked = cfg.randomizeAbilities;
  els.chkRandoStats.checked = cfg.shuffleBaseStats;
  els.chkRandoTypes.checked = cfg.randomizeTypes;
  els.chkRandoEvos.checked = cfg.randomizeEvolutions;
}

export function applyRandomizerPresetToUi(
  els: ConfigPanelElements,
  presetId: Exclude<RandomizerPresetId, 'custom'>
): void {
  applyRandomizerConfigToUi(els, RANDOMIZER_PRESETS[presetId]);
}

export function applyImportedSettingsToUi(
  els: ConfigPanelElements,
  raw: string
): { denom: number; seed: string } {
  const trimmed = raw.trim();
  const hashIdx = trimmed.indexOf('#cfg=');
  const code = hashIdx >= 0 ? decodeURIComponent(trimmed.slice(hashIdx + 5)) : trimmed;
  const { denom, config } = decodeSettingsString(code);
  els.denomInput.value = String(denom);
  applyRandomizerConfigToUi(els, config, config.seed);
  return { denom, seed: config.seed };
}

export function resolveActiveQuickProfile(
  clampedDenom: number,
  maxDenom: number,
  randoCfg: RandomizerConfig
): QuickProfileId | null {
  const activeRando = matchRandomizerPreset(randoCfg);
  for (const p of QUICK_PROFILES) {
    const expectedDenom = p.denom === 'vanilla' ? maxDenom : p.denom;
    if (clampedDenom === expectedDenom && activeRando === p.randoPreset) {
      return p.id;
    }
  }
  return null;
}

export function resetConfigPanelToDefaults(els: ConfigPanelElements, defaultDenom = 100): void {
  els.denomInput.value = String(defaultDenom);
  applyRandomizerConfigToUi(els, RANDOMIZER_PRESETS.off, 'SHINY-2026');
}

// Deterministic bounded Undo/Redo stack storing canonical SF4:v1 config snapshots.
export class ConfigHistory {
  private readonly stack: string[] = [];
  private cursor = -1;
  private readonly maxEntries: number;

  constructor(maxEntries = 30) {
    this.maxEntries = Math.max(2, maxEntries);
  }

  record(snapshot: string): void {
    if (this.cursor >= 0 && this.stack[this.cursor] === snapshot) return;
    this.stack.splice(this.cursor + 1);
    this.stack.push(snapshot);
    if (this.stack.length > this.maxEntries) {
      this.stack.shift();
    }
    this.cursor = this.stack.length - 1;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor >= 0 && this.cursor < this.stack.length - 1;
  }

  undo(): string | null {
    if (!this.canUndo()) return null;
    this.cursor--;
    return this.stack[this.cursor];
  }

  redo(): string | null {
    if (!this.canRedo()) return null;
    this.cursor++;
    return this.stack[this.cursor];
  }
}

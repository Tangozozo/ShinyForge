// Shared Randomizer & QoL configuration types and 1-click presets (v3.0).

export type RandomizerPresetId = 'off' | 'qol' | 'nuzlocke' | 'chaos' | 'ironmon' | 'custom';

export type WildMode = 'off' | 'random' | 'similar-bst';
export type TrainerMode = 'off' | 'random' | 'similar-bst';
export type StarterMode = 'off' | 'random' | 'three-stage';

export interface RandomizerConfig {
  seed: string;
  removeTradeEvos: boolean;
  minCatchRate: number; // 0 = unchanged, e.g. 45 or 75 for Nuzlocke QoL
  starters: StarterMode;
  wilds: WildMode;
  noLegendariesInWilds: boolean;
  trainers: TrainerMode;
  trainerLevelBoostPct: number; // 0, 10, 20...
  randomizeAbilities: boolean;
  banBrokenAbilities: boolean; // Excludes Wonder Guard (25) & Truant (54)
  shuffleBaseStats: boolean;   // Shuffles the 6 base stats while preserving total BST
  randomizeTypes: boolean;     // Randomizes Type 1 (and optional Type 2)
  randomizeEvolutions: boolean; // Randomizes evolution target species
}

export const RANDOMIZER_PRESETS: Record<Exclude<RandomizerPresetId, 'custom'>, Omit<RandomizerConfig, 'seed'>> = {
  off: {
    removeTradeEvos: false,
    minCatchRate: 0,
    starters: 'off',
    wilds: 'off',
    noLegendariesInWilds: true,
    trainers: 'off',
    trainerLevelBoostPct: 0,
    randomizeAbilities: false,
    banBrokenAbilities: true,
    shuffleBaseStats: false,
    randomizeTypes: false,
    randomizeEvolutions: false,
  },
  qol: {
    removeTradeEvos: true,
    minCatchRate: 0,
    starters: 'off',
    wilds: 'off',
    noLegendariesInWilds: true,
    trainers: 'off',
    trainerLevelBoostPct: 0,
    randomizeAbilities: false,
    banBrokenAbilities: true,
    shuffleBaseStats: false,
    randomizeTypes: false,
    randomizeEvolutions: false,
  },
  nuzlocke: {
    removeTradeEvos: true,
    minCatchRate: 45,
    starters: 'three-stage',
    wilds: 'similar-bst',
    noLegendariesInWilds: true,
    trainers: 'similar-bst',
    trainerLevelBoostPct: 10,
    randomizeAbilities: false,
    banBrokenAbilities: true,
    shuffleBaseStats: false,
    randomizeTypes: false,
    randomizeEvolutions: false,
  },
  chaos: {
    removeTradeEvos: true,
    minCatchRate: 45,
    starters: 'random',
    wilds: 'random',
    noLegendariesInWilds: false,
    trainers: 'random',
    trainerLevelBoostPct: 15,
    randomizeAbilities: true,
    banBrokenAbilities: true,
    shuffleBaseStats: false,
    randomizeTypes: false,
    randomizeEvolutions: false,
  },
  ironmon: {
    removeTradeEvos: true,
    minCatchRate: 45,
    starters: 'random',
    wilds: 'random',
    noLegendariesInWilds: false,
    trainers: 'random',
    trainerLevelBoostPct: 20,
    randomizeAbilities: true,
    banBrokenAbilities: true,
    shuffleBaseStats: true,
    randomizeTypes: true,
    randomizeEvolutions: true,
  },
};

export function isRandomizerActive(cfg: RandomizerConfig): boolean {
  return (
    cfg.removeTradeEvos ||
    cfg.minCatchRate > 0 ||
    cfg.starters !== 'off' ||
    cfg.wilds !== 'off' ||
    cfg.trainers !== 'off' ||
    cfg.trainerLevelBoostPct > 0 ||
    cfg.randomizeAbilities ||
    cfg.shuffleBaseStats ||
    cfg.randomizeTypes ||
    cfg.randomizeEvolutions
  );
}

export function matchRandomizerPreset(cfg: RandomizerConfig): RandomizerPresetId {
  for (const id of ['off', 'qol', 'nuzlocke', 'chaos', 'ironmon'] as const) {
    const p = RANDOMIZER_PRESETS[id];
    if (
      cfg.removeTradeEvos === p.removeTradeEvos &&
      cfg.minCatchRate === p.minCatchRate &&
      cfg.starters === p.starters &&
      cfg.wilds === p.wilds &&
      cfg.noLegendariesInWilds === p.noLegendariesInWilds &&
      cfg.trainers === p.trainers &&
      cfg.trainerLevelBoostPct === p.trainerLevelBoostPct &&
      cfg.randomizeAbilities === p.randomizeAbilities &&
      cfg.banBrokenAbilities === p.banBrokenAbilities &&
      cfg.shuffleBaseStats === p.shuffleBaseStats &&
      cfg.randomizeTypes === p.randomizeTypes &&
      cfg.randomizeEvolutions === p.randomizeEvolutions
    ) {
      return id;
    }
  }
  return 'custom';
}

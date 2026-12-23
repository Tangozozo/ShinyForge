// Shared Randomizer & QoL configuration types and 1-click presets (v3.0).

import { RANDO_ALGO_VERSION } from './rng.ts';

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
    trainerLevelBoostPct: 40,
    randomizeAbilities: true,
    banBrokenAbilities: true,
    shuffleBaseStats: true,
    randomizeTypes: true,
    randomizeEvolutions: true,
  },
};

export type QuickProfileId = 'shasse' | 'vanilla-plus' | 'nuzlocke' | 'chaos' | 'ironmon';

export interface QuickProfile {
  id: QuickProfileId;
  label: string;
  denom: number | 'vanilla';
  randoPreset: Exclude<RandomizerPresetId, 'custom'>;
  description: string;
}

export const QUICK_PROFILES: readonly QuickProfile[] = [
  {
    id: 'shasse',
    label: 'Shasse Légale',
    denom: 512,
    randoPreset: 'off',
    description: 'Taux 1/512 (référence Masuda / Drayano), zéro randomisation, shiny-locks intacts — 100 % légal PKHeX & HOME.',
  },
  {
    id: 'vanilla-plus',
    label: 'Vanilla+ Solo',
    denom: 100,
    randoPreset: 'qol',
    description: 'Aventure d’origine sans câble link : taux shiny 1/100 + évolutions par échange converties au Niveau 37.',
  },
  {
    id: 'nuzlocke',
    label: 'Nuzlocke / SoulLink',
    denom: 100,
    randoPreset: 'nuzlocke',
    description: 'Starters 3 stades, sauvages & dresseurs à puissance similaire (BST ±15 %), sans légendaires, talents vanilla, +10 % niv., taux 1/100.',
  },
  {
    id: 'chaos',
    label: 'Chaos Fun',
    denom: 50,
    randoPreset: 'chaos',
    description: 'Starters, sauvages, dresseurs et talents aléatoires (sans Garde Mystik / Absentéisme), +15 % niv. dresseurs, taux shiny 1/50.',
  },
  {
    id: 'ironmon',
    label: 'Kaizo IronMON',
    denom: 'vanilla',
    randoPreset: 'ironmon',
    description: 'Défi hardcore : taux shiny vanilla, tout aléatoire + stats mélangées (BST conservé) + types + évos + dresseurs +40 %.',
  },
];

export const RANDO_PRESET_DESCRIPTIONS: Record<RandomizerPresetId, string> = {
  off: 'Aucune modification de rencontres ou d’évolutions — taux shiny uniquement (100 % légal PKHeX).',
  qol: 'Confort solo : supprime uniquement les évolutions par échange / beauté (Niveau 35–37 / Bonheur).',
  nuzlocke: 'Équilibré : starters 3 stades, sauvages & dresseurs BST ±15 %, sans légendaires, talents vanilla, +10 % niv., capture min. 45.',
  chaos: 'Aléatoire fun : starters, sauvages, dresseurs et talents aléatoires (anti-casés), +15 % niv., capture min. 45.',
  ironmon: 'Hardcore : tout aléatoire + stats mélangées (BST intact) + types + évos + talents filtrés + dresseurs +40 %.',
  custom: 'Réglage personnalisé — ouvre « Options détaillées » ci-dessous pour ajuster chaque règle.',
};

// Compact shareable Settings String for SoulLink / IronMON duos:
// v4 format: SF4:<algoVersion>:<denom>:<preset-or-custom-flags>:<seed> (retrocompatible with legacy SF3)
export function encodeSettingsString(denom: number, cfg: RandomizerConfig): string {
  const safeDenom = Math.max(1, Math.min(8192, Math.round(denom)));
  const safeSeed = (cfg.seed.trim() || 'SHINY-2026').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'SHINY-2026';
  const preset = matchRandomizerPreset(cfg);
  if (preset !== 'custom') {
    return `SF4:${RANDO_ALGO_VERSION}:${safeDenom}:${preset}:${safeSeed}`;
  }
  const bits =
    (cfg.removeTradeEvos ? 1 : 0) |
    (cfg.noLegendariesInWilds ? 2 : 0) |
    (cfg.randomizeAbilities ? 4 : 0) |
    (cfg.shuffleBaseStats ? 8 : 0) |
    (cfg.randomizeTypes ? 16 : 0) |
    (cfg.randomizeEvolutions ? 32 : 0) |
    (!cfg.banBrokenAbilities ? 64 : 0);
  const sCode = cfg.starters === 'three-stage' ? '3' : cfg.starters === 'random' ? 'r' : '0';
  const wCode = cfg.wilds === 'similar-bst' ? 'b' : cfg.wilds === 'random' ? 'r' : '0';
  const tCode = cfg.trainers === 'similar-bst' ? 'b' : cfg.trainers === 'random' ? 'r' : '0';
  const safeBoost = Math.max(0, Math.min(50, Math.round(cfg.trainerLevelBoostPct)));
  const safeCatch = Math.max(0, Math.min(255, Math.round(cfg.minCatchRate)));
  return `SF4:${RANDO_ALGO_VERSION}:${safeDenom}:c.${bits.toString(36)}.${sCode}${wCode}${tCode}.${safeBoost}.${safeCatch}:${safeSeed}`;
}

export function decodeSettingsString(raw: string): {
  denom: number;
  config: RandomizerConfig;
  algoVersion: string;
} {
  const parts = raw.trim().split(':');
  let algoVersion: string;
  let denomRaw: string;
  let spec: string;
  let seedRaw: string;

  if (parts.length === 5 && parts[0] === 'SF4') {
    algoVersion = parts[1];
    if (!/^v\d+$/.test(algoVersion)) {
      throw new Error('Version d’algorithme invalide dans le code SF4.');
    }
    [, , denomRaw, spec, seedRaw] = parts;
  } else if (parts.length === 4 && parts[0] === 'SF3') {
    algoVersion = 'legacy-sf3';
    [, denomRaw, spec, seedRaw] = parts;
  } else {
    throw new Error('Code de config invalide (format attendu : SF4:v1:<taux>:<preset>:<seed>).');
  }

  const denom = Number(denomRaw);
  if (!Number.isInteger(denom) || denom < 1 || denom > 8192) {
    throw new Error('Dénominateur shiny invalide dans le code de config.');
  }
  const seed = seedRaw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'SHINY-2026';

  if (spec === 'off' || spec === 'qol' || spec === 'nuzlocke' || spec === 'chaos' || spec === 'ironmon') {
    return { denom, config: { seed, ...RANDOMIZER_PRESETS[spec] }, algoVersion };
  }

  const cParts = spec.split('.');
  if (cParts.length !== 5 || cParts[0] !== 'c' || cParts[2].length !== 3) {
    throw new Error('Options personnalisées invalides dans le code de config.');
  }
  const bits = Number.parseInt(cParts[1], 36);
  const boost = Number(cParts[3]);
  const catchRate = Number(cParts[4]);
  if (!Number.isInteger(bits) || !Number.isInteger(boost) || !Number.isInteger(catchRate)) {
    throw new Error('Paramètres numériques invalides dans le code de config.');
  }
  const [sc, wc, tc] = cParts[2];
  return {
    denom,
    algoVersion,
    config: {
      seed,
      removeTradeEvos: (bits & 1) !== 0,
      noLegendariesInWilds: (bits & 2) !== 0,
      randomizeAbilities: (bits & 4) !== 0,
      banBrokenAbilities: (bits & 64) === 0,
      shuffleBaseStats: (bits & 8) !== 0,
      randomizeTypes: (bits & 16) !== 0,
      randomizeEvolutions: (bits & 32) !== 0,
      starters: sc === '3' ? 'three-stage' : sc === 'r' ? 'random' : 'off',
      wilds: wc === 'b' ? 'similar-bst' : wc === 'r' ? 'random' : 'off',
      trainers: tc === 'b' ? 'similar-bst' : tc === 'r' ? 'random' : 'off',
      trainerLevelBoostPct: Math.max(0, Math.min(50, boost)),
      minCatchRate: Math.max(0, Math.min(255, catchRate)),
    },
  };
}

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

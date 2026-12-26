// Adaptateur rétrocompatible pour Pokémon Rejuvenation (v14+ · RPG Maker XP / mkxp-z).
// Délègue au générateur unifié src/core/fangame.ts.

import {
  buildFangameShinyMod,
  computeFangameThreshold,
  FANGAME_CATALOG,
  FANGAME_MOD_FILENAME,
  FANGAME_SHINY_SPACE,
} from './fangame.ts';

export const REJUV_SHINY_SPACE = FANGAME_SHINY_SPACE;
export const REJUV_DEFAULT_THRESHOLD = FANGAME_CATALOG.rejuvenation.defaultThreshold;
export const REJUV_MOD_FILENAME = FANGAME_MOD_FILENAME;

export interface RejuvModSpec {
  readonly filename: string;
  readonly threshold: number;
  readonly actualDenom: number;
  readonly content: string;
}

/** Calcule le seuil entier dans [1, 65536] correspondant au dénominateur 1/N souhaité. */
export function computeRejuvThreshold(denominator: number): number {
  return computeFangameThreshold(denominator, REJUV_DEFAULT_THRESHOLD);
}

/** Génère le script mod Ruby prêt à être copié dans patch/Mods/shinyforge_shiny_rate.rb. */
export function buildRejuvShinyMod(denominator: number): RejuvModSpec {
  const { filename, threshold, actualDenom, content } = buildFangameShinyMod('rejuvenation', denominator);
  return { filename, threshold, actualDenom, content };
}

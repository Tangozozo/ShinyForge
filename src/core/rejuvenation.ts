// Générateur de mod Ruby pour Pokémon Rejuvenation (v14+ · RPG Maker XP / mkxp-z).
// Surcharge SHINYPOKEMONCHANCE via patch/Mods/shinyforge_shiny_rate.rb sans modifier les scripts de base.

export const REJUV_SHINY_SPACE = 65536;
export const REJUV_DEFAULT_THRESHOLD = 700;
export const REJUV_MOD_FILENAME = 'shinyforge_shiny_rate.rb';

export interface RejuvModSpec {
  readonly filename: string;
  readonly threshold: number;
  readonly actualDenom: number;
  readonly content: string;
}

/** Calcule le seuil entier dans [1, 65536] correspondant au dénominateur 1/N souhaité. */
export function computeRejuvThreshold(denominator: number): number {
  const safeDenom = Number.isFinite(denominator) && denominator >= 1 ? denominator : REJUV_SHINY_SPACE / REJUV_DEFAULT_THRESHOLD;
  return Math.max(1, Math.min(REJUV_SHINY_SPACE, Math.round(REJUV_SHINY_SPACE / safeDenom)));
}

/** Génère le script mod Ruby prêt à être copié dans patch/Mods/shinyforge_shiny_rate.rb. */
export function buildRejuvShinyMod(denominator: number): RejuvModSpec {
  const threshold = computeRejuvThreshold(denominator);
  const actualDenom = REJUV_SHINY_SPACE / threshold;
  const rateLabel = Number.isInteger(actualDenom) ? `1/${actualDenom}` : `~1/${actualDenom.toFixed(2)}`;
  const content = [
    `# ShinyForge — Pokémon Rejuvenation v14+ Shiny Rate Mod (${rateLabel} : ${threshold} / ${REJUV_SHINY_SPACE})`,
    's = $VERBOSE',
    '$VERBOSE = nil',
    `SHINYPOKEMONCHANCE = ${threshold}`,
    '$VERBOSE = s',
    '',
  ].join('\n');

  return {
    filename: REJUV_MOD_FILENAME,
    threshold,
    actualDenom,
    content,
  };
}

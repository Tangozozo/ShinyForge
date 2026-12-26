// Générateur de mods Ruby (.rb) pour fangames Pokémon PC (RPG Maker XP / mkxp-z / Essentials).
// Permet d'ajuster le taux shiny sur 65536 sans modifier les scripts de base du jeu.

export const FANGAME_SHINY_SPACE = 65536;
export const FANGAME_MOD_FILENAME = 'shinyforge_shiny_rate.rb';

export type FangameId = 'rejuvenation' | 'reborn' | 'infinite-fusion';

export interface FangameDef {
  readonly id: FangameId;
  readonly name: string;
  readonly version: string;
  readonly defaultThreshold: number;
  readonly defaultDenom: number;
  readonly constantName: string;
  readonly installPath: string;
  readonly experimental: boolean;
}

export interface FangameModSpec {
  readonly gameId: FangameId;
  readonly filename: string;
  readonly threshold: number;
  readonly actualDenom: number;
  readonly constantName: string;
  readonly content: string;
}

export const FANGAME_CATALOG: Record<FangameId, FangameDef> = {
  rejuvenation: {
    id: 'rejuvenation',
    name: 'Pokémon Rejuvenation',
    version: 'v14+',
    defaultThreshold: 700,
    defaultDenom: 64,
    constantName: 'SHINYPOKEMONCHANCE',
    installPath: 'patch/Mods/shinyforge_shiny_rate.rb',
    experimental: false,
  },
  reborn: {
    id: 'reborn',
    name: 'Pokémon Reborn',
    version: 'E19+',
    defaultThreshold: 700,
    defaultDenom: 64,
    constantName: 'SHINYPOKEMONCHANCE',
    installPath: 'patch/Mods/shinyforge_shiny_rate.rb',
    experimental: true,
  },
  'infinite-fusion': {
    id: 'infinite-fusion',
    name: 'Pokémon Infinite Fusion 1 & 2',
    version: 'v6+ / Hoenn',
    defaultThreshold: 16,
    defaultDenom: 100,
    constantName: 'Settings::SHINY_POKEMON_CHANCE',
    installPath: 'Data/Scripts/998_ShinyForge/shinyforge_shiny_rate.rb',
    experimental: true,
  },
};

/** Calcule le seuil entier dans [1, 65536] correspondant au dénominateur 1/N souhaité. */
export function computeFangameThreshold(denominator: number, defaultThreshold: number): number {
  if (!Number.isFinite(denominator) || denominator < 1) return defaultThreshold;
  return Math.max(1, Math.min(FANGAME_SHINY_SPACE, Math.round(FANGAME_SHINY_SPACE / denominator)));
}

/** Génère le script mod Ruby (.rb) prêt à installer pour le fangame sélectionné. */
export function buildFangameShinyMod(gameId: FangameId, denominator: number): FangameModSpec {
  const def = FANGAME_CATALOG[gameId];
  const threshold = computeFangameThreshold(denominator, def.defaultThreshold);
  const actualDenom = FANGAME_SHINY_SPACE / threshold;
  const rateLabel = Number.isInteger(actualDenom) ? `1/${actualDenom}` : `~1/${actualDenom.toFixed(2)}`;

  const content =
    gameId === 'infinite-fusion'
      ? [
          `# ShinyForge — ${def.name} (${def.version}) Shiny Rate Mod (${rateLabel} : ${threshold} / ${FANGAME_SHINY_SPACE})`,
          '# Placer dans Data/Scripts/998_ShinyForge/shinyforge_shiny_rate.rb (supprimer le dossier pour annuler)',
          `SHINYFORGE_SHINY_CHANCE = ${threshold}`,
          '',
          'def shinyforge_apply_shiny_chance',
          '  s = $VERBOSE',
          '  $VERBOSE = nil',
          '  Settings.const_set(:SHINY_POKEMON_CHANCE, SHINYFORGE_SHINY_CHANCE) if defined?(Settings)',
          '  if defined?(Pokemon) && Pokemon.const_defined?(:S_CHANCE_VALIDATOR)',
          '    Pokemon.const_set(:S_CHANCE_VALIDATOR, SHINYFORGE_SHINY_CHANCE)',
          '  end',
          'ensure',
          '  $VERBOSE = s',
          'end',
          '',
          'shinyforge_apply_shiny_chance',
          '',
          'if defined?(updateHttpSettingsFile) && !defined?(shinyforge_orig_updateHttpSettingsFile)',
          '  alias shinyforge_orig_updateHttpSettingsFile updateHttpSettingsFile',
          '  def updateHttpSettingsFile(*args, &block)',
          '    res = shinyforge_orig_updateHttpSettingsFile(*args, &block)',
          '    shinyforge_apply_shiny_chance',
          '    res',
          '  end',
          'end',
          '',
        ].join('\n')
      : [
          `# ShinyForge — ${def.name} ${def.version} Shiny Rate Mod (${rateLabel} : ${threshold} / ${FANGAME_SHINY_SPACE})`,
          's = $VERBOSE',
          '$VERBOSE = nil',
          `SHINYPOKEMONCHANCE = ${threshold}`,
          '$VERBOSE = s',
          '',
        ].join('\n');

  return {
    gameId,
    filename: FANGAME_MOD_FILENAME,
    threshold,
    actualDenom,
    constantName: def.constantName,
    content,
  };
}

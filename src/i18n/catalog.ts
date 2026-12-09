// Lightweight zero-dependency FR / EN internationalization catalog for ShinyForge.
// Parity between FR and EN keys is enforced by tests/i18n.test.ts.

export type Locale = 'fr' | 'en';

export const I18N = {
  fr: {
    'rom.title': 'Cartouche ROM',
    'rom.localOnly': 'Fichier local uniquement',
    'rom.dropSub': 'G1 → G9 (GB · GBC · GBA · NDS · 3DS · Switch 1 NSO0) — 100 % local.',
    'rom.diagTitle': 'Diagnostic scanners',
    'rom.copyDiag': 'Copier le rapport anonyme',
    'profiles.title': 'Réglage automatique (1 clic)',
    'profiles.copyCfg': 'Copier lien config',
    'profiles.importCfg': 'Importer un code',
    'profiles.shasse': 'Shasse Légale',
    'profiles.vanillaPlus': 'Vanilla+ Solo',
    'profiles.nuzlocke': 'Nuzlocke / SoulLink',
    'profiles.chaos': 'Chaos Fun',
    'profiles.ironmon': 'Kaizo IronMON',
    'profiles.hint': 'Passe la souris ou clique sur un profil pour régler automatiquement le taux shiny et le randomiseur.',
    'shiny.title': 'Taux de shiny cible',
    'shiny.customLabel': 'Dénominateur personnalisé',
    'shiny.customBtn': 'Perso',
    'shiny.actualRate': 'Taux réel obtenu',
    'shiny.rollCount': 'Tirages PID par rencontre',
    'shiny.actualPct': 'Probabilité exacte',
    'shiny.huntStats': 'Médiane (50 %) · 90 % de chances',
    'shiny.srcWild': 'Sauvages',
    'shiny.srcStatic': 'Starters & Dons',
    'shiny.srcEgg': 'Œufs',
    'rando.title': 'Randomiseur & QoL',
    'theme.toDark': 'Fond noir',
    'theme.toLight': 'Fond clair',
    'lang.switch': 'EN',
    'export.ready': 'Patch prêt — aucun fichier envoyé sur internet',
  },
  en: {
    'rom.title': 'ROM Cartridge',
    'rom.localOnly': 'Local file only',
    'rom.dropSub': 'Gen 1 → Gen 9 (GB · GBC · GBA · NDS · 3DS · Switch 1 NSO0) — 100% local.',
    'rom.diagTitle': 'Scanner diagnostics',
    'rom.copyDiag': 'Copy anonymous report',
    'profiles.title': '1-Click Quick Profiles',
    'profiles.copyCfg': 'Copy config link',
    'profiles.importCfg': 'Import code',
    'profiles.shasse': 'Legal Shiny Hunt',
    'profiles.vanillaPlus': 'Vanilla+ Solo',
    'profiles.nuzlocke': 'Nuzlocke / SoulLink',
    'profiles.chaos': 'Chaos Fun',
    'profiles.ironmon': 'Kaizo IronMON',
    'profiles.hint': 'Hover or click a profile to automatically configure both the shiny rate and randomizer.',
    'shiny.title': 'Target Shiny Rate',
    'shiny.customLabel': 'Custom denominator',
    'shiny.customBtn': 'Custom',
    'shiny.actualRate': 'Effective rate',
    'shiny.rollCount': 'PID rolls per encounter',
    'shiny.actualPct': 'Exact probability',
    'shiny.huntStats': 'Median (50%) · 90% chance',
    'shiny.srcWild': 'Wilds',
    'shiny.srcStatic': 'Starters & Gifts',
    'shiny.srcEgg': 'Eggs',
    'rando.title': 'Randomizer & QoL',
    'theme.toDark': 'Dark mode',
    'theme.toLight': 'Light mode',
    'lang.switch': 'FR',
    'export.ready': 'Patch ready — zero files uploaded online',
  },
} as const;

export type I18nKey = keyof typeof I18N.fr;

export function t(locale: Locale, key: I18nKey): string {
  return I18N[locale][key];
}

export function detectInitialLocale(saved: string | null, browserLang?: string): Locale {
  if (saved === 'fr' || saved === 'en') return saved;
  const lang = (browserLang ?? (typeof navigator !== 'undefined' ? navigator.language : 'fr')).toLowerCase();
  return lang.startsWith('fr') ? 'fr' : 'en';
}

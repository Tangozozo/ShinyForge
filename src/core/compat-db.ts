// Compatibility Lab lookup table (public game codes / validation tiers only — zero ROM data).

export type CompatTier = 'validated-emulator' | 'verified-readonly' | 'tested-vm' | 'experimental';

export interface CompatEntry {
  readonly id: string;
  readonly label: string;
  readonly tier: CompatTier;
  readonly note: string;
}

const COMPAT_BY_CODE: Record<string, CompatEntry> = {
  // G2 GBC
  PM_CRYSTAL: { id: 'PM_CRYSTAL', label: 'Pokémon Cristal (FR)', tier: 'validated-emulator', note: 'Validé émulateur + VM SM83 (MC 40k)' },
  // G3 GBA
  BPEF: { id: 'BPEF', label: 'Pokémon Émeraude (FR)', tier: 'validated-emulator', note: 'Validé mGBA + PKHeX (stub v6 Method 1)' },
  BPRF: { id: 'BPRF', label: 'Pokémon Rouge Feu (FR)', tier: 'validated-emulator', note: 'Validé mGBA + PKHeX (stub v6 Method 1)' },
  BPEE: { id: 'BPEE', label: 'Pokémon Emerald (US)', tier: 'tested-vm', note: 'Signature identique + VM Thumb' },
  // G4–G5 NDS
  CPUF: { id: 'CPUF', label: 'Pokémon Platine (FR)', tier: 'validated-emulator', note: 'Validé émulateur + VM Thumb' },
  IPGF: { id: 'IPGF', label: 'Pokémon SoulSilver (FR)', tier: 'validated-emulator', note: 'Validé émulateur (BLZ in-place)' },
  IRAF: { id: 'IRAF', label: 'Pokémon Blanc (FR)', tier: 'validated-emulator', note: 'Validé émulateur + VM Thumb' },
  IRDF: { id: 'IRDF', label: 'Pokémon Blanc 2 (FR)', tier: 'validated-emulator', note: 'Validé émulateur + PKHeX (BLZ in-place)' },
  IMWE: { id: 'IMWE', label: 'Pokémon Boundless Black 2 (Hack G5)', tier: 'verified-readonly', note: 'Vérifié binaire (1/8192→1/32 & 1/1 BLZ + Randomizer)' },
  // G6–G7 3DS Title IDs
  '0004000000055d00': { id: '0004000000055d00', label: 'Pokémon X', tier: 'validated-emulator', note: 'Validé émulateur (code.ips)' },
  '000400000011c400': { id: '000400000011c400', label: 'Pokémon Rubis Oméga', tier: 'validated-emulator', note: 'Validé émulateur (code.ips)' },
  '0004000000164800': { id: '0004000000164800', label: 'Pokémon Soleil', tier: 'validated-emulator', note: 'Validé émulateur (code.ips)' },
  '00040000001b5100': { id: '00040000001b5100', label: 'Pokémon Ultra-Lune', tier: 'verified-readonly', note: 'Vérifié binaire ARM11 (code.ips)' },
};

export function lookupCompatEntry(codeOrTitleId: string | null | undefined): CompatEntry | null {
  if (!codeOrTitleId) return null;
  return COMPAT_BY_CODE[codeOrTitleId] ?? COMPAT_BY_CODE[codeOrTitleId.toUpperCase()] ?? COMPAT_BY_CODE[codeOrTitleId.toLowerCase()] ?? null;
}

export function formatCompatTier(tier: CompatTier, locale: 'fr' | 'en' = 'fr'): string {
  if (locale === 'en') {
    switch (tier) {
      case 'validated-emulator':
        return 'Emulator validated ✓';
      case 'verified-readonly':
        return 'Binary verified ✓';
      case 'tested-vm':
        return 'VM tested ✓';
      case 'experimental':
        return 'Experimental';
    }
  }
  switch (tier) {
    case 'validated-emulator':
      return 'Validé émulateur ✓';
    case 'verified-readonly':
      return 'Vérifié binaire ✓';
    case 'tested-vm':
      return 'Testé VM ✓';
    case 'experimental':
      return 'Expérimental';
  }
}

export function buildCompatMetaRow(
  codeOrTitleId: string | null | undefined,
  fallbackTier: CompatTier,
  locale: 'fr' | 'en' = 'fr'
): { label: string; value: string } {
  const entry = lookupCompatEntry(codeOrTitleId);
  if (entry) {
    return {
      label: 'Validation',
      value: `${formatCompatTier(entry.tier, locale)} · ${entry.note}`,
    };
  }
  return {
    label: 'Validation',
    value: formatCompatTier(fallbackTier, locale),
  };
}

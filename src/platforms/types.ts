// Platform metadata catalog, PlatformAdapter contract, and discriminated AppState machine.

export type PlatformKind = 'gb1' | 'gbc' | 'gba' | 'nds' | 'ctr' | 'nx';
export type SupportTier = 'validated-emulator' | 'tested-vm' | 'experimental';

export interface PlatformMeta {
  readonly kind: PlatformKind;
  readonly label: string;
  readonly baseDenominator: 8192 | 4096;
  readonly thresholdHint: string;
  readonly asmTabLabel: string;
  readonly supportTier: SupportTier;
  readonly romExt: string;
}

export const PLATFORM_CATALOG: Record<PlatformKind, PlatformMeta> = {
  gb1: {
    kind: 'gb1',
    label: 'Game Boy (G1)',
    baseDenominator: 8192,
    thresholdHint: 'Mode Randomiseur & QoL G1 (pas de shiny en G1)',
    asmTabLabel: 'Patch G1 (GB)',
    supportTier: 'tested-vm',
    romExt: 'gb',
  },
  gbc: {
    kind: 'gbc',
    label: 'Game Boy Color (G2)',
    baseDenominator: 8192,
    thresholdHint: 'DVs shiny natifs G2 intacts',
    asmTabLabel: 'Routine SM83 (GBC)',
    supportTier: 'validated-emulator',
    romExt: 'gbc',
  },
  gba: {
    kind: 'gba',
    label: 'Game Boy Advance (G3)',
    baseDenominator: 8192,
    thresholdHint: 'Seuil natif < 8 intact (G3–G5)',
    asmTabLabel: 'Routine Thumb ARMv4T (GBA)',
    supportTier: 'validated-emulator',
    romExt: 'gba',
  },
  nds: {
    kind: 'nds',
    label: 'Nintendo DS (G4–G5)',
    baseDenominator: 8192,
    thresholdHint: 'Seuil natif < 8 intact (G3–G5)',
    asmTabLabel: 'Patch ARM9 Thumb (NDS)',
    supportTier: 'validated-emulator',
    romExt: 'nds',
  },
  ctr: {
    kind: 'ctr',
    label: 'Nintendo 3DS (G6–G7)',
    baseDenominator: 4096,
    thresholdHint: 'Seuil natif < 16 intact (G6–G7)',
    asmTabLabel: 'Patch ARM11 (3DS code.ips)',
    supportTier: 'validated-emulator',
    romExt: 'ips',
  },
  nx: {
    kind: 'nx',
    label: 'Nintendo Switch 1 (G8–G9)',
    baseDenominator: 4096,
    thresholdHint: 'Seuil natif < 16 · Expérimental (Switch)',
    asmTabLabel: 'Patch ARM64 (Switch IPS32)',
    supportTier: 'experimental',
    romExt: 'ips',
  },
};

export interface PlatformAdapter<A, P> {
  readonly meta: PlatformMeta;
  analyze(file: File): Promise<A>;
  patch(analysis: A, targetDenominator: number): Promise<P>;
}

export type AppState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'analyzing'; readonly fileName: string }
  | { readonly phase: 'ready'; readonly kind: PlatformKind; readonly fileName: string }
  | { readonly phase: 'patching'; readonly kind: PlatformKind; readonly fileName: string }
  | { readonly phase: 'patched'; readonly kind: PlatformKind; readonly fileName: string }
  | { readonly phase: 'error'; readonly message: string };

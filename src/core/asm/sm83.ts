// Sharp LR35902 (SM83 / Game Boy Color) machine-code assembler for Gen 2 legal shiny DVs.
// Produces 100% legal Gen 2 shiny DVs: Def=10, Spe=10, Spc=10 (0xAA), Atk in {2,3,6,7,A,B,E,F}.

import type { AsmLine, AssembledStub } from './thumb.ts';

function hx(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

// Convert a ROM file offset to a Game Boy CPU address (Bank 0: 0x0000..0x3FFF, Bank N: 0x4000..0x7FFF).
export function romOffsetToGbAddr(romOffset: number): number {
  const bank = romOffset >> 14;
  return bank === 0 ? romOffset & 0x3fff : 0x4000 | (romOffset & 0x3fff);
}

// Encode `call stubAddr` + 5x `nop` to replace the 8-byte `call Random; ld b,a; call Random; ld c,a`.
export function encodeSm83CallHook(stubCpuAddr: number): Uint8Array {
  return new Uint8Array([
    0xcd,
    stubCpuAddr & 0xff,
    (stubCpuAddr >> 8) & 0xff,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
}

// Encode `call stubAddr` + `nop` to replace the 4-byte `and $f8; add b; ld [hl], a` in InitEgg.
export function encodeSm83EggHook(stubCpuAddr: number): Uint8Array {
  return new Uint8Array([
    0xcd,
    stubCpuAddr & 0xff,
    (stubCpuAddr >> 8) & 0xff,
    0x00,
  ]);
}

// Assemble the SM83 legal shiny DV stub for Gen 2 eggs (breeding.asm / InitEgg).
// Entry: a = random Spe|Spc_bit3, b = inherited Spc_low3, hl = &wEggMonDVs[1].
// Keeps vanilla parent DV inheritance on non-shiny rolls, and writes legal shiny DVs on shiny rolls.
export function assembleGbcEggShinyStub(
  stubRomOffset: number,
  randomCpuAddr: number,
  threshold16: number
): AssembledStub {
  const rLo = randomCpuAddr & 0xff;
  const rHi = (randomCpuAddr >> 8) & 0xff;
  const bytes: number[] = [];
  const lines: AsmLine[] = [];

  const emit = (raw: number[], mnemonic: string, comment?: string) => {
    lines.push({
      offset: stubRomOffset + bytes.length,
      hex: hx(raw),
      mnemonic,
      comment,
    });
    bytes.push(...raw);
  };

  // Displaced 4 bytes: finish normal inherited DV write to [hl] (wEggMonDVs[1])
  emit([0xe6, 0xf8], 'and $f8', 'finit héritage DV Spé œuf');
  emit([0x80], 'add b');
  emit([0x77], 'ld [hl], a', 'écrit wEggMonDVs[1]');

  if (threshold16 >= 65536) {
    emit([0x2b], 'dec hl', 'hl -> wEggMonDVs[0]');
    emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'Random()');
    emit([0xe6, 0xf0], 'and $f0');
    emit([0xf6, 0x2a], 'or $2a', 'Atk légal + Def=10');
    emit([0x22], 'ld [hl+], a', 'écrit wEggMonDVs[0]');
    emit([0x3e, 0xaa], 'ld a, $aa', 'Spe=10, Spc=10');
    emit([0x77], 'ld [hl], a', 'écrit wEggMonDVs[1]');
    emit([0xc9], 'ret');
    return { bytes: new Uint8Array(bytes), lines };
  }

  const tHi = (threshold16 >> 8) & 0xff;
  const tLo = threshold16 & 0xff;

  // Offsets after the 4-byte prologue:
  // +04: call Random (3)
  // +07: cp tHi (2)
  // +09: jr c, .make_shiny (2) -> PC=11, target=21 => delta=+10 (0x0A)
  // +11: jr nz, .keep_normal (2) -> PC=13, target=20 => delta=+7 (0x07)
  // +13: call Random (3)
  // +16: cp tLo (2)
  // +18: jr c, .make_shiny (2) -> PC=20, target=21 => delta=+1 (0x01)
  // +20: .keep_normal: ret (1)
  // +21: .make_shiny: dec hl; call Random; and $f0; or $2a; ld [hl+],a; ld a,$aa; ld [hl],a; ret
  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'tirage œuf 16-bit (haut)');
  emit([0xfe, tHi], `cp $${tHi.toString(16).padStart(2, '0')}`);
  emit([0x38, 0x0a], 'jr c, .make_shiny', 'haut < seuil -> œuf shiny !');
  emit([0x20, 0x07], 'jr nz, .keep_normal', 'haut > seuil -> héritage normal');
  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'tirage œuf 16-bit (bas)');
  emit([0xfe, tLo], `cp $${tLo.toString(16).padStart(2, '0')}`);
  emit([0x38, 0x01], 'jr c, .make_shiny', 'bas < seuil -> œuf shiny !');
  emit([0xc9], 'ret', '.keep_normal: garde DVs hérités');

  emit([0x2b], 'dec hl', '.make_shiny: hl -> wEggMonDVs[0]');
  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'Random()');
  emit([0xe6, 0xf0], 'and $f0');
  emit([0xf6, 0x2a], 'or $2a', 'Atk légal + Def=10');
  emit([0x22], 'ld [hl+], a', 'écrit wEggMonDVs[0]');
  emit([0x3e, 0xaa], 'ld a, $aa', 'Spe=10, Spc=10');
  emit([0x77], 'ld [hl], a', 'écrit wEggMonDVs[1]');
  emit([0xc9], 'ret', 'retour œuf shiny 100% légal');

  return { bytes: new Uint8Array(bytes), lines };
}

// Compute the 16-bit threshold T (0..65536) for our extra shiny trigger so total odds = 1/K,
// accounting for the vanilla 8/65536 natural shiny chance on the fallback normal DV roll.
export function computeGbcShinyThreshold(targetDenominator: number): {
  threshold16: number;
  actualProbability: number;
  actualDenominator: number;
  percent: number;
} {
  if (!Number.isFinite(targetDenominator) || targetDenominator < 1 || targetDenominator > 8192) {
    throw new Error('Le taux cible G2 doit être compris entre 1/1 et 1/8192.');
  }
  if (targetDenominator === 1) {
    return { threshold16: 65536, actualProbability: 1, actualDenominator: 1, percent: 100 };
  }

  const pTarget = 1 / targetDenominator;
  const pBase = 8 / 65536;
  // Total P = pExtra + (1 - pExtra) * pBase => pExtra = (pTarget - pBase) / (1 - pBase)
  const pExtra = Math.max(0, (pTarget - pBase) / (1 - pBase));
  const threshold16 = Math.max(0, Math.min(65535, Math.round(pExtra * 65536)));
  const actualExtra = threshold16 / 65536;
  const actualProbability = actualExtra + (1 - actualExtra) * pBase;

  return {
    threshold16,
    actualProbability,
    actualDenominator: 1 / actualProbability,
    percent: actualProbability * 100,
  };
}

// Assemble the SM83 legal shiny DV generator into `stubRomOffset` (inside the same bank as the hook).
export function assembleGbcShinyDvStub(
  stubRomOffset: number,
  randomCpuAddr: number,
  threshold16: number
): AssembledStub {
  const rLo = randomCpuAddr & 0xff;
  const rHi = (randomCpuAddr >> 8) & 0xff;
  const bytes: number[] = [];
  const lines: AsmLine[] = [];

  const emit = (raw: number[], mnemonic: string, comment?: string) => {
    lines.push({
      offset: stubRomOffset + bytes.length,
      hex: hx(raw),
      mnemonic,
      comment,
    });
    bytes.push(...raw);
  };

  // Guaranteed 1/1 legal shiny DV generator (9 bytes)
  if (threshold16 >= 65536) {
    emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'Random()');
    emit([0xe6, 0xf0], 'and $f0', 'garde 4 bits hauts (Atk)');
    emit([0xf6, 0x2a], 'or $2a', 'Atk légal (bit 1=1) + Def=10');
    emit([0x47], 'ld b, a', 'octet DV Atk|Def');
    emit([0x0e, 0xaa], 'ld c, $aa', 'Spe=10, Spc=10 (100% légal)');
    emit([0xc9], 'ret', 'retour DVs shiny légaux');
    return { bytes: new Uint8Array(bytes), lines };
  }

  const tHi = (threshold16 >> 8) & 0xff;
  const tLo = threshold16 & 0xff;

  // Layout for 16-bit roll (total 33 bytes):
  // +00: call Random          (3)
  // +03: cp tHi               (2)
  // +05: jr c, .make_shiny    (2) -> +24 (delta = +17 = 0x11)
  // +07: jr nz, .normal       (2) -> +15 (delta = +6  = 0x06)
  // +09: call Random          (3)
  // +12: cp tLo               (2)
  // +14: jr c, .make_shiny    (2) -> +24 (delta = +8  = 0x08)  [note: +15 is .normal, wait +16!]
  // Let's compute exact relative offsets:
  // 0..2:   call Random (3)
  // 3..4:   cp tHi (2)
  // 5..6:   jr c, .make_shiny (2)  -> PC after = 7, target = 25 => delta = 18 (0x12)
  // 7..8:   jr nz, .normal (2)     -> PC after = 9, target = 16 => delta = 7  (0x07)
  // 9..11:  call Random (3)
  // 12..13: cp tLo (2)
  // 14..15: jr c, .make_shiny (2)  -> PC after = 16, target = 25 => delta = 9  (0x09)
  // .normal (16):
  // 16..18: call Random (3)
  // 19:     ld b, a (1)
  // 20..22: call Random (3)
  // 23:     ld c, a (1)
  // 24:     ret (1)
  // .make_shiny (25):
  // 25..27: call Random (3)
  // 28..29: and $f0 (2)
  // 30..31: or $2a (2)
  // 32:     ld b, a (1)
  // 33..34: ld c, $aa (2)
  // 35:     ret (1)

  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'tirage 16-bit (octet haut)');
  emit([0xfe, tHi], `cp $${tHi.toString(16).padStart(2, '0')}`, `seuil haut (${threshold16}/65536)`);
  emit([0x38, 0x12], 'jr c, .make_shiny', 'haut < seuil -> shiny !');
  emit([0x20, 0x07], 'jr nz, .normal', 'haut > seuil -> normal');
  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'tirage 16-bit (octet bas)');
  emit([0xfe, tLo], `cp $${tLo.toString(16).padStart(2, '0')}`, 'seuil bas');
  emit([0x38, 0x09], 'jr c, .make_shiny', 'bas < seuil -> shiny !');

  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, '.normal: DV Atk|Def');
  emit([0x47], 'ld b, a');
  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, 'DV Spe|Spc');
  emit([0x4f], 'ld c, a');
  emit([0xc9], 'ret');

  emit([0xcd, rLo, rHi], `call $${randomCpuAddr.toString(16).padStart(4, '0')}`, '.make_shiny: Random()');
  emit([0xe6, 0xf0], 'and $f0', 'bits hauts Atk');
  emit([0xf6, 0x2a], 'or $2a', 'Atk légal (bit 1=1) + Def=10');
  emit([0x47], 'ld b, a');
  emit([0x0e, 0xaa], 'ld c, $aa', 'Spe=10, Spc=10 (100% légal)');
  emit([0xc9], 'ret', 'retour DVs shiny légaux');

  return { bytes: new Uint8Array(bytes), lines };
}

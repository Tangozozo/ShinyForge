// ARMv4T Thumb machine-code assembler for GBA legal PID reroll injection.
// Uses long-jump `ldr r3, [pc]; bx r3` so free space can live anywhere in 16/32 MB ROMs,
// and ARMv4T-safe `bl _bx_r3` -> `bx r3` veneer for real GBA hardware compatibility.

export interface AsmLine {
  offset: number;
  hex: string;
  mnemonic: string;
  comment?: string;
}

export interface AssembledStub {
  bytes: Uint8Array;
  lines: AsmLine[];
}

export function encodeThumbBL(fromOffset: number, toOffset: number): Uint8Array {
  const delta = toOffset - (fromOffset + 4);
  if (delta < -0x400000 || delta > 0x3ffffe || (delta & 1) !== 0) {
    throw new Error(
      `Branchement Thumb BL hors portée (0x${fromOffset.toString(16)} -> 0x${toOffset.toString(16)}).`
    );
  }
  const hi = 0xf000 | ((delta >> 12) & 0x7ff);
  const lo = 0xf800 | ((delta >> 1) & 0x7ff);
  return new Uint8Array([hi & 0xff, hi >> 8, lo & 0xff, lo >> 8]);
}

// Encodes an 8-byte (if 4-byte aligned) or 10-byte (if halfword aligned) ARMv4T long jump:
// [nop]; ldr r3, [pc, #0]; bx r3; .word (0x08000000 + targetOffset) | 1
export function encodeThumbLongJump(fromOffset: number, targetOffset: number): Uint8Array {
  const targetThumb = ((0x08000000 + targetOffset) | 1) >>> 0;
  const needsPad = (fromOffset & 2) !== 0;
  const out = new Uint8Array(needsPad ? 10 : 8);
  const view = new DataView(out.buffer);
  let pos = 0;
  if (needsPad) {
    view.setUint16(pos, 0x46c0, true); // nop to align literal pool
    pos += 2;
  }
  view.setUint16(pos, 0x4b00, true); // ldr r3, [pc, #0]
  view.setUint16(pos + 2, 0x4718, true); // bx r3
  view.setUint32(pos + 4, targetThumb, true);
  return out;
}

function encodeCondBranch(opcodeHi: number, fromOff: number, toOff: number): number {
  const delta = (toOff - (fromOff + 4)) >> 1;
  if (delta < -128 || delta > 127) {
    throw new Error('Branchement conditionnel Thumb hors portée.');
  }
  return (opcodeHi << 8) | (delta & 0xff);
}

function encodeUncondBranch(fromOff: number, toOff: number): number {
  const delta = (toOff - (fromOff + 4)) >> 1;
  if (delta < -1024 || delta > 1023) {
    throw new Error('Branchement inconditionnel Thumb hors portée.');
  }
  return 0xe000 | (delta & 0x7ff);
}

function encodeLdrPc(reg: number, fromOff: number, poolOff: number): number {
  const pcAligned = (fromOff + 4) & ~3;
  const wordDelta = (poolOff - pcAligned) >> 2;
  if (wordDelta < 0 || wordDelta > 255) {
    throw new Error('Literal pool Thumb hors portée.');
  }
  return 0x4800 | (reg << 8) | wordDelta;
}

function hex16(hw: number): string {
  const lo = (hw & 0xff).toString(16).padStart(2, '0');
  const hi = ((hw >> 8) & 0xff).toString(16).padStart(2, '0');
  return `${lo} ${hi}`;
}

function hex32(w: number): string {
  return [w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
}

// Builds the CreateBoxMon ARMv4T Thumb hook routine:
// Entry: r2 = gSaveBlock2Ptr, r7 = boxMon ([r7,#0] = personality), r9 = &otId (sp+0x18).
// Re-executes the displaced playerTrainerId load, stores otId at [r9], then rerolls
// boxMon->personality up to `extraRolls` times until vanilla ((otId^pid)_lo ^ _hi) < 8.
export function assembleGbaRerollStub(
  stubRomOffset: number,
  randomRomOffset: number,
  returnRomOffset: number,
  extraRolls: number
): AssembledStub {
  if ((stubRomOffset & 3) !== 0) {
    throw new Error("L'adresse de la routine injectée doit être alignée sur 4 octets.");
  }

  const checkOff = 0x1e;
  const doneOff = 0x48;
  const bxR3Off = 0x54;
  const poolExtra = 0x58;
  const poolRand = 0x5c;
  const poolRet = 0x60;

  const randomThumbAddr = ((0x08000000 + randomRomOffset) | 1) >>> 0;
  const returnThumbAddr = ((0x08000000 + returnRomOffset) | 1) >>> 0;

  const out = new Uint8Array(0x64);
  const view = new DataView(out.buffer);
  const lines: AsmLine[] = [];

  const emit16 = (rel: number, hw: number, mnemonic: string, comment?: string) => {
    view.setUint16(rel, hw, true);
    lines.push({ offset: stubRomOffset + rel, hex: hex16(hw), mnemonic, comment });
  };

  const emitBL = (rel: number, targetRel: number, mnemonic: string, comment?: string) => {
    const bl = encodeThumbBL(rel, targetRel);
    out.set(bl, rel);
    lines.push({
      offset: stubRomOffset + rel,
      hex: Array.from(bl, (b) => b.toString(16).padStart(2, '0')).join(' '),
      mnemonic,
      comment,
    });
  };

  const emit32 = (rel: number, word: number, mnemonic: string, comment?: string) => {
    view.setUint32(rel, word >>> 0, true);
    lines.push({ offset: stubRomOffset + rel, hex: hex32(word), mnemonic, comment });
  };

  emit16(0x00, 0xb570, 'push {r4-r6, lr}');
  emit16(0x02, 0x7a94, 'ldrb r4, [r2, #0x0A]', 'playerTrainerId[0]');
  emit16(0x04, 0x7ad0, 'ldrb r0, [r2, #0x0B]');
  emit16(0x06, 0x0200, 'lsl r0, r0, #8');
  emit16(0x08, 0x4304, 'orr r4, r0');
  emit16(0x0a, 0x7b10, 'ldrb r0, [r2, #0x0C]');
  emit16(0x0c, 0x0400, 'lsl r0, r0, #16');
  emit16(0x0e, 0x4304, 'orr r4, r0');
  emit16(0x10, 0x7b50, 'ldrb r0, [r2, #0x0D]');
  emit16(0x12, 0x0600, 'lsl r0, r0, #24');
  emit16(0x14, 0x4304, 'orr r4, r0', 'r4 = OTID joueur 32-bit');
  emit16(0x16, 0x4648, 'mov r0, r9', 'r0 = &otId (sp+0x18)');
  emit16(0x18, 0x6004, 'str r4, [r0, #0]', 'stocke otId');
  emit16(0x1a, 0x683d, 'ldr r5, [r7, #0]', 'r5 = boxMon->personality');
  emit16(0x1c, encodeLdrPc(6, 0x1c, poolExtra), `ldr r6, =#${extraRolls}`, 'nb relances PID');

  emit16(0x1e, 0x1c20, 'mov r0, r4', 'check_shiny:');
  emit16(0x20, 0x4068, 'eor r0, r5', 'otId ^ pid');
  emit16(0x22, 0x0c01, 'lsr r1, r0, #16');
  emit16(0x24, 0x0400, 'lsl r0, r0, #16');
  emit16(0x26, 0x0c00, 'lsr r0, r0, #16');
  emit16(0x28, 0x4048, 'eor r0, r1', 'valeur shiny 16-bit');
  emit16(0x2a, 0x2808, 'cmp r0, #8', 'règle légale vanilla (< 8)');
  emit16(0x2c, encodeCondBranch(0xd3, 0x2c, doneOff), 'bcc done', 'shiny trouvé !');
  emit16(0x2e, 0x2e00, 'cmp r6, #0');
  emit16(0x30, encodeCondBranch(0xd0, 0x30, doneOff), 'beq done', 'plus de relances');
  emit16(0x32, 0x3e01, 'sub r6, #1');

  emit16(0x34, encodeLdrPc(3, 0x34, poolRand), `ldr r3, =0x${randomThumbAddr.toString(16)}`);
  emitBL(0x36, bxR3Off, 'bl _bx_r3', 'Random() -> PID bas');
  emit16(0x3a, 0x1c05, 'mov r5, r0');
  emit16(0x3c, encodeLdrPc(3, 0x3c, poolRand), `ldr r3, =0x${randomThumbAddr.toString(16)}`);
  emitBL(0x3e, bxR3Off, 'bl _bx_r3', 'Random() -> PID haut');
  emit16(0x42, 0x0400, 'lsl r0, r0, #16');
  emit16(0x44, 0x4305, 'orr r5, r0', 'nouveau PID 32-bit');
  emit16(0x46, encodeUncondBranch(0x46, checkOff), 'b check_shiny');

  emit16(0x48, 0x603d, 'str r5, [r7, #0]', 'done: écrit boxMon->personality');
  emit16(0x4a, 0xbc70, 'pop {r4-r6}');
  emit16(0x4c, 0xbc01, 'pop {r0}');
  emit16(0x4e, 0x4686, 'mov lr, r0', 'restaure lr');
  emit16(0x50, encodeLdrPc(3, 0x50, poolRet), `ldr r3, =0x${returnThumbAddr.toString(16)}`);
  emit16(0x52, 0x4718, 'bx r3', 'retour dans CreateBoxMon');
  emit16(0x54, 0x4718, 'bx r3', '_bx_r3 (veneer ARMv4T)');
  emit16(0x56, 0x46c0, 'nop', 'alignement 4 octets');

  emit32(poolExtra, extraRolls >>> 0, `.word 0x${(extraRolls >>> 0).toString(16)}`, `${extraRolls} relances`);
  emit32(poolRand, randomThumbAddr, `.word 0x${randomThumbAddr.toString(16)}`, 'Random() | 1');
  emit32(poolRet, returnThumbAddr, `.word 0x${returnThumbAddr.toString(16)}`, 'retour CreateBoxMon | 1');

  return { bytes: out, lines };
}

// 24-byte ARMv4T Thumb-1 restoring-division modulo 25 routine (Synchro/Everstone nature preservation):
// Input: r0 = unsigned 32-bit PID | Output: r1 = r0 % 25 | Clobbers: r0, r2, r3
export function assembleThumbMod25(): Uint8Array {
  const words = [
    0x2100, // mov r1, #0
    0x2220, // mov r2, #32
    0x0049, // .loop: lsl r1, r1, #1
    0x0fc3, // lsr r3, r0, #31
    0x4319, // orr r1, r3
    0x0040, // lsl r0, r0, #1
    0x2919, // cmp r1, #25
    0xd300, // bcc .no_sub
    0x3919, // sub r1, #25
    0x3a01, // .no_sub: sub r2, #1
    0xd1f6, // bne .loop
    0x4770, // bx lr
  ];
  const out = new Uint8Array(words.length * 2);
  const view = new DataView(out.buffer);
  words.forEach((w, i) => view.setUint16(i * 2, w, true));
  return out;
}

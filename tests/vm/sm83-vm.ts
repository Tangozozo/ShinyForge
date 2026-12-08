// Minimal Sharp SM83 (Game Boy Color) virtual machine for executing real assembled G2 shiny stubs.
// Zero dependencies; verifies DV legality, register integrity, and empirical shiny probability.

export interface Sm83VmOptions {
  codeBase: number;
  code: Uint8Array;
  a?: number;
  b?: number;
  c?: number;
  hl?: number;
  randomAddr: number;
  nextRandomByte: () => number;
}

export interface Sm83VmResult {
  a: number;
  b: number;
  c: number;
  hl: number;
  ram: Uint8Array;
  steps: number;
}

export function runSm83Stub(opts: Sm83VmOptions, maxSteps = 10_000): Sm83VmResult {
  const ram = new Uint8Array(0x10000);
  ram.set(opts.code, opts.codeBase);

  let a = (opts.a ?? 0) & 0xff;
  let b = (opts.b ?? 0) & 0xff;
  let c = (opts.c ?? 0) & 0xff;
  let hl = (opts.hl ?? 0xd000) & 0xffff;
  let pc = opts.codeBase & 0xffff;
  let flagZ = false;
  let flagC = false;
  let steps = 0;

  while (steps < maxSteps) {
    const op = ram[pc++];
    steps++;

    if (op === 0x00) {
      // nop
    } else if (op === 0x0e) {
      c = ram[pc++]; // ld c, n
    } else if (op === 0x20) {
      let e = ram[pc++];
      if (e & 0x80) e -= 0x100;
      if (!flagZ) pc = (pc + e) & 0xffff; // jr nz, e
    } else if (op === 0x22) {
      ram[hl] = a;
      hl = (hl + 1) & 0xffff; // ld [hl+], a
    } else if (op === 0x2b) {
      hl = (hl - 1) & 0xffff; // dec hl
    } else if (op === 0x38) {
      let e = ram[pc++];
      if (e & 0x80) e -= 0x100;
      if (flagC) pc = (pc + e) & 0xffff; // jr c, e
    } else if (op === 0x3e) {
      a = ram[pc++]; // ld a, n
    } else if (op === 0x47) {
      b = a; // ld b, a
    } else if (op === 0x4f) {
      c = a; // ld c, a
    } else if (op === 0x77) {
      ram[hl] = a; // ld [hl], a
    } else if (op === 0x80) {
      const sum = a + b;
      flagC = sum > 0xff;
      a = sum & 0xff;
      flagZ = a === 0; // add b
    } else if (op === 0xc9) {
      return { a, b, c, hl, ram, steps }; // ret
    } else if (op === 0xcd) {
      const target = ram[pc] | (ram[pc + 1] << 8);
      pc += 2;
      if (target !== (opts.randomAddr & 0xffff)) {
        throw new Error(`Sm83Vm unexpected CALL target $${target.toString(16)}`);
      }
      a = opts.nextRandomByte() & 0xff;
    } else if (op === 0xe6) {
      a &= ram[pc++];
      flagZ = a === 0;
      flagC = false; // and n
    } else if (op === 0xf6) {
      a |= ram[pc++];
      flagZ = a === 0;
      flagC = false; // or n
    } else if (op === 0xfe) {
      const n = ram[pc++];
      flagZ = a === n;
      flagC = a < n; // cp n
    } else {
      throw new Error(`Sm83Vm unsupported opcode 0x${op.toString(16)} @ $${(pc - 1).toString(16)}`);
    }
  }

  throw new Error(`Sm83Vm exceeded maxSteps (${maxSteps})`);
}

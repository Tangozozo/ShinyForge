// Minimal ARMv4T / ARM9 Thumb-1 virtual machine for executing real assembled ShinyForge stubs.
// Zero dependencies; verifies register/stack contracts, external call dispatch, and cycle budgets.

export interface ThumbVmMemory {
  base: number;
  data: Uint8Array;
}

export interface ThumbVmOptions {
  codeBase: number;
  code: Uint8Array;
  ramBase?: number;
  ramSize?: number;
  initialRegs?: Partial<Record<number, number>>;
  initialSp?: number;
  initialLr?: number;
  stopAddresses?: number[];
  hooks?: Record<number, (vm: ThumbVm) => void>;
  maxSteps?: number;
}

export interface ThumbVmResult {
  regs: Uint32Array;
  pc: number;
  steps: number;
  stopReason: 'stop-address' | 'bx-lr';
  ram: Uint8Array;
}

export class ThumbVm {
  readonly regs = new Uint32Array(16);
  readonly ramBase: number;
  readonly ram: Uint8Array;
  readonly ramView: DataView;
  readonly iwram = new Uint8Array(0x8000); // GBA 32 KB IWRAM @ 0x03000000
  readonly iwramView = new DataView(this.iwram.buffer);
  readonly codeBase: number;
  readonly code: Uint8Array;
  readonly codeView: DataView;
  readonly hooks = new Map<number, (vm: ThumbVm) => void>();
  readonly stopAddresses = new Set<number>();
  flagZ = false;
  flagC = false;
  flagN = false;
  steps = 0;

  constructor(opts: ThumbVmOptions) {
    this.codeBase = opts.codeBase >>> 0;
    this.code = opts.code;
    this.codeView = new DataView(opts.code.buffer, opts.code.byteOffset, opts.code.byteLength);
    this.ramBase = (opts.ramBase ?? 0x02000000) >>> 0;
    this.ram = new Uint8Array(opts.ramSize ?? 0x10000);
    this.ramView = new DataView(this.ram.buffer);

    if (opts.initialRegs) {
      for (const [k, v] of Object.entries(opts.initialRegs)) {
        if (v !== undefined) this.regs[Number(k)] = v >>> 0;
      }
    }
    this.regs[13] = (opts.initialSp ?? (this.ramBase + this.ram.length - 0x200)) >>> 0;
    this.regs[14] = (opts.initialLr ?? 0xfffffffe) >>> 0;
    this.regs[15] = this.codeBase;

    if (opts.stopAddresses) {
      for (const a of opts.stopAddresses) this.stopAddresses.add((a & ~1) >>> 0);
    }
    if (opts.hooks) {
      for (const [k, fn] of Object.entries(opts.hooks)) {
        this.hooks.set((Number(k) & ~1) >>> 0, fn);
      }
    }
  }

  readU8(addr: number): number {
    const a = addr >>> 0;
    if (a >= this.ramBase && a < this.ramBase + this.ram.length) {
      return this.ram[a - this.ramBase];
    }
    if (a >= this.codeBase && a < this.codeBase + this.code.length) {
      return this.code[a - this.codeBase];
    }
    throw new Error(`ThumbVm readU8 OOB @ 0x${a.toString(16)}`);
  }

  readU16(addr: number): number {
    const a = addr >>> 0;
    if (a === 0x04000006) return 175; // GBA REG_VCOUNT (inside post-VBlank safe window [170..185])
    if (a >= this.codeBase && a + 2 <= this.codeBase + this.code.length) {
      return this.codeView.getUint16(a - this.codeBase, true);
    }
    if (a >= this.ramBase && a + 2 <= this.ramBase + this.ram.length) {
      return this.ramView.getUint16(a - this.ramBase, true);
    }
    throw new Error(`ThumbVm readU16 OOB @ 0x${a.toString(16)}`);
  }

  readU32(addr: number): number {
    const a = (addr & ~3) >>> 0;
    if (a >= this.codeBase && a + 4 <= this.codeBase + this.code.length) {
      return this.codeView.getUint32(a - this.codeBase, true);
    }
    if (a >= this.ramBase && a + 4 <= this.ramBase + this.ram.length) {
      return this.ramView.getUint32(a - this.ramBase, true);
    }
    if (a >= 0x03000000 && a + 4 <= 0x03008000) {
      return this.iwramView.getUint32(a - 0x03000000, true);
    }
    throw new Error(`ThumbVm readU32 OOB @ 0x${a.toString(16)}`);
  }

  writeU32(addr: number, val: number): void {
    const a = (addr & ~3) >>> 0;
    if (a >= this.ramBase && a + 4 <= this.ramBase + this.ram.length) {
      this.ramView.setUint32(a - this.ramBase, val >>> 0, true);
      return;
    }
    if (a >= 0x03000000 && a + 4 <= 0x03008000) {
      this.iwramView.setUint32(a - 0x03000000, val >>> 0, true);
      return;
    }
    throw new Error(`ThumbVm writeU32 OOB @ 0x${a.toString(16)}`);
  }

  writeBytes(addr: number, bytes: Uint8Array): void {
    const a = addr >>> 0;
    if (a >= this.ramBase && a + bytes.length <= this.ramBase + this.ram.length) {
      this.ram.set(bytes, a - this.ramBase);
      return;
    }
    throw new Error(`ThumbVm writeBytes OOB @ 0x${a.toString(16)}`);
  }

  private setZN(v: number): void {
    const u = v >>> 0;
    this.flagZ = u === 0;
    this.flagN = (u & 0x80000000) !== 0;
  }

  private setCmp(a: number, b: number): void {
    const ua = a >>> 0;
    const ub = b >>> 0;
    const diff = (ua - ub) >>> 0;
    this.flagZ = diff === 0;
    this.flagN = (diff & 0x80000000) !== 0;
    this.flagC = ua >= ub;
  }

  run(maxSteps = 200_000): ThumbVmResult {
    const sentinelLr = (this.regs[14] & ~1) >>> 0;

    while (this.steps < maxSteps) {
      const pc = (this.regs[15] & ~1) >>> 0;
      if (this.stopAddresses.has(pc)) {
        return { regs: this.regs, pc, steps: this.steps, stopReason: 'stop-address', ram: this.ram };
      }
      if (pc === sentinelLr) {
        return { regs: this.regs, pc, steps: this.steps, stopReason: 'bx-lr', ram: this.ram };
      }
      const hook = this.hooks.get(pc);
      if (hook) {
        hook(this);
        this.regs[15] = (this.regs[14] & ~1) >>> 0;
        continue;
      }

      const insn = this.readU16(pc);
      this.regs[15] = (pc + 2) >>> 0;
      this.steps++;

      // 32-bit BL (0xF000..0xF7FF followed by 0xF800..0xFFFF)
      if ((insn & 0xf800) === 0xf000) {
        const lo = this.readU16(pc + 2);
        if ((lo & 0xf800) !== 0xf800) {
          throw new Error(`ThumbVm invalid BL second halfword 0x${lo.toString(16)} @ 0x${pc.toString(16)}`);
        }
        let off = ((insn & 0x7ff) << 12) | ((lo & 0x7ff) << 1);
        if (off & 0x400000) off -= 0x800000;
        this.regs[14] = ((pc + 4) | 1) >>> 0;
        this.regs[15] = (pc + 4 + off) >>> 0;
        continue;
      }

      // LSL / LSR imm5
      if ((insn & 0xf800) === 0x0000) {
        const imm5 = (insn >>> 6) & 31;
        const rm = (insn >>> 3) & 7;
        const rd = insn & 7;
        const res = (this.regs[rm] << imm5) >>> 0;
        this.regs[rd] = res;
        this.setZN(res);
      } else if ((insn & 0xf800) === 0x0800) {
        const imm5 = (insn >>> 6) & 31;
        const rm = (insn >>> 3) & 7;
        const rd = insn & 7;
        const res = imm5 === 0 ? 0 : (this.regs[rm] >>> imm5) >>> 0;
        this.regs[rd] = res;
        this.setZN(res);
      } else if ((insn & 0xfe00) === 0x1800) {
        // ADD Rd, Rn, Rm
        const rm = (insn >>> 6) & 7;
        const rn = (insn >>> 3) & 7;
        const rd = insn & 7;
        const res = (this.regs[rn] + this.regs[rm]) >>> 0;
        this.regs[rd] = res;
        this.setZN(res);
      } else if ((insn & 0xfe00) === 0x1c00) {
        // ADD Rd, Rn, #imm3 (imm3=0 is MOV Rd, Rn)
        const imm3 = (insn >>> 6) & 7;
        const rn = (insn >>> 3) & 7;
        const rd = insn & 7;
        const res = (this.regs[rn] + imm3) >>> 0;
        this.regs[rd] = res;
        this.setZN(res);
      } else if ((insn & 0xfe00) === 0x1e00) {
        // SUB Rd, Rn, #imm3
        const imm3 = (insn >>> 6) & 7;
        const rn = (insn >>> 3) & 7;
        const rd = insn & 7;
        this.setCmp(this.regs[rn], imm3);
        this.regs[rd] = (this.regs[rn] - imm3) >>> 0;
      } else if ((insn & 0xf800) === 0x2000) {
        // MOV Rd, #imm8
        const rd = (insn >>> 8) & 7;
        const imm8 = insn & 0xff;
        this.regs[rd] = imm8;
        this.setZN(imm8);
      } else if ((insn & 0xf800) === 0x2800) {
        // CMP Rn, #imm8
        const rn = (insn >>> 8) & 7;
        this.setCmp(this.regs[rn], insn & 0xff);
      } else if ((insn & 0xf800) === 0x3800) {
        // SUB Rd, #imm8
        const rd = (insn >>> 8) & 7;
        const imm8 = insn & 0xff;
        this.setCmp(this.regs[rd], imm8);
        this.regs[rd] = (this.regs[rd] - imm8) >>> 0;
      } else if ((insn & 0xfc00) === 0x4000) {
        // ALU register ops
        const op = (insn >>> 6) & 0xf;
        const rm = (insn >>> 3) & 7;
        const rd = insn & 7;
        if (op === 0x0) {
          this.regs[rd] = (this.regs[rd] & this.regs[rm]) >>> 0;
          this.setZN(this.regs[rd]);
        } else if (op === 0x1) {
          this.regs[rd] = (this.regs[rd] ^ this.regs[rm]) >>> 0;
          this.setZN(this.regs[rd]);
        } else if (op === 0xa) {
          this.setCmp(this.regs[rd], this.regs[rm]);
        } else if (op === 0xc) {
          this.regs[rd] = (this.regs[rd] | this.regs[rm]) >>> 0;
          this.setZN(this.regs[rd]);
        } else if (op === 0xd) {
          this.regs[rd] = Math.imul(this.regs[rd], this.regs[rm]) >>> 0;
          this.setZN(this.regs[rd]);
        } else if (op === 0xe) {
          this.regs[rd] = (this.regs[rd] & ~this.regs[rm]) >>> 0;
          this.setZN(this.regs[rd]);
        } else {
          throw new Error(`ThumbVm unsupported ALU op ${op} (0x${insn.toString(16)}) @ 0x${pc.toString(16)}`);
        }
      } else if ((insn & 0xff00) === 0x4600) {
        // MOV hi-reg (includes NOP 0x46C0)
        const h1 = (insn >>> 7) & 1;
        const h2 = (insn >>> 6) & 1;
        const rm = ((h2 << 3) | ((insn >>> 3) & 7)) & 15;
        const rd = ((h1 << 3) | (insn & 7)) & 15;
        this.regs[rd] = this.regs[rm] >>> 0;
      } else if ((insn & 0xff80) === 0x4700) {
        // BX Rm
        const rm = (insn >>> 3) & 15;
        this.regs[15] = (this.regs[rm] & ~1) >>> 0;
      } else if ((insn & 0xff80) === 0x4780) {
        // BLX Rm
        const rm = (insn >>> 3) & 15;
        const target = (this.regs[rm] & ~1) >>> 0;
        this.regs[14] = ((pc + 2) | 1) >>> 0;
        this.regs[15] = target;
      } else if ((insn & 0xf800) === 0x4800) {
        // LDR Rd, [PC, #imm8*4]
        const rd = (insn >>> 8) & 7;
        const imm8 = insn & 0xff;
        const addr = (((pc + 4) & ~3) + imm8 * 4) >>> 0;
        this.regs[rd] = this.readU32(addr);
      } else if ((insn & 0xf800) === 0x6000) {
        // STR Rd, [Rb, #imm5*4]
        const imm5 = (insn >>> 6) & 31;
        const rb = (insn >>> 3) & 7;
        const rd = insn & 7;
        this.writeU32(this.regs[rb] + imm5 * 4, this.regs[rd]);
      } else if ((insn & 0xf800) === 0x6800) {
        // LDR Rd, [Rb, #imm5*4]
        const imm5 = (insn >>> 6) & 31;
        const rb = (insn >>> 3) & 7;
        const rd = insn & 7;
        this.regs[rd] = this.readU32(this.regs[rb] + imm5 * 4);
      } else if ((insn & 0xf800) === 0x7800) {
        // LDRB Rd, [Rb, #imm5]
        const imm5 = (insn >>> 6) & 31;
        const rb = (insn >>> 3) & 7;
        const rd = insn & 7;
        this.regs[rd] = this.readU8(this.regs[rb] + imm5);
      } else if ((insn & 0xf800) === 0x8800) {
        // LDRH Rd, [Rb, #imm5*2]
        const imm5 = (insn >>> 6) & 31;
        const rb = (insn >>> 3) & 7;
        const rd = insn & 7;
        this.regs[rd] = this.readU16(this.regs[rb] + imm5 * 2);
      } else if ((insn & 0xf800) === 0x9000) {
        // STR Rd, [SP, #imm8*4]
        const rd = (insn >>> 8) & 7;
        const imm8 = insn & 0xff;
        this.writeU32(this.regs[13] + imm8 * 4, this.regs[rd]);
      } else if ((insn & 0xf800) === 0x9800) {
        // LDR Rd, [SP, #imm8*4]
        const rd = (insn >>> 8) & 7;
        const imm8 = insn & 0xff;
        this.regs[rd] = this.readU32(this.regs[13] + imm8 * 4);
      } else if ((insn & 0xfe00) === 0xb400) {
        // PUSH {rlist, lr?}
        const pushLr = (insn & 0x100) !== 0;
        const rlist = insn & 0xff;
        if (pushLr) {
          this.regs[13] = (this.regs[13] - 4) >>> 0;
          this.writeU32(this.regs[13], this.regs[14]);
        }
        for (let r = 7; r >= 0; r--) {
          if (rlist & (1 << r)) {
            this.regs[13] = (this.regs[13] - 4) >>> 0;
            this.writeU32(this.regs[13], this.regs[r]);
          }
        }
      } else if ((insn & 0xfe00) === 0xbc00) {
        // POP {rlist, pc?}
        const popPc = (insn & 0x100) !== 0;
        const rlist = insn & 0xff;
        for (let r = 0; r < 8; r++) {
          if (rlist & (1 << r)) {
            this.regs[r] = this.readU32(this.regs[13]);
            this.regs[13] = (this.regs[13] + 4) >>> 0;
          }
        }
        if (popPc) {
          const retAddr = this.readU32(this.regs[13]);
          this.regs[13] = (this.regs[13] + 4) >>> 0;
          this.regs[15] = (retAddr & ~1) >>> 0;
        }
      } else if ((insn & 0xf000) === 0xd000) {
        // Conditional branch B<cond>
        const cond = (insn >>> 8) & 0xf;
        let off = insn & 0xff;
        if (off & 0x80) off -= 0x100;
        let take = false;
        if (cond === 0x0) take = this.flagZ; // beq
        else if (cond === 0x1) take = !this.flagZ; // bne
        else if (cond === 0x2) take = this.flagC; // bcs
        else if (cond === 0x3) take = !this.flagC; // bcc
        else throw new Error(`ThumbVm unsupported B<cond=${cond}> @ 0x${pc.toString(16)}`);
        if (take) this.regs[15] = (pc + 4 + off * 2) >>> 0;
      } else if ((insn & 0xf800) === 0xe000) {
        // Unconditional branch B
        let off = insn & 0x7ff;
        if (off & 0x400) off -= 0x800;
        this.regs[15] = (pc + 4 + off * 2) >>> 0;
      } else {
        throw new Error(`ThumbVm unsupported opcode 0x${insn.toString(16)} @ 0x${pc.toString(16)}`);
      }
    }

    throw new Error(`ThumbVm exceeded maxSteps (${maxSteps})`);
  }
}

// Phase 1 VM verification suite: executes REAL assembled machine-code bytes for GBA (ARMv4T),
// NDS G4/G5 (ARM9 Thumb), and G2 GBC (Sharp SM83), plus ARM11/AArch64 instruction decoding.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assembleGbcEggShinyStub,
  assembleGbcShinyDvStub,
  computeGbcShinyThreshold,
} from '../src/core/asm/sm83.ts';
import { assembleGbaRerollStub, encodeThumbBL } from '../src/core/asm/thumb.ts';
import { UNBOUNDED_ROLLS } from '../src/core/constants.ts';
import { analyze3dsCode, encodeArmImm12, patch3dsCode, type CtrContainerInfo } from '../src/core/ctr/patcher.ts';
import {
  isLegalShinyG2,
  isLegalShinyPid,
  lcrngNext,
  simulateG3Method1Encounter,
} from '../src/core/legality.ts';
import { computeRerollPlan } from '../src/core/math.ts';
import { analyzeNdsArm9, parseNdsHeader, patchNdsArm9 } from '../src/core/nds/patcher.ts';
import { lz4CompressBlockSimple } from '../src/core/nx/lz4.ts';
import { NSO_HEADER_SIZE } from '../src/core/nx/nso.ts';
import { analyzeSwitchNso, encodeAArch64CmpImm12, patchSwitchNso } from '../src/core/nx/patcher.ts';
import { runSm83Stub } from './vm/sm83-vm.ts';
import { ThumbVm } from './vm/thumb-vm.ts';

function runGbaStubInVm(params: {
  stubBytes: Uint8Array;
  stubRomOffset: number;
  rngStateAddr: number;
  returnRomOffset: number;
  tid: number;
  sid: number;
  initialPid: number;
  rngSeed: number;
  rBase?: number;
  rBoxMon?: number;
}) {
  const codeBase = (0x08000000 + params.stubRomOffset) >>> 0;
  const returnAddr = (0x08000000 + params.returnRomOffset) >>> 0;
  const ramBase = 0x02000000;
  const saveBlock2Addr = ramBase + 0x0400;
  const boxMonAddr = ramBase + 0x0800;
  const initialSp = ramBase + 0x2000;
  const initialLr = 0x08001235;
  const rBase = params.rBase ?? 2;
  const rBoxMon = params.rBoxMon ?? 7;

  const initialRegs: Record<number, number> = {
    4: 0x11111111,
    5: 0x22222222,
    6: 0x33333333,
    8: 0x44444444,
    9: 0xdeadbeef, // Deliberately garbage to prove r9 is NOT used
    10: 0x55555555,
    11: 0x66666666,
    [rBase]: saveBlock2Addr,
    [rBoxMon]: boxMonAddr,
  };

  const vm = new ThumbVm({
    codeBase,
    code: params.stubBytes,
    ramBase,
    ramSize: 0x2800,
    initialRegs,
    initialSp,
    initialLr,
    stopAddresses: [returnAddr],
  });

  // Write playerTrainerId (TID | SID<<16) at gSaveBlock2 + 0x0A..0x0D and initial gRngValue
  const otid = ((params.tid & 0xffff) | ((params.sid & 0xffff) << 16)) >>> 0;
  vm.writeBytes(
    saveBlock2Addr + 0x0a,
    new Uint8Array([otid & 0xff, (otid >>> 8) & 0xff, (otid >>> 16) & 0xff, (otid >>> 24) & 0xff])
  );
  vm.writeU32(boxMonAddr, params.initialPid);
  vm.writeU32(params.rngStateAddr, params.rngSeed >>> 0);

  const res = vm.run(1_000_000);
  const finalSeed = vm.readU32(params.rngStateAddr);
  return {
    res,
    finalPid: vm.readU32(boxMonAddr),
    finalSeed,
    stackOtId: vm.readU32(initialSp + 0x18),
    otid,
    seedChanged: finalSeed !== (params.rngSeed >>> 0),
    initialSp,
    initialLr,
  };
}

test('Phase 1 VM (GBA): executes real Thumb stub, verifies AAPCS registers/stack, GCC rBase=r3 & 1/1 budget', () => {
  const stubOff = 0x1e0000;
  const rngStateAddr = 0x03005d80;
  const retOff = 0x018416;

  // 1. Vanilla rBase=r2, rOut=r1 at 1/1 guaranteed
  const stub1 = assembleGbaRerollStub(stubOff, rngStateAddr, retOff, UNBOUNDED_ROLLS);
  const run1 = runGbaStubInVm({
    stubBytes: stub1.bytes,
    stubRomOffset: stubOff,
    rngStateAddr,
    returnRomOffset: retOff,
    tid: 12345,
    sid: 54321,
    initialPid: 0x00000000,
    rngSeed: 0x13579bdf,
  });

  assert.equal(run1.res.stopReason, 'stop-address');
  assert.equal(isLegalShinyPid(12345, 54321, run1.finalPid, 8), true);
  assert.equal(run1.stackOtId, run1.otid);
  // Post-condition & AAPCS callee-saved register contract
  assert.equal(run1.res.regs[1], run1.otid);
  assert.equal(run1.res.regs[4], 0x11111111);
  assert.equal(run1.res.regs[5], 0x22222222);
  assert.equal(run1.res.regs[6], 0x33333333);
  assert.equal(run1.res.regs[8], 0x44444444);
  assert.equal(run1.res.regs[9], 0xdeadbeef);
  assert.equal(run1.res.regs[10], 0x55555555);
  assert.equal(run1.res.regs[11], 0x66666666);
  assert.equal(run1.res.regs[13], run1.initialSp);
  assert.equal(run1.res.regs[14], run1.initialLr);
  assert.ok(run1.res.steps < 600_000, `1/1 cycle budget reasonable (${run1.res.steps} instructions)`);

  // 2. Already shiny initial PID -> 0 rerolls, gRngValue untouched
  const alreadyShinyPid = ((12345 ^ 54321) | 0x00000000) >>> 0;
  const runAlready = runGbaStubInVm({
    stubBytes: stub1.bytes,
    stubRomOffset: stubOff,
    rngStateAddr,
    returnRomOffset: retOff,
    tid: 12345,
    sid: 54321,
    initialPid: alreadyShinyPid,
    rngSeed: 0x42424242,
  });
  assert.equal(runAlready.seedChanged, false);
  assert.equal(runAlready.finalPid, alreadyShinyPid);

  // 3. Parameterized GCC contract (rBase=r3, rOut=r0)
  const stubGcc = assembleGbaRerollStub(stubOff, rngStateAddr, retOff, UNBOUNDED_ROLLS, {
    rBase: 3,
    rBoxMon: 7,
    rOut: 0,
    otIdSpOffset: 0x18,
  });
  const runGcc = runGbaStubInVm({
    stubBytes: stubGcc.bytes,
    stubRomOffset: stubOff,
    rngStateAddr,
    returnRomOffset: retOff,
    tid: 7777,
    sid: 8888,
    initialPid: 0x12345678,
    rngSeed: 0xabcdef01,
    rBase: 3,
  });
  assert.equal(isLegalShinyPid(7777, 8888, runGcc.finalPid, 8), true);
  assert.equal(runGcc.stackOtId, runGcc.otid);
  assert.equal(runGcc.res.regs[0], runGcc.otid);
  assert.equal(runGcc.res.regs[13], runGcc.initialSp);
});

test('Phase 1 VM Differential (GBA): 1,000 seeds match simulateG3Method1Encounter bit-for-bit', () => {
  const stubOff = 0x1e0000;
  const rngStateAddr = 0x03005d80;
  const retOff = 0x018416;
  const extraRolls = computeRerollPlan(100, 8192).extraRolls;
  const stub = assembleGbaRerollStub(stubOff, rngStateAddr, retOff, extraRolls);
  const tid = 31415;
  const sid = 27182;

  for (let i = 0; i < 1000; i++) {
    const startSeed = (0x9e3779b9 * (i + 1)) >>> 0;
    const jsSim = simulateG3Method1Encounter(startSeed, tid, sid, extraRolls, false);

    // Compute initial PID the same way CreateBoxMon does before our hook (2 LCRNG calls)
    const s1 = lcrngNext(startSeed);
    const s2 = lcrngNext(s1);
    const initialPid = ((s1 >>> 16) | ((s2 >>> 16) << 16)) >>> 0;

    const vmRun = runGbaStubInVm({
      stubBytes: stub.bytes,
      stubRomOffset: stubOff,
      rngStateAddr,
      returnRomOffset: retOff,
      tid,
      sid,
      initialPid,
      rngSeed: s2,
    });

    assert.equal(vmRun.finalPid, jsSim.pid, `Mismatch at seed #${i}`);
    // Verify committed gRngValue produces exact Method 1 IV1/IV2
    const iv1 = lcrngNext(vmRun.finalSeed) >>> 16;
    const iv2 = lcrngNext(lcrngNext(vmRun.finalSeed)) >>> 16;
    assert.equal(iv1, jsSim.iv1, `Method 1 IV1 mismatch at seed #${i}`);
    assert.equal(iv2, jsSim.iv2, `Method 1 IV2 mismatch at seed #${i}`);
  }
});

test('Phase 1 VM Monte-Carlo (GBA): empirical shiny rate of real Thumb bytes within ±3.5σ', () => {
  const stubOff = 0x1e0000;
  const rngStateAddr = 0x03005d80;
  const retOff = 0x018416;
  const tid = 10001;
  const sid = 20002;
  const trials = 40_000;

  for (const targetDenom of [50, 100]) {
    const plan = computeRerollPlan(targetDenom, 8192);
    const stub = assembleGbaRerollStub(stubOff, rngStateAddr, retOff, plan.extraRolls);
    let seed = (0x12345678 ^ targetDenom) >>> 0;
    let shinies = 0;

    for (let t = 0; t < trials; t++) {
      seed = lcrngNext(seed);
      const lo = seed >>> 16;
      seed = lcrngNext(seed);
      const hi = seed >>> 16;
      const initPid = (lo | (hi << 16)) >>> 0;
      const run = runGbaStubInVm({
        stubBytes: stub.bytes,
        stubRomOffset: stubOff,
        rngStateAddr,
        returnRomOffset: retOff,
        tid,
        sid,
        initialPid: initPid,
        rngSeed: seed,
      });
      // Advance seed past calls consumed by VM (written to gRngValue)
      seed = run.finalSeed;
      if (isLegalShinyPid(tid, sid, run.finalPid, 8)) shinies++;
    }

    const expected = trials * plan.actualProbability;
    const sigma = Math.sqrt(expected * (1 - plan.actualProbability));
    assert.ok(
      Math.abs(shinies - expected) <= 3.5 * sigma,
      `GBA 1/${targetDenom}: got ${shinies}/${trials}, expected ${expected.toFixed(1)} ± ${(3.5 * sigma).toFixed(1)}`
    );
  }
});

test('Phase 1 VM (NDS G4 & G5): executes real assembled BoxPokemon_InitWith and CalcPID stubs', () => {
  // --- 1. NDS G4 (Platine-style) ---
  const g4Arm9 = new Uint8Array(0x8000);
  const g4RamBase = 0x02000000;
  g4Arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xbbc);
  const sdkStr =
    '[SDK+NINTENDO:DWC2.2.30008.080630.1906_DWC_2_2_PLUS8]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Abiosso:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) g4Arm9[0x0bc4 + i] = sdkStr.charCodeAt(i);
  g4Arm9.set([0x08, 0xb5, 0x04, 0x48, 0x00, 0x68], 0x4600);
  new DataView(g4Arm9.buffer).setUint32(0x4614, 0x021c0974, true); // &gSaveData
  g4Arm9.set([0x08, 0xb5, 0x01, 0x21], 0x4700);
  g4Arm9.set(encodeThumbBL(0x4704, 0x4618), 0x4704);
  g4Arm9.set([0x00, 0x1d, 0x08, 0xbd], 0x4708);
  const base4 = 0x5000;
  g4Arm9.set([0x0c, 0x98, 0x00, 0x28, 0x07, 0xd1], base4);
  g4Arm9.set(encodeThumbBL(base4 + 6, 0x4200), base4 + 6);
  g4Arm9.set([0x04, 0x1c], base4 + 10);
  g4Arm9.set(encodeThumbBL(base4 + 12, 0x4200), base4 + 12);
  g4Arm9.set([0x00, 0x04, 0x20, 0x43, 0x0d, 0x90, 0x28, 0x1c, 0x00, 0x21, 0x0d, 0xaa], base4 + 16);
  g4Arm9.set(encodeThumbBL(base4 + 28, 0x5800), base4 + 28);

  const g4Hdr = new Uint8Array(0x200);
  const g4Hv = new DataView(g4Hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) g4Hdr[off + i] = s.charCodeAt(i);
  }
  g4Hv.setUint32(0x20, 0x4000, true);
  g4Hv.setUint32(0x24, 0x02000800, true);
  g4Hv.setUint32(0x28, g4RamBase, true);
  g4Hv.setUint32(0x2c, g4Arm9.length, true);
  const g4Analysis = analyzeNdsArm9(parseNdsHeader(g4Hdr, 128 * 1024 * 1024), g4Arm9);
  const g4Patch = patchNdsArm9(g4Hdr, g4Arm9, g4Analysis, 1);

  const runG4 = (otIdType: number, gSaveDataVal: number, tid: number, sid: number) => {
    const ramBase = 0x02100000;
    const sp = ramBase + 0x8000;
    const pidSlot = ramBase + 0x1000;
    const trainerInfoAddr = ramBase + 0x2000;
    const gSaveDataPtr = 0x021c0974;
    let lcrngSeed = 0x2468ace1;
    let setValueCalled = false;

    const vm = new ThumbVm({
      codeBase: g4RamBase + 0x0bc4,
      code: g4Patch.stub.bytes,
      ramBase: 0x02100000,
      ramSize: 0xd0000,
      initialRegs: { 0: 0x02105000, 1: 2, 2: pidSlot },
      initialSp: sp,
      initialLr: 0x02005021,
      hooks: {
        [g4RamBase + 0x4200]: (m) => {
          lcrngSeed = lcrngNext(lcrngSeed);
          m.regs[0] = (lcrngSeed >>> 16) & 0xffff;
        },
        [g4RamBase + 0x4700]: (m) => {
          m.regs[0] = trainerInfoAddr;
        },
        [g4RamBase + 0x5800]: () => {
          setValueCalled = true;
        },
      },
    });
    vm.writeU32(pidSlot, 0x11223344);
    vm.writeU32(pidSlot + 4, otIdType);
    vm.writeU32(pidSlot + 8, ((tid & 0xffff) | ((sid & 0xffff) << 16)) >>> 0);
    vm.writeU32(gSaveDataPtr, gSaveDataVal);
    vm.writeU32(trainerInfoAddr + 0x10, ((tid & 0xffff) | ((sid & 0xffff) << 16)) >>> 0);

    vm.run(500_000);
    return { pid: vm.readU32(pidSlot), setValueCalled };
  };

  // NPC trainer (otIdType === 2): PID untouched, SetValue called
  const npcRes = runG4(2, 0x02150000, 1111, 2222);
  assert.equal(npcRes.pid, 0x11223344);
  assert.equal(npcRes.setValueCalled, true);

  // NULL *gSaveData guard (title screen): safe exit, PID untouched
  const nullSaveRes = runG4(0, 0, 1111, 2222);
  assert.equal(nullSaveRes.pid, 0x11223344);
  assert.equal(nullSaveRes.setValueCalled, true);

  // Starter/wild (otIdType === 0) with valid *gSaveData -> legal shiny < 8
  const wildG4Res = runG4(0, 0x02150000, 1111, 2222);
  assert.equal(isLegalShinyPid(1111, 2222, wildG4Res.pid, 8), true);
  assert.equal(wildG4Res.setValueCalled, true);

  // --- 2. NDS G5 (BW CalcPID) ---
  const g5Arm9 = new Uint8Array(0x8000);
  g5Arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xfcc);
  for (let i = 0; i < sdkStr.length; i++) g5Arm9[0x1050 + i] = sdkStr.charCodeAt(i);
  const tailOff = 0x5200;
  const hookOff = tailOff + 18;
  g5Arm9[hookOff - 0xb2] = 0x00;
  g5Arm9[hookOff - 0xb1] = 0x20;
  g5Arm9.set(encodeThumbBL(hookOff - 0xb0, 0x4100), hookOff - 0xb0);
  g5Arm9.set(
    [0x01, 0x20, 0x06, 0x99, 0x00, 0x04, 0x22, 0x1c, 0x02, 0x40, 0x09, 0x04, 0x8a, 0x42, 0x00, 0xd0, 0x44, 0x40, 0x20, 0x1c, 0xf8, 0xbd],
    tailOff
  );
  const g5Hdr = new Uint8Array(0x200);
  const g5Hv = new DataView(g5Hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON W'], [0x0c, 'IRAF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) g5Hdr[off + i] = s.charCodeAt(i);
  }
  g5Hv.setUint32(0x20, 0x4000, true);
  g5Hv.setUint32(0x28, 0x02004000, true);
  g5Hv.setUint32(0x2c, g5Arm9.length, true);
  const g5Analysis = analyzeNdsArm9(parseNdsHeader(g5Hdr, 128 * 1024 * 1024), g5Arm9);
  const g5LockedPatch = patchNdsArm9(g5Hdr, g5Arm9, g5Analysis, 1, { unlockShinyLocks: false });
  const g5UnlockedPatch = patchNdsArm9(g5Hdr, g5Arm9, g5Analysis, 1, { unlockShinyLocks: true });

  const runG5 = (stubBytes: Uint8Array, shinyMode: number, abilitySlot: 0 | 1, initPid: number) => {
    const ramBase = 0x02200000;
    const sp = ramBase + 0x4000;
    let rng = 0x89abcdef;
    const otid = ((3333 & 0xffff) | ((4444 & 0xffff) << 16)) >>> 0;
    const vm = new ThumbVm({
      codeBase: 0x02004000 + 0x1050,
      code: stubBytes,
      ramBase,
      initialRegs: { 4: initPid, 6: otid },
      initialSp: sp,
      initialLr: 0x02009999,
      stopAddresses: [0x02008888],
      hooks: {
        [0x02004000 + 0x4100]: (m) => {
          rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
          m.regs[0] = rng;
        },
      },
    });
    // Caller stack frame: pop {r3-r7, pc} consumes [sp+0..+20], [sp+0x18]=abilitySlot, [sp+0x1c]=shinyMode
    vm.writeU32(sp + 0x14, 0x02008889); // saved pc
    vm.writeU32(sp + 0x18, abilitySlot);
    vm.writeU32(sp + 0x1c, shinyMode);
    const out = vm.run(2_000_000);
    return out.regs[0];
  };

  // Shiny-locked (mode 0) stays untouched by default
  assert.equal(runG5(g5LockedPatch.stub.bytes, 0, 1, 0x123456ab), 0x123456ab);
  // Unlocked shiny-lock (mode 0) rerolls to legal shiny preserving gender 0xAB and ability bit 1
  const unlockedPid = runG5(g5UnlockedPatch.stub.bytes, 0, 1, 0x123456ab);
  assert.equal(isLegalShinyPid(3333, 4444, unlockedPid, 8), true);
  assert.equal(unlockedPid & 0xff, 0xab);
  assert.equal((unlockedPid >>> 16) & 1, 1);

  // Normal encounter (mode 2) preserves gender 0x42 and ability bit 0
  const normalG5Pid = runG5(g5LockedPatch.stub.bytes, 2, 0, 0x99887742);
  assert.equal(isLegalShinyPid(3333, 4444, normalG5Pid, 8), true);
  assert.equal(normalG5Pid & 0xff, 0x42);
  assert.equal((normalG5Pid >>> 16) & 1, 0);
});

test('Phase 1 VM (G2 GBC SM83): executes real wild & egg stubs + Monte-Carlo rate verification', () => {
  const randAddr = 0x2f79;
  let state = 0x5a3c91e7;
  const nextByte = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 24) & 0xff;
  };

  // 1. Guaranteed 1/1 wild stub
  const wild1 = assembleGbcShinyDvStub(0x7e00, randAddr, 65536);
  for (let i = 0; i < 50; i++) {
    const r = runSm83Stub({ codeBase: 0x7e00, code: wild1.bytes, randomAddr: randAddr, nextRandomByte: nextByte });
    assert.equal(isLegalShinyG2(r.b, r.c), true);
  }

  // 2. Guaranteed 1/1 egg stub writes legal shiny DVs to [wEggMonDVs[0..1]]
  const egg1 = assembleGbcEggShinyStub(0x7e40, randAddr, 65536);
  const eggRes = runSm83Stub({
    codeBase: 0x7e40,
    code: egg1.bytes,
    a: 0x55,
    b: 0x03,
    hl: 0xd201,
    randomAddr: randAddr,
    nextRandomByte: nextByte,
  });
  assert.equal(isLegalShinyG2(eggRes.ram[0xd200], eggRes.ram[0xd201]), true);

  // 3. Monte-Carlo on real 1/100 SM83 wild stub bytes
  const rate100 = computeGbcShinyThreshold(100);
  const wild100 = assembleGbcShinyDvStub(0x7e00, randAddr, rate100.threshold16);
  const trials = 40_000;
  let shinies = 0;
  for (let i = 0; i < trials; i++) {
    const r = runSm83Stub({ codeBase: 0x7e00, code: wild100.bytes, randomAddr: randAddr, nextRandomByte: nextByte });
    if (isLegalShinyG2(r.b, r.c)) shinies++;
  }
  const expected = trials * rate100.actualProbability;
  const sigma = Math.sqrt(expected * (1 - rate100.actualProbability));
  assert.ok(
    Math.abs(shinies - expected) <= 3.5 * sigma,
    `G2 1/100: got ${shinies}/${trials}, expected ${expected.toFixed(1)} ± ${(3.5 * sigma).toFixed(1)}`
  );
});

test('Phase 1 Decoder (3DS ARM11 & Switch AArch64): verifies patched instructions & intact IsRareColor < 16', () => {
  // 1. 3DS ARM11
  const code = new Uint8Array(0x4000);
  const cv = new DataView(code.buffer);
  const isRareOff = 0x1000;
  [0xe6ff3070, 0xe0230820, 0xe6ff2071, 0xe0200821, 0xe0200002, 0xe3500010, 0x33a00001, 0x23a00000, 0xe12fff1e].forEach(
    (w, i) => cv.setUint32(isRareOff + i * 4, w, true)
  );
  const blImm24 = (((isRareOff - (0x2000 + 8)) >> 2) & 0x00ffffff) >>> 0;
  cv.setUint32(0x2000, (0xeb000000 | blImm24) >>> 0, true);
  [0xe5d40023, 0xe2855001, 0xe1500005, 0xcaffffde].forEach((w, i) => cv.setUint32(0x2040 + i * 4, w, true));

  const info: CtrContainerInfo = {
    sourceKind: 'code.bin',
    titleId: '0004000000055d00',
    productCode: null,
    gameName: 'Pokémon X',
    gen: 6,
    encrypted: false,
    codeCompressed: false,
    codeOffsetInFile: 0,
    codeSizeInFile: code.length,
    fileSize: code.length,
  };
  const ctrAn = analyze3dsCode(info, code);
  const ctrRes = patch3dsCode(code, ctrAn, 100);
  // IsRareColor `cmp r0, #16` (0xe3500010) must never be modified by any hunk
  for (const h of ctrRes.hunks) {
    assert.ok(h.offset + h.after.length <= isRareOff || h.offset >= isRareOff + 36);
  }
  const patchedArm = new DataView(ctrRes.hunks[0].after.buffer).getUint32(0, true);
  const expectedImm = encodeArmImm12(computeRerollPlan(100, 4096).totalRolls).imm12;
  assert.equal(patchedArm, (0xe3a00000 | expectedImm) >>> 0); // mov r0, #41

  // 2. Switch AArch64
  const text = new Uint8Array(0x4000);
  const tv = new DataView(text.buffer);
  [0x4a404008, 0x4a414029, 0x4a090108, 0x12003d08, 0x7100411f, 0x1a9f27e0, 0xd65f03c0].forEach(
    (w, i) => tv.setUint32(0x400 + i * 4, w, true)
  );
  const imm26 = (((0x400 - 0x1000) / 4) & 0x03ffffff) >>> 0;
  tv.setUint32(0x1000, (0x94000000 | imm26) >>> 0, true);
  tv.setUint32(0x1020, 0x11000694, true); // add w20, w20, #1
  tv.setUint32(0x1024, 0x6b15029f, true); // cmp w20, w21
  tv.setUint32(0x1028, 0x54fffe8b, true); // b.lt -48 (wraps bl @ 0x1000)
  const comp = lz4CompressBlockSimple(text);
  const nso = new Uint8Array(NSO_HEADER_SIZE + comp.length);
  const nv = new DataView(nso.buffer);
  for (let i = 0; i < 4; i++) nso[i] = 'NSO0'.charCodeAt(i);
  nv.setUint32(0x0c, 1, true);
  nv.setUint32(0x10, NSO_HEADER_SIZE, true);
  nv.setUint32(0x18, text.length, true);
  nv.setUint32(0x60, comp.length, true);
  nso.set(comp, NSO_HEADER_SIZE);

  const nxAn = analyzeSwitchNso(nso);
  const nxRes = patchSwitchNso(nxAn, 100);
  for (const h of nxRes.hunks) {
    assert.ok(h.offset >= NSO_HEADER_SIZE + 0x1000); // IsRareColor @ +0x400 untouched
  }
  const patchedA64 = new DataView(nxRes.hunks[0].after.buffer).getUint32(0, true);
  assert.equal(patchedA64, encodeAArch64CmpImm12(20, 41));
});

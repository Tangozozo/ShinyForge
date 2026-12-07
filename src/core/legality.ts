// Phase 10 — PKHeX native legality validators & RNG simulators (G2 → G9).
// Verifies DV rules (G2), LCRNG Method 1 PID/IV/Nature correlation (G3/G4),
// gender/ability preservation (G5), and XORoshiro128+ (G8/G9 Switch).

const G2_SHINY_ATTACK_SET = new Set([2, 3, 6, 7, 10, 11, 14, 15]);

export function isLegalShinyG2(atkDefByte: number, spdSpcByte: number): boolean {
  const atk = (atkDefByte >>> 4) & 0xf;
  const def = atkDefByte & 0xf;
  const spd = (spdSpcByte >>> 4) & 0xf;
  const spc = spdSpcByte & 0xf;
  return def === 10 && spd === 10 && spc === 10 && G2_SHINY_ATTACK_SET.has(atk);
}

export function isLegalShinyPid(
  tid: number,
  sid: number,
  pid: number,
  threshold: 8 | 16
): boolean {
  const p = pid >>> 0;
  const xor = ((tid & 0xffff) ^ (sid & 0xffff) ^ (p & 0xffff) ^ (p >>> 16)) & 0xffff;
  return xor < threshold;
}

// Gen 3 & Gen 4 linear congruential PRNG (LCRNG)
export function lcrngNext(seed: number): number {
  return (Math.imul(seed >>> 0, 0x41c64e6d) + 0x6073) >>> 0;
}

export function lcrngHi16(seed: number): number {
  return (seed >>> 16) & 0xffff;
}

// Verify G3/G4 Method 1: 4 consecutive LCRNG draws produce (PID_lo, PID_hi, IV1, IV2)
export function verifyMethod1Correlation(
  seedBeforePid: number,
  pid: number,
  iv1: number,
  iv2: number
): boolean {
  const s1 = lcrngNext(seedBeforePid);
  const s2 = lcrngNext(s1);
  const s3 = lcrngNext(s2);
  const s4 = lcrngNext(s3);
  const expectedPid = ((lcrngHi16(s2) << 16) | lcrngHi16(s1)) >>> 0;
  return expectedPid === (pid >>> 0) && lcrngHi16(s3) === (iv1 & 0xffff) && lcrngHi16(s4) === (iv2 & 0xffff);
}

// Simulate G3 CreateBoxMon hook + subsequent Method 1 IV draws (optional Synchro/Everstone nature preservation)
export function simulateG3Method1Encounter(
  initialSeed: number,
  tid: number,
  sid: number,
  extraRolls: number,
  preserveNature = false
): {
  pid: number;
  iv1: number;
  iv2: number;
  shiny: boolean;
  origNature: number;
  finalNature: number;
  method1Valid: boolean;
  nextSeed: number;
} {
  let seed = initialSeed >>> 0;
  let seedBeforePid = seed;
  seed = lcrngNext(seed);
  const lo0 = lcrngHi16(seed);
  seed = lcrngNext(seed);
  const hi0 = lcrngHi16(seed);
  let pid = ((hi0 << 16) | lo0) >>> 0;
  const origNature = pid % 25;

  let rollsLeft = extraRolls;
  while (!isLegalShinyPid(tid, sid, pid, 8) && rollsLeft > 0) {
    if (rollsLeft !== 0xffffffff) rollsLeft--;
    do {
      seedBeforePid = seed;
      seed = lcrngNext(seed);
      const lo = lcrngHi16(seed);
      seed = lcrngNext(seed);
      const hi = lcrngHi16(seed);
      pid = ((hi << 16) | lo) >>> 0;
    } while (preserveNature && pid % 25 !== origNature);
  }

  // CreateBoxMon generates IV1 & IV2 from the exact next 2 LCRNG calls after our hook
  seed = lcrngNext(seed);
  const iv1 = lcrngHi16(seed);
  seed = lcrngNext(seed);
  const iv2 = lcrngHi16(seed);

  return {
    pid,
    iv1,
    iv2,
    shiny: isLegalShinyPid(tid, sid, pid, 8),
    origNature,
    finalNature: pid % 25,
    method1Valid: verifyMethod1Correlation(seedBeforePid, pid, iv1, iv2),
    nextSeed: seed,
  };
}

// Simulate Gen 5 CalcPID reroll stub (preserves gender byte 0..7 and ability slot bit 16)
export function simulateG5CalcPid(
  initialSeed: number,
  tid: number,
  sid: number,
  genderByte: number,
  abilitySlot: 0 | 1,
  extraRolls: number
): { pid: number; shiny: boolean; genderPreserved: boolean; abilityPreserved: boolean } {
  let seed = initialSeed >>> 0;
  const nextRand32 = () => {
    seed = lcrngNext(seed);
    const lo = lcrngHi16(seed);
    seed = lcrngNext(seed);
    const hi = lcrngHi16(seed);
    return ((hi << 16) | lo) >>> 0;
  };
  const applyConstraints = (raw: number) => {
    let p = ((raw & ~0xff) | (genderByte & 0xff)) >>> 0;
    const bit16 = (p >>> 16) & 1;
    if (bit16 !== abilitySlot) p = (p ^ 0x10000) >>> 0;
    return p;
  };

  let pid = applyConstraints(nextRand32());
  let rollsLeft = extraRolls;
  while (!isLegalShinyPid(tid, sid, pid, 8) && rollsLeft > 0) {
    if (rollsLeft !== 0xffffffff) rollsLeft--;
    pid = applyConstraints(nextRand32());
  }

  return {
    pid,
    shiny: isLegalShinyPid(tid, sid, pid, 8),
    genderPreserved: (pid & 0xff) === (genderByte & 0xff),
    abilityPreserved: ((pid >>> 16) & 1) === abilitySlot,
  };
}

// Nintendo Switch (Gen 8 & Gen 9) XORoshiro128+ 64-bit PRNG step
const MASK64 = 0xffffffffffffffffn;
const rotl64 = (x: bigint, k: bigint) => (((x << k) & MASK64) | (x >> (64n - k))) & MASK64;

export function xoroshiro128PlusNext(
  s0: bigint,
  s1: bigint
): { value: bigint; s0: bigint; s1: bigint } {
  const result = (s0 + s1) & MASK64;
  const t1 = s1 ^ s0;
  const nextS0 = rotl64(s0, 24n) ^ t1 ^ ((t1 << 16n) & MASK64);
  const nextS1 = rotl64(t1, 37n);
  return { value: result, s0: nextS0, s1: nextS1 };
}

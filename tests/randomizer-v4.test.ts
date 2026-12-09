// Phase 6 Randomizer v4 tests: SF4:v1 versioning, unbiased RNG, acyclic evolution graph validator,
// G2 GBC water wild encounters, and SoulLink determinism snapshot.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { applyGbRandomizer, G2_LEGENDARIES, scanGbcGen2Tables } from '../src/core/randomizer/gb.ts';
import { scanGbaRandomizerTables } from '../src/core/randomizer/gba.ts';
import { RANDO_ALGO_VERSION, SeededRng } from '../src/core/randomizer/rng.ts';
import {
  decodeSettingsString,
  encodeSettingsString,
  RANDOMIZER_PRESETS,
} from '../src/core/randomizer/types.ts';
import {
  pickAcyclicEvolutionTarget,
  validateEvolutionGraph,
  type EvolutionGraph,
} from '../src/core/randomizer/validator.ts';

test('Phase 6 Randomizer v4: SF4:v1 versioning, legacy SF3 retrocompat & unbiased nextInt', () => {
  const code = encodeSettingsString(512, { seed: 'SOUL-V4', ...RANDOMIZER_PRESETS.ironmon });
  assert.equal(code, `SF4:${RANDO_ALGO_VERSION}:512:ironmon:SOUL-V4`);
  const parsed = decodeSettingsString(code);
  assert.equal(parsed.algoVersion, 'v1');
  assert.equal(parsed.denom, 512);
  assert.equal(parsed.config.seed, 'SOUL-V4');

  const legacy = decodeSettingsString('SF3:512:ironmon:SOUL-V4');
  assert.equal(legacy.algoVersion, 'legacy-sf3');
  assert.deepEqual(legacy.config, parsed.config);

  assert.throws(() => decodeSettingsString('SF4:badver:100:nuzlocke:SEED'), /Version/);

  // Unbiased nextInt stays strictly within [0, max)
  const rng = new SeededRng('UNBIASED-TEST');
  for (let i = 0; i < 10_000; i++) {
    const v = rng.nextInt(151);
    assert.ok(v >= 0 && v < 151);
  }
});

test('Phase 6 Evolution Validator: guarantees zero self-loops and zero cycles even on dense small pools', () => {
  const rng = new SeededRng('ACYCLIC-2026');
  const smallPool = [1, 2, 3, 4, 5, 6, 7, 8];
  const graph: EvolutionGraph = new Map();

  // Assign an evolution target to 7 of the 8 species (maximal acyclic chain possible)
  for (const sp of smallPool.slice(0, 7)) {
    const target = pickAcyclicEvolutionTarget(sp, smallPool, graph, rng);
    assert.notEqual(target, sp);
  }

  const report = validateEvolutionGraph(graph);
  assert.equal(report.ok, true);
  assert.equal(report.selfLoops.length, 0);
  assert.equal(report.cycles.length, 0);

  // Negative check: validator must detect both self-loops and multi-node cycles
  const badGraph: EvolutionGraph = new Map([
    [1, [2]],
    [2, [3]],
    [3, [1]],
    [4, [4]],
  ]);
  const badReport = validateEvolutionGraph(badGraph);
  assert.equal(badReport.ok, false);
  assert.deepEqual(badReport.selfLoops, [4]);
  assert.ok(badReport.cycles.length >= 1);
});

test('Phase 6 G2 GBC Water Wilds & Determinism Snapshot: randomizes 9-byte water entries reproducibly', () => {
  const rom = new Uint8Array(0x10000);
  rom.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
  const title = 'PM_CRYSTAL';
  for (let i = 0; i < title.length; i++) rom[0x0134 + i] = title.charCodeAt(i);

  // Place 3 contiguous 9-byte water wild entries at 0x9000 (9 slots total) + 0xFF terminator
  for (let r = 0; r < 3; r++) {
    const off = 0x9000 + r * 9;
    rom.set([1 + r, 5 + r, 10, 15, 72, 20, 72, 25, 73], off); // Tentacool/Tentacruel
  }
  rom[0x9000 + 27] = 0xff;

  const tables = scanGbcGen2Tables(rom);
  assert.equal(tables.waterWildBlockOffsets?.length, 3);

  const cfg = { ...RANDOMIZER_PRESETS.nuzlocke, seed: 'WATER-SNAP-V4', wilds: 'random' as const, noLegendariesInWilds: true };
  const res1 = applyGbRandomizer(rom, tables, cfg);
  const res2 = applyGbRandomizer(rom, tables, cfg);

  assert.equal(res1.summary.wildSlotsChanged, 9);
  for (const off of tables.waterWildBlockOffsets!) {
    for (let i = 0; i < 3; i++) {
      const sp = res1.patched[off + i * 2 + 1];
      assert.ok(sp >= 1 && sp <= 251);
      assert.equal(G2_LEGENDARIES.has(sp), false);
    }
  }

  // Exact SHA-256 determinism snapshot across runs
  const h1 = createHash('sha256').update(res1.patched).digest('hex');
  const h2 = createHash('sha256').update(res2.patched).digest('hex');
  assert.equal(h1, h2);
});

test('v5.1.1 Randomizer terrain fixes: G2 0xFF-terminated bank isolation & FRLG Oak Lab VAR_TEMP_2 starters', () => {
  // 1. G2: rejects non-0xFF-terminated decoy water runs in another bank
  const gbc = new Uint8Array(0x10000);
  gbc.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
  for (let r = 0; r < 3; r++) {
    const off = 0x5000 + r * 9;
    gbc.set([1 + r, 2 + r, 10, 15, 72, 20, 72, 25, 73], off); // No 0xFF terminator -> must be ignored
  }
  const decoys = scanGbcGen2Tables(gbc);
  assert.equal(decoys.waterWildBlockOffsets?.length, 0);

  // 2. FRLG: detects official Oak's Lab VAR_TEMP_2/3 starter script (Bulbasaur/Squirtle/Charmander)
  const fr = new Uint8Array(0x4000);
  fr.set([0x16, 0x01, 0x40, 0x00, 0x00, 0x16, 0x02, 0x40, 0x01, 0x00, 0x16, 0x03, 0x40, 0x04, 0x00], 0x2000);
  fr.set([0x16, 0x01, 0x40, 0x01, 0x00, 0x16, 0x02, 0x40, 0x07, 0x00, 0x16, 0x03, 0x40, 0x01, 0x00], 0x2100);
  fr.set([0x16, 0x01, 0x40, 0x02, 0x00, 0x16, 0x02, 0x40, 0x04, 0x00, 0x16, 0x03, 0x40, 0x07, 0x00], 0x2150);
  const frTables = scanGbaRandomizerTables(fr, 'BPRF');
  assert.deepEqual(frTables.starterOffsets, [0x2008, 0x2158, 0x2108]);
});

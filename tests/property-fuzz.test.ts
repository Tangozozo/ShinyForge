// Phase 2 Property-Based Testing & Structured Fuzzing suite (zero external dependencies).
// Deterministic seeded PRNG ensures 100% reproducible failures across local runs and CI.

import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCrc32, encodeBpsPatch } from '../src/core/bps.ts';
import { readAscii, readAsciiDiagnostic } from '../src/core/bytes.ts';
import { parse3dsHeader } from '../src/core/ctr/patcher.ts';
import { GBA_STUB_SIZE } from '../src/core/asm/thumb.ts';
import { analyzeGbaRom, findRomPointerIntoRange } from '../src/core/gba/patcher.ts';
import { analyzeGbcRom } from '../src/core/gbc/patcher.ts';
import { encodeIpsPatch, type PatchHunk } from '../src/core/ips.ts';
import { blzCompress, blzDecompressInPlace } from '../src/core/nds/blz.ts';
import { parseNarc } from '../src/core/nds/narc.ts';
import { parseNdsHeader } from '../src/core/nds/patcher.ts';
import { lz4CompressBlock, lz4DecompressBlock } from '../src/core/nx/lz4.ts';
import { analyzeSwitchNso } from '../src/core/nx/patcher.ts';
import { SeededRng } from '../src/core/randomizer/rng.ts';

// Independent IPS applier for property-based round-trip verification
function applyIpsIndependent(source: Uint8Array, patch: Uint8Array): Uint8Array {
  assert.equal(new TextDecoder().decode(patch.subarray(0, 5)), 'PATCH');
  const out = new Uint8Array(source);
  let pos = 5;
  while (pos + 3 <= patch.length) {
    if (patch[pos] === 0x45 && patch[pos + 1] === 0x4f && patch[pos + 2] === 0x46) {
      assert.equal(pos + 3, patch.length, 'Unexpected trailing bytes after IPS EOF');
      return out;
    }
    const off = (patch[pos] << 16) | (patch[pos + 1] << 8) | patch[pos + 2];
    const size = (patch[pos + 3] << 8) | patch[pos + 4];
    pos += 5;
    if (size === 0) {
      const rleLen = (patch[pos] << 8) | patch[pos + 1];
      const val = patch[pos + 2];
      pos += 3;
      out.fill(val, off, off + rleLen);
    } else {
      out.set(patch.subarray(pos, pos + size), off);
      pos += size;
    }
  }
  throw new Error('IPS patch terminated without EOF marker');
}

// Independent BPS v1 applier verifying source/target/patch CRC-32s
function applyBpsIndependent(source: Uint8Array, patch: Uint8Array): Uint8Array {
  assert.equal(new TextDecoder().decode(patch.subarray(0, 4)), 'BPS1');
  const dv = new DataView(patch.buffer, patch.byteOffset, patch.byteLength);
  const bodyEnd = patch.length - 12;
  assert.equal(dv.getUint32(patch.length - 4, true), computeCrc32(patch.subarray(0, patch.length - 4)));

  let pos = 4;
  const readVli = () => {
    let data = 0;
    let shift = 1;
    while (true) {
      const x = patch[pos++];
      data += (x & 0x7f) * shift;
      if (x & 0x80) break;
      shift *= 128;
      data += shift;
    }
    return data;
  };
  const srcSize = readVli();
  const dstSize = readVli();
  const metaLen = readVli();
  pos += metaLen;
  assert.equal(srcSize, source.length);
  const out = new Uint8Array(dstSize);
  let outOff = 0;
  while (pos < bodyEnd) {
    const cmd = readVli();
    const action = cmd & 3;
    const len = Math.floor(cmd / 4) + 1;
    if (action === 0) {
      out.set(source.subarray(outOff, outOff + len), outOff);
      outOff += len;
    } else if (action === 1) {
      out.set(patch.subarray(pos, pos + len), outOff);
      pos += len;
      outOff += len;
    } else {
      throw new Error(`Unsupported BPS action ${action}`);
    }
  }
  assert.equal(dv.getUint32(bodyEnd, true), computeCrc32(source));
  assert.equal(dv.getUint32(bodyEnd + 4, true), computeCrc32(out));
  return out;
}

test('Phase 2 Property (IPS): 200 seeded random hunk sets (unsorted, contiguous & EOF boundary) round-trip', () => {
  const rng = new SeededRng('PROP-IPS-2026');
  const baseRom = new Uint8Array(0x455200);
  for (let i = 0; i < baseRom.length; i++) baseRom[i] = (i * 31) & 0xff;

  for (let trial = 0; trial < 200; trial++) {
    const count = 1 + rng.nextInt(8);
    // Generate non-overlapping intervals, deliberately clustering some trials around 0x454F46 ("EOF")
    const nearEof = trial % 4 === 0;
    const hunks: PatchHunk[] = [];
    let cursor = nearEof ? 0x454f30 : rng.nextInt(0x1000);

    for (let k = 0; k < count; k++) {
      const gap = rng.nextInt(4) === 0 ? 0 : 1 + rng.nextInt(nearEof ? 12 : 200);
      cursor += gap;
      const len = 1 + rng.nextInt(nearEof ? 24 : 120);
      if (cursor + len >= baseRom.length) break;
      const after = new Uint8Array(len);
      for (let j = 0; j < len; j++) after[j] = rng.nextInt(256);
      hunks.push({
        offset: cursor,
        label: `h${k}`,
        before: baseRom.slice(cursor, cursor + len),
        after,
      });
      cursor += len;
    }

    // Shuffle hunk order to test normalizeHunks sorting
    for (let i = hunks.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      [hunks[i], hunks[j]] = [hunks[j], hunks[i]];
    }

    const expected = new Uint8Array(baseRom);
    for (const h of hunks) expected.set(h.after, h.offset);

    const patch = encodeIpsPatch(hunks, baseRom);
    const applied = applyIpsIndependent(baseRom, patch);
    assert.deepEqual(applied, expected, `IPS mismatch on trial ${trial}`);
  }
});

test('Phase 2 Property (BPS): 100 seeded random hunk sets round-trip + CRC-32 corruption detection', () => {
  const rng = new SeededRng('PROP-BPS-2026');
  const src = new Uint8Array(8192);
  for (let i = 0; i < src.length; i++) src[i] = rng.nextInt(256);

  for (let trial = 0; trial < 100; trial++) {
    const hunks: PatchHunk[] = [];
    let cursor = rng.nextInt(64);
    const count = 1 + rng.nextInt(10);
    for (let k = 0; k < count; k++) {
      cursor += rng.nextInt(3) === 0 ? 0 : 1 + rng.nextInt(300);
      const len = 1 + rng.nextInt(150);
      if (cursor + len >= src.length) break;
      const after = new Uint8Array(len);
      for (let j = 0; j < len; j++) after[j] = rng.nextInt(256);
      hunks.push({ offset: cursor, label: `b${k}`, before: src.slice(cursor, cursor + len), after });
      cursor += len;
    }
    const dst = new Uint8Array(src);
    for (const h of hunks) dst.set(h.after, h.offset);

    const patch = encodeBpsPatch(src, dst, hunks);
    const applied = applyBpsIndependent(src, patch);
    assert.deepEqual(applied, dst, `BPS mismatch on trial ${trial}`);

    // Flipping 1 bit in patch footer must fail CRC check
    if (trial === 0) {
      const corrupted = new Uint8Array(patch);
      corrupted[corrupted.length - 1] ^= 0x01;
      assert.throws(() => applyBpsIndependent(src, corrupted));
    }
  }
});

test('Phase 2 Property (BLZ & LZ4): 100 BLZ in-place & 120 LZ4 back-reference round-trips', () => {
  const rng = new SeededRng('PROP-CODEC-2026');

  // 1. BLZ in-place round-trip across repetitive, mixed, and incompressible buffers
  for (let trial = 0; trial < 100; trial++) {
    const keepPrefix = trial % 3 === 0 ? 0x100 : 0;
    const size = keepPrefix + 32 + rng.nextInt(2048);
    const raw = new Uint8Array(size);
    const mode = trial % 4;
    for (let i = 0; i < size; i++) {
      if (mode === 0) raw[i] = rng.nextInt(4); // highly compressible
      else if (mode === 1) raw[i] = i % 17; // periodic
      else if (mode === 2) raw[i] = i < size / 2 ? rng.nextInt(256) : rng.nextInt(3); // mixed
      else raw[i] = rng.nextInt(256); // incompressible
    }
    if (mode === 3) {
      // Pure incompressible data must cleanly reject expansion rather than emit corrupt BLZ
      assert.throws(() => blzCompress(raw, keepPrefix), /incompressibles/);
      continue;
    }
    const comp = blzCompress(raw, keepPrefix);
    const restored = blzDecompressInPlace(comp);
    assert.deepEqual(restored, raw, `BLZ in-place mismatch on trial ${trial}`);
  }

  // 2. LZ4 full back-reference round-trip (exercises match copy, overlap copy, extended lengths)
  let compressedAtLeastOnce = false;
  for (let trial = 0; trial < 120; trial++) {
    const size = 1 + rng.nextInt(4096);
    const raw = new Uint8Array(size);
    const mode = trial % 4;
    for (let i = 0; i < size; i++) {
      if (mode === 0) raw[i] = 0x5a; // extreme RLE overlap match
      else if (mode === 1) raw[i] = (i % 13) + 1; // periodic back-references
      else if (mode === 2) raw[i] = (i & 32) ? rng.nextInt(256) : (i % 5); // mixed
      else raw[i] = rng.nextInt(256); // random
    }
    const comp = lz4CompressBlock(raw);
    if (mode === 0 && size > 64 && comp.length < raw.length / 4) compressedAtLeastOnce = true;
    const restored = lz4DecompressBlock(comp, raw.length);
    assert.deepEqual(restored, raw, `LZ4 mismatch on trial ${trial}`);
  }
  assert.equal(compressedAtLeastOnce, true, 'LZ4 compressor must emit real back-reference matches');

  // Corrupted LZ4 streams must throw clean Errors
  assert.throws(() => lz4DecompressBlock(new Uint8Array([0x10, 0xaa, 0x00, 0x00]), 10), /Offset LZ4 invalide/);
  assert.throws(() => lz4DecompressBlock(new Uint8Array([0x10, 0xaa, 0x05, 0x00]), 10), /Offset LZ4 invalide/);
  assert.throws(() => lz4DecompressBlock(new Uint8Array([0x10, 0xaa]), 10), /incomplet/);
});

test('Phase 2 Structured Fuzzing: 600 valid-header + mutated-field inputs across 5 formats never crash or hang', () => {
  const rng = new SeededRng('STRUCT-FUZZ-2026');
  const extremeU32 = [0, 1, 4, 0x100, 0x200, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff];
  const pickExtreme = () => (rng.nextInt(2) === 0 ? rng.pick(extremeU32) : rng.nextInt(0x200000));

  const runSafe = (fn: () => void, label: string) => {
    const t0 = performance.now();
    try {
      fn();
    } catch (err) {
      assert.ok(err instanceof Error, `${label} threw non-Error: ${String(err)}`);
    }
    const dt = performance.now() - t0;
    assert.ok(dt < 100, `${label} took too long (${dt.toFixed(1)} ms)`);
  };

  // 1. Structured NSO0 + LZ4 mutations (150 cases)
  for (let i = 0; i < 150; i++) {
    const buf = new Uint8Array(0x100 + rng.nextInt(256));
    buf.set([0x4e, 0x53, 0x4f, 0x30], 0); // "NSO0"
    const dv = new DataView(buf.buffer);
    dv.setUint32(0x0c, rng.nextInt(8), true); // flags
    dv.setUint32(0x10, pickExtreme(), true); // textFileOff
    dv.setUint32(0x18, pickExtreme(), true); // textDecompSize
    dv.setUint32(0x60, pickExtreme(), true); // textCompSize
    for (let j = 0x100; j < buf.length; j++) buf[j] = rng.nextInt(256);
    runSafe(() => analyzeSwitchNso(buf), `NSO0#${i}`);
  }

  // 2. Structured 3DS NCSD/NCCH/ExeFS mutations (150 cases)
  for (let i = 0; i < 150; i++) {
    const buf = new Uint8Array(0x1000);
    buf.set([0x4e, 0x43, 0x53, 0x44], 0x100); // "NCSD"
    const dv = new DataView(buf.buffer);
    dv.setUint32(0x120, rng.nextInt(4), true); // part0 media units
    const p0 = dv.getUint32(0x120, true) * 0x200;
    if (p0 + 0x200 <= buf.length) {
      buf.set([0x4e, 0x43, 0x43, 0x48], p0 + 0x100); // "NCCH"
      dv.setUint32(p0 + 0x1a0, rng.nextInt(8), true); // exefs offset
      dv.setUint32(p0 + 0x1a4, pickExtreme(), true); // exefs size
    }
    runSafe(() => parse3dsHeader(buf, buf.length + rng.nextInt(0x1000)), `3DS#${i}`);
  }

  // 3. Structured NDS header & NARC mutations (150 cases)
  for (let i = 0; i < 150; i++) {
    const hdr = new Uint8Array(0x200);
    const dv = new DataView(hdr.buffer);
    dv.setUint32(0x20, pickExtreme(), true); // arm9Offset
    dv.setUint32(0x28, 0x02000000, true);
    dv.setUint32(0x2c, pickExtreme(), true); // arm9Size
    runSafe(() => parseNdsHeader(hdr, 0x100000), `NDS#${i}`);

    const narc = new Uint8Array(64 + rng.nextInt(128));
    narc.set([0x4e, 0x41, 0x52, 0x43], 0); // "NARC"
    const nv = new DataView(narc.buffer);
    nv.setUint16(0x0c, 16, true);
    narc.set([0x42, 0x54, 0x41, 0x46], 16); // "BTAF"
    nv.setUint32(20, pickExtreme(), true);
    nv.setUint32(24, rng.nextInt(10000), true);
    runSafe(() => parseNarc(narc), `NARC#${i}`);
  }

  // 4. Structured GBA & GBC valid-logo mutations (150 cases)
  for (let i = 0; i < 75; i++) {
    const gba = new Uint8Array(0x4000);
    gba.set([0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21], 0x04);
    for (let j = 0xa0; j < 0xc0; j++) gba[j] = rng.nextInt(256);
    runSafe(() => analyzeGbaRom(gba), `GBA#${i}`);

    const gbc = new Uint8Array(0x8000);
    gbc.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
    for (let j = 0x0134; j < 0x0144; j++) gbc[j] = rng.nextInt(256);
    runSafe(() => analyzeGbcRom(gbc), `GBC#${i}`);
  }
});

test('Phase 2 Hardening: GBA free-space pointer guard & readAsciiDiagnostic non-printable bytes', () => {
  // 1. GBA free-space pointer guard detects 0x08xxxxxx reference into candidate 0xFF block
  const rom = new Uint8Array(0x40000);
  rom.fill(0xff);
  rom.fill(0x00, 0, 0x20000);
  rom.set([0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21], 0x04);
  for (const [off, s] of [[0xa0, 'POKEMON EMER'], [0xac, 'BPEF'], [0xb0, '01']] as const) {
    for (let i = 0; i < s.length; i++) rom[off + i] = s.charCodeAt(i);
  }
  const cleanAn = analyzeGbaRom(rom);
  assert.ok(cleanAn.freeSpaceOffset !== null);
  assert.equal(findRomPointerIntoRange(rom, cleanAn.freeSpaceOffset, GBA_STUB_SIZE), null);

  // Inject a ROM pointer targeting `0x08000000 + freeSpaceOffset + 4`:
  // findFreeSpace must skip the referenced block and pick a clean one instead
  new DataView(rom.buffer).setUint32(0x1000, (0x08000000 + cleanAn.freeSpaceOffset + 4) >>> 0, true);
  assert.equal(findRomPointerIntoRange(rom, cleanAn.freeSpaceOffset, GBA_STUB_SIZE), 0x1000);
  const relocatedAn = analyzeGbaRom(rom);
  assert.ok(relocatedAn.freeSpaceOffset !== null && relocatedAn.freeSpaceOffset !== cleanAn.freeSpaceOffset);
  assert.equal(findRomPointerIntoRange(rom, relocatedAn.freeSpaceOffset, GBA_STUB_SIZE), null);
  assert.ok(!relocatedAn.warnings.some((w) => w.includes('pointeur ROM')));

  // When ONLY one 0xFF block exists and is referenced, fallback warns explicitly
  const tightRom = new Uint8Array(0x4000);
  tightRom.set(rom.subarray(0, 0x100));
  tightRom.fill(0xff, 0x3ec0, 0x3fc0);
  const tightAn = analyzeGbaRom(tightRom);
  assert.ok(tightAn.freeSpaceOffset !== null);
  new DataView(tightRom.buffer).setUint32(0x1000, (0x08000000 + tightAn.freeSpaceOffset + 4) >>> 0, true);
  const warnedAn = analyzeGbaRom(tightRom);
  assert.ok(warnedAn.warnings.some((w) => w.includes('pointeur ROM à 0x1000')));

  // 2. readAsciiDiagnostic preserves non-printable bytes as \xNN while readAscii strips them
  const hdr = new Uint8Array([0x50, 0x4b, 0x01, 0xff, 0x4d, 0x00]);
  assert.equal(readAscii(hdr, 0, 6), 'PKM');
  assert.equal(readAsciiDiagnostic(hdr, 0, 6), 'PK\\x01\\xffM');
});

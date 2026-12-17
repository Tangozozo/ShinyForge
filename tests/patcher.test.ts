import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleThumbMod25 } from '../src/core/asm/thumb.ts';
import { computeCrc32, encodeBpsPatch } from '../src/core/bps.ts';
import { GBA_STUB_POOL_EXTRA, GBA_STUB_POOL_MAGIC } from '../src/core/asm/thumb.ts';
import { GBA_STUB_MAGIC, UNBOUNDED_ROLLS } from '../src/core/constants.ts';
import { normalizeHunks } from '../src/core/hunks.ts';
import { createSafeStorage } from '../src/core/storage.ts';
import {
  isLegalShinyG2,
  isLegalShinyPid,
  simulateG3Method1Encounter,
  simulateG5CalcPid,
  xoroshiro128PlusNext,
} from '../src/core/legality.ts';
import {
  analyze3dsCode,
  autoDecompress3dsCode,
  encodeArmImm12,
  parse3dsHeader,
  parse3dsHeaderFromSlices,
  patch3dsCode,
  type CtrContainerInfo,
} from '../src/core/ctr/patcher.ts';
import {
  buildGbaDiagnostic,
  buildNdsDiagnostic,
  computeSha256Hex,
  formatDiagnosticMarkdown,
} from '../src/core/diagnostic.ts';
import { encodeIpsPatch } from '../src/core/ips.ts';
import { analyzeGbaRom, parseGbaHeader, patchGbaRom } from '../src/core/gba/patcher.ts';
import {
  analyzeGbcRom,
  computeGbGlobalChecksum,
  parseGbcHeader,
  patchGbcRom,
} from '../src/core/gbc/patcher.ts';
import { computeRerollPlan } from '../src/core/math.ts';
import {
  blzCompress,
  blzDecompress,
  blzDecompressInPlace,
  computeNdsCrc16,
  findCompStaticEndOffset,
} from '../src/core/nds/blz.ts';
import {
  buildPatchedOverlayHunks,
  loadNdsOverlayTableFromSlices,
  readOverlayDecompressed,
} from '../src/core/nds/overlays.ts';
import { analyzeNdsArm9, parseNdsHeader, patchNdsArm9 } from '../src/core/nds/patcher.ts';
import { lz4CompressBlockSimple, lz4DecompressBlock } from '../src/core/nx/lz4.ts';
import { NSO_HEADER_SIZE, parseNsoHeader } from '../src/core/nx/nso.ts';
import {
  analyzeSwitchNso,
  encodeAArch64CmpImm12,
  encodeAArch64MovzImm16,
  patchSwitchNso,
} from '../src/core/nx/patcher.ts';
import { findAllPatterns, findPattern, parseHexPattern } from '../src/core/plugins/matcher.ts';
import {
  applyGbRandomizer,
  detectGbGen1Header,
  G1_DEX_TO_INTERNAL,
  G2_LEGENDARIES,
  scanGbcGen2Tables,
  scanGbGen1Tables,
} from '../src/core/randomizer/gb.ts';
import {
  applyGbaRandomizer,
  isValidGen3Species,
  scanGbaRandomizerTables,
} from '../src/core/randomizer/gba.ts';
import {
  applyNdsRandomizerFromSlices,
  indexNdsRandomizerNarcs,
} from '../src/core/randomizer/nds.ts';
import { SeededRng } from '../src/core/randomizer/rng.ts';
import {
  decodeSettingsString,
  encodeSettingsString,
  matchRandomizerPreset,
  RANDOMIZER_PRESETS,
} from '../src/core/randomizer/types.ts';

function createFixtureGbaRom(): Uint8Array {
  const rom = new Uint8Array(256 * 1024);
  rom.fill(0xff);
  rom.fill(0x00, 0, 0x20000);
  rom.set([0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21], 0x04);
  for (const [off, s] of [[0xa0, 'POKEMON EMER'], [0xac, 'BPEF'], [0xb0, '01']] as const) {
    for (let i = 0; i < s.length; i++) rom[off + i] = s.charCodeAt(i);
  }
  const view = new DataView(rom.buffer);
  const randOff = 0x002e00;
  view.setUint16(randOff + 0x00, 0x4a06, true);
  view.setUint16(randOff + 0x02, 0x6811, true);
  view.setUint32(randOff + 0x14, 0x03005d80, true);
  view.setUint32(randOff + 0x18, 0x41c64e6d, true);
  view.setUint32(randOff + 0x1c, 0x00006073, true);
  rom.set(
    [0x91, 0x7a, 0xd0, 0x7a, 0x00, 0x02, 0x01, 0x43, 0x10, 0x7b, 0x00, 0x04, 0x01, 0x43, 0x50, 0x7b, 0x00, 0x06, 0x01, 0x43, 0x06, 0x91],
    0x018400
  );
  return rom;
}

function createFixtureGbcRom(): Uint8Array {
  const rom = new Uint8Array(64 * 1024);
  rom.fill(0x00);
  rom.fill(0x55, 0x4000, 0x7e00);
  rom.fill(0x55, 0x8000, 0xbe00);
  rom.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
  const title = 'PM_CRYSTAL';
  for (let i = 0; i < title.length; i++) rom[0x0134 + i] = title.charCodeAt(i);
  rom[0x0143] = 0xc0;

  // Authentic Gen 2 Random() at $2F79 in Bank 0 (BattleRandom sits at $2F8C = $2F79 + 19)
  rom.set(
    [0xc5, 0xf0, 0x04, 0x47, 0xf0, 0xe1, 0x88, 0xe0, 0xe1, 0xf0, 0x04, 0x47, 0xf0, 0xe2, 0x98, 0xe0, 0xe2, 0xc1, 0xc9],
    0x2f79
  );
  // Bank 1: starter/gift DVs (calls Random $2F79)
  rom.set([0xcd, 0x79, 0x2f, 0x47, 0xcd, 0x79, 0x2f, 0x4f], 0x4920);
  // Bank 2: wild encounter DVs (calls BattleRandom $2F8C)
  rom.set([0xcd, 0x8c, 0x2f, 0x47, 0xcd, 0x8c, 0x2f, 0x4f], 0x8410);
  // Bank 3: egg DV inheritance (InitEgg)
  rom.fill(0x55, 0xc000, 0xfe00);
  rom.set(
    [0x1a, 0x13, 0xe6, 0x0f, 0x47, 0x7e, 0xe6, 0xf0, 0x80, 0x22, 0x1a, 0xe6, 0x07, 0x47, 0x7e, 0xe6, 0xf8, 0x80, 0x77],
    0xc500
  );
  // Decoy GetScriptByte sequence in Bank 2 (must be ignored!)
  rom.set([0xcd, 0xb5, 0x26, 0x47, 0xcd, 0xb5, 0x26, 0x4f], 0x8500);

  const sum = computeGbGlobalChecksum(rom);
  rom[0x014e] = (sum >> 8) & 0xff;
  rom[0x014f] = sum & 0xff;
  return rom;
}

function applyIps(rom: Uint8Array, ips: Uint8Array): Uint8Array {
  const out = new Uint8Array(rom);
  assert.equal(new TextDecoder().decode(ips.subarray(0, 5)), 'PATCH');
  let pos = 5;
  while (pos + 3 <= ips.length) {
    if (ips[pos] === 0x45 && ips[pos + 1] === 0x4f && ips[pos + 2] === 0x46) break;
    const offset = (ips[pos] << 16) | (ips[pos + 1] << 8) | ips[pos + 2];
    const size = (ips[pos + 3] << 8) | ips[pos + 4];
    pos += 5;
    out.set(ips.subarray(pos, pos + size), offset);
    pos += size;
  }
  return out;
}

test('computeRerollPlan calculates exact legal rerolls for G3 (1/8192)', () => {
  const p512 = computeRerollPlan(512, 8192);
  assert.equal(p512.totalRolls, 16);
  assert.equal(p512.extraRolls, 15);

  const p100 = computeRerollPlan(100, 8192);
  assert.equal(p100.totalRolls, 82);
  assert.equal(p100.extraRolls, 81);
  assert.ok(Math.abs(p100.actualDenominator - 100.4) < 0.1);

  const p1 = computeRerollPlan(1, 8192);
  assert.equal(p1.extraRolls, 0xffffffff);
  assert.equal(p1.percent, 100);

  assert.throws(() => computeRerollPlan(0, 8192));
  assert.throws(() => computeRerollPlan(9000, 8192));
});

test('parseGbaHeader rejects non-GBA buffers and parses G3 fixture', () => {
  assert.throws(() => parseGbaHeader(new Uint8Array(64)));
  assert.throws(() => parseGbaHeader(new Uint8Array(512)));

  const hdr = parseGbaHeader(createFixtureGbaRom());
  assert.equal(hdr.gameCode, 'BPEF');
  assert.equal(hdr.gameName, 'Pokémon Émeraude');
  assert.equal(hdr.region, 'FR');
  assert.equal(hdr.isOfficialGen3, true);
});

test('G3 GBA: injects ARMv4T CreateBoxMon hook and produces valid IPS', () => {
  const original = createFixtureGbaRom();
  const snapshot = new Uint8Array(original);
  const analysis = analyzeGbaRom(original);

  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.randomOffset, 0x002e00);
  assert.equal(analysis.hookOffset, 0x018400);
  assert.equal(analysis.returnOffset, 0x018416);

  const result = patchGbaRom(original, analysis, 100);
  assert.deepEqual(original, snapshot);

  const stubView = new DataView(result.stub.bytes.buffer);
  assert.equal(stubView.getUint16(0x26, true), 0x2908); // cmp r1, #8 (native G3 threshold)
  assert.equal(stubView.getUint16(0x5c, true), 0x88d1); // ldrh r1, [r2, #6] (REG_VCOUNT sync once)
  assert.equal(stubView.getUint16(0x74, true), 0x4718); // bx r3
  assert.equal(stubView.getUint32(GBA_STUB_POOL_EXTRA, true), 81);
  assert.deepEqual(applyIps(original, result.ipsPatch), result.patched);
});

test('G2 GBC: ignores GetScriptByte decoy, hooks Random + BattleRandom, updates checksum', () => {
  const original = createFixtureGbcRom();
  const snapshot = new Uint8Array(original);

  const hdr = parseGbcHeader(original);
  assert.equal(hdr.gameName, 'Pokémon Cristal');
  assert.equal(hdr.isOfficialGen2, true);

  const analysis = analyzeGbcRom(original);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.randomCpuAddr, 0x2f79);
  assert.equal(analysis.sites.length, 3);
  assert.deepEqual(analysis.sites.map((s) => s.offset), [0x4920, 0x8410, 0xc50f]);

  const r100 = patchGbcRom(original, analysis, 100);
  assert.deepEqual(original, snapshot);
  assert.ok(Math.abs(r100.actualDenominator - 100) < 0.2);

  const expectedSum = computeGbGlobalChecksum(r100.patched);
  const storedSum = (r100.patched[0x014e] << 8) | r100.patched[0x014f];
  assert.equal(storedSum, expectedSum);
  assert.deepEqual(applyIps(original, r100.ipsPatch), r100.patched);

  const r1 = patchGbcRom(original, analysis, 1);
  assert.equal(r1.percent, 100);
  assert.equal(r1.stub.bytes.length, 11);
});

test('NDS: parses NitroFS header and computes Modbus CRC-16', () => {
  const hdr = new Uint8Array(0x200);
  const view = new DataView(hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) hdr[off + i] = s.charCodeAt(i);
  }
  view.setUint32(0x20, 0x4000, true); // arm9Offset
  view.setUint32(0x24, 0x02000800, true);
  view.setUint32(0x28, 0x02000000, true);
  view.setUint32(0x2c, 0x80000, true); // arm9Size

  const parsed = parseNdsHeader(hdr, 128 * 1024 * 1024);
  assert.equal(parsed.gameName, 'Pokémon Platine');
  assert.equal(parsed.gen, 4);
  assert.equal(parsed.region, 'FR');
  assert.equal(typeof computeNdsCrc16(hdr, 0, 0x15e), 'number');
});

function writeThumbBl(buf: Uint8Array, fromOff: number, toOff: number) {
  const rel = toOff - (fromOff + 4);
  const hi = 0xf000 | ((rel >>> 12) & 0x7ff);
  const lo = 0xf800 | ((rel >>> 1) & 0x7ff);
  buf[fromOff] = hi & 0xff;
  buf[fromOff + 1] = (hi >>> 8) & 0xff;
  buf[fromOff + 2] = lo & 0xff;
  buf[fromOff + 3] = (lo >>> 8) & 0xff;
}

test('NDS G4 official (Platine-style uncompressed): injects BoxPokemon_InitWith hook', () => {
  const arm9 = new Uint8Array(0x8000);
  // NitroSDK moduleParams with comp_static_end = 0 (uncompressed)
  arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xbbc);
  // Lotcheck SDK strings cave at 0xbc4 (>= 116 bytes)
  const sdkStr =
    '[SDK+NINTENDO:DWC2.2.30008.080630.1906_DWC_2_2_PLUS8]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Abiosso:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) arm9[0xbc4 + i] = sdkStr.charCodeAt(i);

  // SaveData_Ptr at 0x4600 (right before SaveData_GetSubstruct at 0x4618) + SaveData_GetTrainerInfo at 0x4700
  arm9.set([0x08, 0xb5, 0x04, 0x48, 0x00, 0x68], 0x4600);
  new DataView(arm9.buffer).setUint32(0x4614, 0x021c0974, true); // &gSaveData
  arm9.set([0x08, 0xb5, 0x01, 0x21], 0x4700);
  writeThumbBl(arm9, 0x4704, 0x4618);
  arm9.set([0x00, 0x1d, 0x08, 0xbd], 0x4708);

  // BoxPokemon_InitWith PID setup at 0x5000
  const base = 0x5000;
  arm9.set([0x0c, 0x98, 0x00, 0x28, 0x07, 0xd1], base);
  writeThumbBl(arm9, base + 6, 0x4200); // LCRNG
  arm9.set([0x04, 0x1c], base + 10);
  writeThumbBl(arm9, base + 12, 0x4200); // LCRNG
  arm9.set([0x00, 0x04, 0x20, 0x43, 0x0d, 0x90, 0x28, 0x1c, 0x00, 0x21, 0x0d, 0xaa], base + 16);
  writeThumbBl(arm9, base + 28, 0x5800); // BoxPokemon_SetValue

  const hdr = new Uint8Array(0x200);
  const hv = new DataView(hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) hdr[off + i] = s.charCodeAt(i);
  }
  hv.setUint32(0x20, 0x4000, true);
  hv.setUint32(0x24, 0x02000800, true);
  hv.setUint32(0x28, 0x02000000, true);
  hv.setUint32(0x2c, arm9.length, true);

  const parsed = parseNdsHeader(hdr, 64 * 1024 * 1024);
  const analysis = analyzeNdsArm9(parsed, arm9);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.mode, 'gen4-official');
  assert.equal(analysis.officialHook?.rngAddr, 0x02004200);
  assert.equal(analysis.officialHook?.setValueAddr, 0x02005800);
  assert.equal(analysis.officialHook?.gSaveDataPtrAddr, 0x021c0974);
  assert.equal(analysis.officialHook?.getTrainerInfoAddr, 0x02004700);

  const res = patchNdsArm9(hdr, arm9, analysis, 100);
  assert.equal(res.hunks.length, 2);
  assert.equal(res.stub.bytes.length, 116);
  const sv = new DataView(res.stub.bytes.buffer);
  assert.equal(sv.getUint16(0x3c, true), 0x2808); // cmp r0, #8 intact
  assert.equal(sv.getUint32(0x60, true), 81);     // extraRolls for 1/100
  assert.equal(sv.getUint32(0x64, true), 0x02004201);
  assert.equal(sv.getUint32(0x68, true), 0x02005801);
  assert.equal(sv.getUint32(0x6c, true), 0x021c0974);
  assert.equal(sv.getUint32(0x70, true), 0x02004701);
});

test('NDS G5 official (BW BLZ-compressed): injects CalcPID hook, recompresses BLZ & updates CRC-16', () => {
  const dec = new Uint8Array(0x8000);
  // Fill with compressible pattern so recompressed BLZ fits with headroom
  for (let i = 0x4000; i < dec.length; i++) dec[i] = i & 0x0f;
  dec.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xfcc);
  const sdkStr = '[SDK+NINTENDO:DWC5.3.30054]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Nintendo:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) dec[0x1050 + i] = sdkStr.charCodeAt(i);

  // CalcPID Random(0) call at hookOff - 0xb0 and CalcPID tail at 0x5200
  const tailOff = 0x5200;
  const hookOff = tailOff + 18;
  dec[hookOff - 0xb2] = 0x00;
  dec[hookOff - 0xb1] = 0x20; // mov r0, #0
  writeThumbBl(dec, hookOff - 0xb0, 0x4100); // Random
  dec.set(
    [0x01, 0x20, 0x06, 0x99, 0x00, 0x04, 0x22, 0x1c, 0x02, 0x40, 0x09, 0x04, 0x8a, 0x42, 0x00, 0xd0, 0x44, 0x40, 0x20, 0x1c, 0xf8, 0xbd],
    tailOff
  );

  // Compress initial arm9 with extra 0x200 uncompressed prefix padding so raw slot has headroom
  const origComp = blzCompress(dec, 0x4000);
  // Simulate slightly larger original compressed arm9 (like vanilla Nintendo compressor)
  const arm9Raw = new Uint8Array(origComp.length + 64);
  arm9Raw.set(origComp.subarray(0, 0x4000), 0);
  // Re-compress with startOff = 0x4040 so origComp is larger and valid BLZ
  const rawBlz = blzCompress(dec, 0x4040);
  const ramAddr = 0x02004000;
  const mp = findCompStaticEndOffset(rawBlz)!;
  new DataView(rawBlz.buffer).setUint32(mp.fieldOffset, (ramAddr + rawBlz.length) >>> 0, true);

  // Verify BLZ round-trip
  assert.deepEqual(blzDecompress(rawBlz).data.subarray(0x4000), dec.subarray(0x4000));

  const hdr = new Uint8Array(0x200);
  const hv = new DataView(hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON W'], [0x0c, 'IRAF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) hdr[off + i] = s.charCodeAt(i);
  }
  hv.setUint32(0x20, 0x4000, true);
  hv.setUint32(0x24, 0x02004800, true);
  hv.setUint32(0x28, ramAddr, true);
  hv.setUint32(0x2c, rawBlz.length, true);
  hv.setUint16(0x15e, computeNdsCrc16(hdr, 0, 0x15e), true);

  const parsed = parseNdsHeader(hdr, 256 * 1024 * 1024);
  const analysis = analyzeNdsArm9(parsed, rawBlz);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.arm9Compressed, true);
  assert.equal(analysis.mode, 'gen5-official');
  assert.equal(analysis.officialHook?.rngAddr, ramAddr + 0x4100);

  const res = patchNdsArm9(hdr, rawBlz, analysis, 1);
  assert.equal(res.hunks.length, 3);
  assert.equal(res.stub.bytes.length, 88);
  const sv = new DataView(res.stub.bytes.buffer);
  assert.equal(sv.getUint16(0x1e, true), 0x2808);      // cmp r0, #8 intact
  assert.equal(sv.getUint32(0x50, true), 0xffffffff);  // 1/1 guaranteed legal reroll
  assert.equal(sv.getUint32(0x54, true), (ramAddr + 0x4100) | 1);

  // Check updated header CRC-16
  const patchedHdr = new Uint8Array(hdr);
  patchedHdr.set(res.hunks[0].after, 0x2c);
  patchedHdr.set(res.hunks[1].after, 0x15e);
  assert.equal(new DataView(patchedHdr.buffer).getUint16(0x15e, true), computeNdsCrc16(patchedHdr, 0, 0x15e));
});

function writeArmBl(buf: Uint8Array, fromOff: number, toOff: number) {
  const imm24 = ((toOff - (fromOff + 8)) / 4) & 0xffffff;
  new DataView(buf.buffer, buf.byteOffset).setUint32(fromOff, (0xeb000000 | imm24) >>> 0, true);
}

test('3DS G6/G7 (code.bin -> code.ips): locates IsRareColor + CoreData::Setup + CreateEgg', () => {
  assert.equal(encodeArmImm12(41).value, 41);
  assert.equal(encodeArmImm12(83).value, 83);
  assert.equal(encodeArmImm12(431).value, 432);

  // Minimal decrypted NCSD/NCCH/ExeFS header check
  const head = new Uint8Array(0x8000);
  const hv = new DataView(head.buffer);
  for (let i = 0; i < 4; i++) head[0x100 + i] = 'NCSD'.charCodeAt(i);
  hv.setUint32(0x120, 0x4000 / 0x200, true);
  for (let i = 0; i < 4; i++) head[0x4100 + i] = 'NCCH'.charCodeAt(i);
  hv.setUint32(0x4108, 0x00055d00, true);
  hv.setUint32(0x410c, 0x00040000, true);
  head[0x418f] = 0x04; // NoCrypto
  hv.setUint32(0x41a0, 0x2000 / 0x200, true); // exefs at 0x6000
  head[0x420d] = 0x01; // codeCompressed
  for (let i = 0; i < 5; i++) head[0x6000 + i] = '.code'.charCodeAt(i);
  hv.setUint32(0x6008, 0, true);
  hv.setUint32(0x600c, 0x1000, true);

  const hdr = parse3dsHeader(head, 2 * 1024 * 1024 * 1024);
  assert.equal(hdr.gameName, 'Pokémon X');
  assert.equal(hdr.gen, 6);
  assert.equal(hdr.encrypted, false);
  assert.equal(hdr.codeOffsetInFile, 0x6200);

  // Minimal decompressed code.bin with IsRareColor, CoreData::Setup, and CreateEgg
  const code = new Uint8Array(0x4000);
  const cv = new DataView(code.buffer);
  const isRareOff = 0x1000;
  [0xe6ff3070, 0xe0230820, 0xe6ff2071, 0xe0200821, 0xe0200002, 0xe3500010, 0x33a00001, 0x23a00000, 0xe12fff1e].forEach(
    (w, i) => cv.setUint32(isRareOff + i * 4, w, true)
  );

  // CoreData::Setup caller + tail
  writeArmBl(code, 0x2000, isRareOff);
  [0xe5d40023, 0xe2855001, 0xe1500005, 0xcaffffde].forEach((w, i) => cv.setUint32(0x2040 + i * 4, w, true));

  // CreateEgg caller + tail
  writeArmBl(code, 0x3000, isRareOff);
  [0xe2866001, 0xe1560007, 0x3affffe2].forEach((w, i) => cv.setUint32(0x3040 + i * 4, w, true));

  const info: CtrContainerInfo = { ...hdr, codeCompressed: false };
  const analysis = analyze3dsCode(info, code);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.sites.length, 2);

  const p100 = patch3dsCode(code, analysis, 100);
  const patched100 = applyIps(code, p100.ipsPatch);
  assert.equal(new DataView(patched100.buffer).getUint32(0x2040, true), 0xe3a00029); // mov r0, #41
  assert.equal(new DataView(patched100.buffer).getUint32(0x3044, true), 0xe3560029); // cmp r6, #41

  const p1 = patch3dsCode(code, analysis, 1);
  const patched1 = applyIps(code, p1.ipsPatch);
  assert.equal(new DataView(patched1.buffer).getUint32(0x2040, true), 0xe3a00001); // mov r0, #1
  assert.equal(new DataView(patched1.buffer).getUint32(0x2044, true), 0xe320f000); // nop
  assert.equal(new DataView(patched1.buffer).getUint32(0x3040, true), 0xe320f000); // nop
});

test('Security P0: BLZ rejects decompression bombs and truncated/OOB streams', () => {
  // 1. Decompression bomb: incLen = 0xFFFFFFFF
  const bomb = new Uint8Array(16);
  const bv = new DataView(bomb.buffer);
  bv.setUint32(8, (8 << 24) | 12, true);
  bv.setUint32(12, 0xffffffff, true);
  assert.throws(() => blzDecompress(bomb), /trop volumineux/);
  assert.throws(() => blzDecompressInPlace(bomb), /trop volumineux/);

  // 2. Truncated back-reference (only 1 byte left before start when 2 are required)
  const trunc = new Uint8Array(12);
  trunc[2] = 0x00;
  trunc[3] = 0x80; // flag bit 7 = back-ref, only 1 byte at [2] before start=2
  const tv = new DataView(trunc.buffer);
  tv.setUint32(4, (8 << 24) | 10, true); // start = 2, inPos = 4
  tv.setUint32(8, 4, true);
  assert.throws(() => blzDecompress(trunc), /tronqué/);
  assert.throws(() => blzDecompressInPlace(trunc), /tronqué/);
});

test('Security P0: IPS handles EOF marker on secondary chunk and rejects >16 MB ranges', () => {
  // Hunk whose 2nd chunk (pos = 0xFFFF) lands exactly on 0x454F46 ("EOF")
  const startOff = 0x454f46 - 0xffff;
  const orig = new Uint8Array(0x460000);
  orig[0x454f45] = 0xab;
  const payload = new Uint8Array(0x10004).fill(0x5c);

  const ips = encodeIpsPatch(
    [{ offset: startOff, label: 'multi-chunk EOF test', before: orig.subarray(startOff, startOff + payload.length), after: payload }],
    orig
  );
  const applied = applyIps(orig, ips);
  assert.deepEqual(applied.subarray(startOff, startOff + payload.length), payload);

  // Reject hunk crossing 16 MB boundary
  assert.throws(
    () =>
      encodeIpsPatch(
        [{ offset: 0xfffffe, label: 'overflow', before: new Uint8Array(4), after: new Uint8Array(4) }],
        orig
      ),
    /16 Mo/
  );
});

test('Security P0: NDS Pattern 3 alone does not hijack vanilla G4 analysis', () => {
  const arm9 = new Uint8Array(0x8000);
  // Decoy Pattern 3 (`?? 25 f6 e7`) in vanilla ARM9
  arm9.set([0x04, 0x25, 0xf6, 0xe7], 0x4100);
  arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xbbc);
  const sdkStr =
    '[SDK+NINTENDO:DWC2.2.30008.080630.1906_DWC_2_2_PLUS8]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Abiosso:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) arm9[0xbc4 + i] = sdkStr.charCodeAt(i);
  arm9.set([0x08, 0xb5, 0x04, 0x48, 0x00, 0x68], 0x4600);
  new DataView(arm9.buffer).setUint32(0x4614, 0x021c0974, true);
  arm9.set([0x08, 0xb5, 0x01, 0x21], 0x4700);
  writeThumbBl(arm9, 0x4704, 0x4618);
  arm9.set([0x00, 0x1d, 0x08, 0xbd], 0x4708);
  const base = 0x5000;
  arm9.set([0x0c, 0x98, 0x00, 0x28, 0x07, 0xd1], base);
  writeThumbBl(arm9, base + 6, 0x4200);
  arm9.set([0x04, 0x1c], base + 10);
  writeThumbBl(arm9, base + 12, 0x4200);
  arm9.set([0x00, 0x04, 0x20, 0x43, 0x0d, 0x90, 0x28, 0x1c, 0x00, 0x21, 0x0d, 0xaa], base + 16);
  writeThumbBl(arm9, base + 28, 0x5800);

  const hdr = new Uint8Array(0x200);
  const hv = new DataView(hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) hdr[off + i] = s.charCodeAt(i);
  }
  hv.setUint32(0x20, 0x4000, true);
  hv.setUint32(0x24, 0x02000800, true);
  hv.setUint32(0x28, 0x02000000, true);
  hv.setUint32(0x2c, arm9.length, true);

  const analysis = analyzeNdsArm9(parseNdsHeader(hdr, 64 * 1024 * 1024), arm9);
  assert.equal(analysis.mode, 'gen4-official');
  assert.equal(analysis.readyToPatch, true);
});

test('Security P0: 3DS multi-slice parser supports ExeFS > 64 KB and rejects OOB .code', async () => {
  const rom = new Uint8Array(0x24000);
  const v = new DataView(rom.buffer);
  for (let i = 0; i < 4; i++) rom[0x100 + i] = 'NCSD'.charCodeAt(i);
  v.setUint32(0x120, 0x4000 / 0x200, true);
  for (let i = 0; i < 4; i++) rom[0x4100 + i] = 'NCCH'.charCodeAt(i);
  v.setUint32(0x4108, 0x00055d00, true);
  v.setUint32(0x410c, 0x00040000, true);
  rom[0x418f] = 0x04; // NoCrypto
  // Place ExeFS at 0x20000 (> 64 KB)
  v.setUint32(0x41a0, (0x20000 - 0x4000) / 0x200, true);
  rom[0x420d] = 0x01;
  for (let i = 0; i < 5; i++) rom[0x20000 + i] = '.code'.charCodeAt(i);
  v.setUint32(0x20008, 0, true);
  v.setUint32(0x2000c, 0x1000, true);

  const readSlice = async (s: number, e: number) => rom.subarray(s, e);
  const parsed = await parse3dsHeaderFromSlices(readSlice, rom.length);
  assert.equal(parsed.gameName, 'Pokémon X');
  assert.equal(parsed.codeOffsetInFile, 0x20200);
  assert.equal(parsed.codeSizeInFile, 0x1000);

  // OOB .code size must throw
  v.setUint32(0x2000c, 0x9000000, true);
  await assert.rejects(() => parse3dsHeaderFromSlices(readSlice, rom.length), /hors limites/);
});

test('Phase 5: GBC allocates non-overlapping stubs in same bank and rejects non-Pokemon "OR" titles', () => {
  const rom = createFixtureGbcRom();
  // Put a BattleRandom DV site AND an InitEgg site in the SAME bank (Bank 1)
  rom.set([0xcd, 0x8c, 0x2f, 0x47, 0xcd, 0x8c, 0x2f, 0x4f], 0x4950);
  const analysis = analyzeGbcRom(rom);
  const bank1Sites = analysis.sites.filter((s) => s.bank === 1);
  assert.equal(bank1Sites.length, 2);
  assert.notEqual(bank1Sites[0].freeSpaceOffset, bank1Sites[1].freeSpaceOffset);
  assert.ok(Math.abs(bank1Sites[0].freeSpaceOffset - bank1Sites[1].freeSpaceOffset) >= 40);

  // Non-Pokemon title containing "OR" must not be flagged as official Gen 2
  const other = new Uint8Array(rom);
  const fakeTitle = 'WORLD CUP 99   ';
  for (let i = 0; i < fakeTitle.length; i++) other[0x0134 + i] = fakeTitle.charCodeAt(i);
  assert.equal(parseGbcHeader(other).isOfficialGen2, false);
});

test('Phase 6: 3DS auto-decompresses BLZ code.bin and detects G7 fallback IsRareColor + cmp rC,rA blt loop', () => {
  const code = new Uint8Array(0x4000);
  const cv = new DataView(code.buffer);
  // G7-style variant IsRareColor at 0x1004 (24 bytes before cmp r0,#16 instead of 20)
  const isRareOff = 0x1004;
  [
    0xe6ff3070, // uxth r3, r0
    0xe0230820, // eor r0, r3, r0, lsr #16
    0xe6ff2071, // uxth r2, r1
    0xe0200821, // eor r0, r0, r1, lsr #16
    0xe0200002, // eor r0, r0, r2
    0xe1a00000, // extra nop shifting cmp to +24
    0xe3500010, // cmp r0, #16
    0x33a00001, // movlo r0, #1
    0x23a00000, // movhs r0, #0
    0xe12fff1e, // bx lr
  ].forEach((w, i) => cv.setUint32(isRareOff + i * 4, w, true));

  // G7 CoreData::Setup using reversed cmp r5, r0; blt <back>
  writeArmBl(code, 0x2000, isRareOff);
  [0xe5d40023, 0xe2855001, 0xe1550000, 0xbaffffde].forEach((w, i) => cv.setUint32(0x2040 + i * 4, w, true));

  // Compress with BLZ (uncompressed prefix 0x100) and verify autoDecompress3dsCode recovers it
  const comp = blzCompress(code, 0x100);
  const auto = autoDecompress3dsCode(comp);
  assert.equal(auto.wasCompressed, true);
  assert.deepEqual(auto.data, code);

  const info: CtrContainerInfo = {
    sourceKind: 'code.bin',
    titleId: '0004000000164800',
    productCode: null,
    gameName: 'Pokémon Soleil',
    gen: 7,
    encrypted: false,
    codeCompressed: true,
    codeOffsetInFile: 0,
    codeSizeInFile: comp.length,
    fileSize: comp.length,
  };
  const analysis = analyze3dsCode(info, auto.data);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.isRareColorOffset, isRareOff);
  assert.equal(analysis.sites.length, 1);
  assert.equal(analysis.sites[0].kind, 'core-setup');
});

test('Phase 7: wildcard signature matcher handles ?? masks, alignment, and rejects invalid hex', () => {
  const buf = new Uint8Array([0x00, 0xaa, 0x12, 0xbb, 0xaa, 0x99, 0xbb]);
  const pat = parseHexPattern('aa ?? bb');
  assert.equal(findPattern(buf, pat), 1);
  assert.deepEqual(findAllPatterns(buf, pat), [1, 4]);
  assert.equal(findPattern(buf, pat, { step: 2 }), 4);
  assert.throws(() => parseHexPattern('aa zz bb'), /invalide/);
});

test('Phase 7: GBA CFRU 32 MB plugin patches cleanly without IPS >16 MB crash & detects idempotence', () => {
  // Build a 17 MB FireRed-expanded CFRU fixture (free space > 16 MB)
  const rom = new Uint8Array(17 * 1024 * 1024);
  rom.fill(0xff);
  rom.fill(0x00, 0, 0x1010000);
  rom.set([0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21], 0x04);
  for (const [off, s] of [[0xa0, 'PKMN UNBOUND'], [0xac, 'BPRE'], [0xb0, '01']] as const) {
    for (let i = 0; i < s.length; i++) rom[off + i] = s.charCodeAt(i);
  }
  const view = new DataView(rom.buffer);
  const randOff = 0x002e00;
  view.setUint16(randOff + 0x00, 0x4a06, true);
  view.setUint16(randOff + 0x02, 0x6811, true);
  view.setUint32(randOff + 0x14, 0x03005000, true);
  view.setUint32(randOff + 0x18, 0x41c64e6d, true);
  view.setUint32(randOff + 0x1c, 0x00006073, true);
  // CFRU GCC OTID variant
  rom.set(
    [0x90, 0x7a, 0xd1, 0x7a, 0x09, 0x02, 0x08, 0x43, 0x11, 0x7b, 0x09, 0x04, 0x08, 0x43, 0x51, 0x7b, 0x09, 0x06, 0x08, 0x43, 0x06, 0x90],
    0x018400
  );

  const analysis = analyzeGbaRom(rom);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.pluginMatch?.pluginId, 'gba-cfru');
  assert.equal(analysis.alreadyPatched, false);

  const res = patchGbaRom(rom, analysis, 100);
  assert.equal(res.ipsPatch, null); // > 16 MB gracefully skips IPS
  assert.equal(res.hunks.length, 2);

  // Re-analyzing the patched ROM must detect idempotence and block double-patching
  const recheck = analyzeGbaRom(res.patched);
  assert.equal(recheck.alreadyPatched, true);
  assert.equal(recheck.readyToPatch, false);
});

test('Phase 7: GBA pokeemerald-decomp GCC plugin detects wildcard OTID pattern and produces valid IPS', () => {
  const rom = createFixtureGbaRom();
  // Overwrite vanilla agbcc OTID with modern GCC register-allocated variant (r3 base, r0/r2 temps)
  rom.fill(0x00, 0x018400, 0x018420);
  rom.set(
    [0x98, 0x7a, 0xda, 0x7a, 0x12, 0x02, 0x10, 0x43, 0x1a, 0x7b, 0x12, 0x04, 0x10, 0x43, 0x5a, 0x7b, 0x12, 0x06, 0x10, 0x43, 0x06, 0x90],
    0x018400
  );

  const analysis = analyzeGbaRom(rom);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.pluginMatch?.pluginId, 'gba-pokeemerald');
  const res = patchGbaRom(rom, analysis, 100);
  assert.ok(res.ipsPatch !== null);
  assert.deepEqual(applyIps(rom, res.ipsPatch), res.patched);
});

test('Phase 7: NDS plugins migrate Boundless B2 & restore Drayano modified isShiny (< 128 -> < 8)', () => {
  // 1. Boundless Black 2 via plugin registry (1/512 no-op, 1/100, 1/32, 1/1 guaranteed NOP + repatch)
  const b2Arm9 = new Uint8Array(0x4000);
  b2Arm9.set([0x02, 0x2b, 0x14, 0xd1, 0x0f, 0x26, 0x21, 0x00, 0x28, 0x00], 0x1000);
  b2Arm9.set([0x01, 0x3e, 0x04, 0x00, 0x00, 0x2e], 0x1022); // sub r6, #1; mov r4, r0; cmp r6, #0
  b2Arm9.set([0x2b, 0x0c, 0x6b, 0x40, 0x05, 0x93, 0x0d, 0x36], 0x1100);
  b2Arm9.set([0x01, 0x3e, 0x04, 0x00, 0x00, 0x2e], 0x1130); // sub r6, #1; mov r4, r0; cmp r6, #0
  b2Arm9.set([0x01, 0x3d, 0x04, 0x00, 0x00, 0x2d], 0x11ea); // sub r5, #1; mov r4, r0; cmp r5, #0
  b2Arm9.set([0x0f, 0x25, 0xf6, 0xe7], 0x1200);
  const b2Hdr = new Uint8Array(0x200);
  const b2v = new DataView(b2Hdr.buffer);
  for (const [off, s] of [[0x00, 'BOUNDLESS B2'], [0x0c, 'IMWE'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) b2Hdr[off + i] = s.charCodeAt(i);
  }
  b2v.setUint32(0x20, 0x4000, true);
  b2v.setUint32(0x28, 0x02004000, true);
  b2v.setUint32(0x2c, b2Arm9.length, true);
  const b2Analysis = analyzeNdsArm9(parseNdsHeader(b2Hdr, 128 * 1024 * 1024), b2Arm9);
  assert.equal(b2Analysis.readyToPatch, true);
  assert.equal(b2Analysis.mode, 'inplace-counters');
  assert.equal(b2Analysis.pluginMatch?.pluginId, 'nds-boundless-bw2');
  assert.equal(b2Analysis.boundlessDetection?.data.subSites.length, 3);
  // 1/512 native rate (0 byte diffs) must not fail round-trip check
  assert.equal(patchNdsArm9(b2Hdr, b2Arm9, b2Analysis, 512).hunks.length, 3);
  const b2Patch = patchNdsArm9(b2Hdr, b2Arm9, b2Analysis, 100);
  assert.equal(b2Patch.hunks.length, 3);
  assert.equal(b2Patch.hunks[0].after[0], 81); // mov r6, #81
  assert.equal(b2Patch.hunks[1].after[0], 79); // add r6, #(81 - 2)
  // 1/32 clamps cleanly to 255
  assert.equal(patchNdsArm9(b2Hdr, b2Arm9, b2Analysis, 32).hunks[0].after[0], 255);
  // 1/1 guaranteed NOPs all 3 `sub r6/r5, #1` instructions and supports repatch back to 1/100
  const b2Guaranteed = patchNdsArm9(b2Hdr, b2Arm9, b2Analysis, 1);
  assert.equal(b2Guaranteed.hunks.length, 1);
  const gView = new DataView(b2Guaranteed.hunks[0].after.buffer, b2Guaranteed.hunks[0].after.byteOffset);
  assert.equal(gView.getUint16(0x1022, true), 0x46c0);
  assert.equal(gView.getUint16(0x1130, true), 0x46c0);
  assert.equal(gView.getUint16(0x11ea, true), 0x46c0);
  const b2After1 = analyzeNdsArm9(parseNdsHeader(b2Hdr, 128 * 1024 * 1024), b2Guaranteed.hunks[0].after);
  assert.ok(b2After1.pluginMatch?.summary.includes('1/1 garanti actif'));
  const b2Restored = patchNdsArm9(b2Hdr, b2Guaranteed.hunks[0].after, b2After1, 100);
  const rView = new DataView(b2Restored.hunks[0].after.buffer, b2Restored.hunks[0].after.byteOffset);
  assert.equal(rView.getUint16(0x1022, true), 0x3e01);
  assert.equal(rView.getUint16(0x11ea, true), 0x3d01);
  assert.equal(b2Restored.hunks[0].after[0x1004], 81);

  // 2. Drayano Renegade Platinum with modified isShiny (`cmp r0, #0x80` = 1/512 non-legal)
  const drArm9 = new Uint8Array(0x8000);
  drArm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xbbc);
  const sdkStr =
    '[SDK+NINTENDO:DWC2.2.30008.080630.1906_DWC_2_2_PLUS8]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Abiosso:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) drArm9[0xbc4 + i] = sdkStr.charCodeAt(i);
  // Modified G4 isShiny with threshold 0x80 instead of 0x08
  drArm9.set([0x80, 0x28, 0x01, 0xd2, 0x01, 0x20, 0x00, 0xe0, 0x00, 0x20, 0x00, 0x06, 0x00, 0x0e, 0x70, 0x47], 0x4300);
  drArm9.set([0x08, 0xb5, 0x04, 0x48, 0x00, 0x68], 0x4600);
  new DataView(drArm9.buffer).setUint32(0x4614, 0x021c0974, true);
  drArm9.set([0x08, 0xb5, 0x01, 0x21], 0x4700);
  writeThumbBl(drArm9, 0x4704, 0x4618);
  drArm9.set([0x00, 0x1d, 0x08, 0xbd], 0x4708);
  const base = 0x5000;
  drArm9.set([0x0c, 0x98, 0x00, 0x28, 0x07, 0xd1], base);
  writeThumbBl(drArm9, base + 6, 0x4200);
  drArm9.set([0x04, 0x1c], base + 10);
  writeThumbBl(drArm9, base + 12, 0x4200);
  drArm9.set([0x00, 0x04, 0x20, 0x43, 0x0d, 0x90, 0x28, 0x1c, 0x00, 0x21, 0x0d, 0xaa], base + 16);
  writeThumbBl(drArm9, base + 28, 0x5800);

  const drHdr = new Uint8Array(0x200);
  const drv = new DataView(drHdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUE'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) drHdr[off + i] = s.charCodeAt(i);
  }
  drv.setUint32(0x20, 0x4000, true);
  drv.setUint32(0x28, 0x02000000, true);
  drv.setUint32(0x2c, drArm9.length, true);

  const drParsed = parseNdsHeader(drHdr, 64 * 1024 * 1024);
  const drAnalysis = analyzeNdsArm9(drParsed, drArm9);
  assert.equal(drAnalysis.readyToPatch, true);
  assert.equal(drAnalysis.pluginMatch?.pluginId, 'nds-drayano');
  assert.equal(drAnalysis.restoreIsShinyOffset, 0x4300);

  const drRes = patchNdsArm9(drHdr, drArm9, drAnalysis, 100);
  const restoreHunk = drRes.hunks.find((h) => h.offset === 0x4000 + 0x4300);
  assert.ok(restoreHunk);
  assert.equal(restoreHunk.after[0], 0x08); // Restored legal `< 8`

  // Idempotence: applying the stub to arm9 must block re-patching
  const patchedArm9 = new Uint8Array(drArm9);
  for (const h of drRes.hunks) patchedArm9.set(h.after, h.offset - 0x4000);
  const recheck = analyzeNdsArm9(drParsed, patchedArm9);
  assert.equal(recheck.alreadyPatched, true);
  assert.equal(recheck.readyToPatch, false);
});

test('Phase 7: NDS Y9/FAT streaming overlay parser reads & recompresses BLZ overlays', async () => {
  // Build a synthetic NDS image with 2 overlays: #0 uncompressed, #1 BLZ-compressed
  const rom = new Uint8Array(0x10000);
  const rv = new DataView(rom.buffer);
  const ov0Data = new Uint8Array(0x400).fill(0x33);
  const ov1Dec = new Uint8Array(0x800);
  for (let i = 0; i < ov1Dec.length; i++) ov1Dec[i] = i & 0x0f;
  const ov1Comp = blzCompress(ov1Dec, 0);
  const ov1SlotLen = ov1Comp.length + 64; // headroom for recompression

  const fatOff = 0x1000;
  const y9Off = 0x2000;
  const ov0Off = 0x3000;
  const ov1Off = 0x4000;

  rv.setUint32(0x48, fatOff, true);
  rv.setUint32(0x4c, 16, true); // 2 FAT entries
  rv.setUint32(0x50, y9Off, true);
  rv.setUint32(0x54, 64, true); // 2 Y9 entries

  // FAT entries
  rv.setUint32(fatOff + 0, ov0Off, true);
  rv.setUint32(fatOff + 4, ov0Off + ov0Data.length, true);
  rv.setUint32(fatOff + 8, ov1Off, true);
  rv.setUint32(fatOff + 12, ov1Off + ov1SlotLen, true);

  // Y9 entry 0 (uncompressed)
  rv.setUint32(y9Off + 0x00, 0, true);
  rv.setUint32(y9Off + 0x04, 0x02200000, true);
  rv.setUint32(y9Off + 0x08, ov0Data.length, true);
  rv.setUint32(y9Off + 0x18, 0, true);
  rv.setUint32(y9Off + 0x1c, 0, true);

  // Y9 entry 1 (BLZ compressed)
  rv.setUint32(y9Off + 32 + 0x00, 12, true);
  rv.setUint32(y9Off + 32 + 0x04, 0x02240000, true);
  rv.setUint32(y9Off + 32 + 0x08, ov1Dec.length, true);
  rv.setUint32(y9Off + 32 + 0x18, 1, true);
  rv.setUint32(y9Off + 32 + 0x1c, 0x01000000 | ov1Comp.length, true);

  rom.set(ov0Data, ov0Off);
  rom.set(ov1Comp, ov1Off);

  const readSlice = async (s: number, e: number) => rom.slice(s, e);
  const table = await loadNdsOverlayTableFromSlices(rom.subarray(0, 0x200), rom.length, readSlice);
  assert.ok(table);
  assert.equal(table.entries.length, 2);
  assert.equal(table.entries[0].compressed, false);
  assert.equal(table.entries[1].overlayId, 12);
  assert.equal(table.entries[1].compressed, true);

  const ov1Read = await readOverlayDecompressed(table.entries[1], readSlice);
  assert.deepEqual(ov1Read.dec, ov1Dec);

  const patchedDec = new Uint8Array(ov1Dec);
  patchedDec[0x10] = 0x77;
  const hunks = buildPatchedOverlayHunks(table.entries[1], ov1Read.raw, patchedDec, y9Off);
  assert.equal(hunks.length, 2); // Y9 flags update + recompressed overlay slot
  assert.equal(hunks[0].offset, y9Off + 32 + 0x1c);
});

test('Phase 7: anonymous diagnostic report formats scanner checklist and SHA-256 without local paths', async () => {
  const brokenGba = createFixtureGbaRom();
  brokenGba.fill(0x00, 0x018400, 0x018420); // break CreateBoxMon
  const gbaAnalysis = analyzeGbaRom(brokenGba);
  assert.equal(gbaAnalysis.readyToPatch, false);

  const hash = await computeSha256Hex(brokenGba.subarray(0, 1024));
  assert.ok(hash && /^[0-9a-f]{64}$/.test(hash));

  const report = buildGbaDiagnostic(gbaAnalysis, hash);
  const md = formatDiagnosticMarkdown(report);
  assert.match(md, /Plateforme.*GBA/);
  assert.match(md, /- \[x\] \*\*PRNG Random\(\)\*\*/);
  assert.match(md, /- \[ \] \*\*Hook CreateBoxMon\*\*/);
  assert.match(md, /gba-cfru/);
  assert.match(md, /Aucune donnée de sauvegarde/);

  const ndsDiag = buildNdsDiagnostic(
    {
      header: {
        title: 'UNKNOWN',
        gameCode: 'XXXX',
        makerCode: '00',
        version: 0,
        gameName: null,
        gen: null,
        region: 'X',
        arm9Offset: 0x4000,
        arm9Entry: 0x02000800,
        arm9RamAddr: 0x02000000,
        arm9Size: 0x1000,
        sizeBytes: 0x10000,
      },
      arm9Compressed: false,
      arm9DecompSize: 0x1000,
      mode: 'unsupported',
      isShinyOffset: null,
      restoreIsShinyOffset: null,
      officialHook: null,
      rerollSites: [],
      alreadyPatched: false,
      existingExtraRolls: null,
      pluginMatch: null,
      readyToPatch: false,
      warnings: ['Routine PID non reconnue'],
    },
    12,
    hash
  );
  const ndsMd = formatDiagnosticMarkdown(ndsDiag);
  assert.match(ndsMd, /12 overlay\(s\) indexé\(s\)/);
});

// Minimal BPS v1 applier to round-trip verify encodeBpsPatch
function applyBps(source: Uint8Array, patch: Uint8Array): Uint8Array {
  assert.equal(new TextDecoder().decode(patch.subarray(0, 4)), 'BPS1');
  const patchView = new DataView(patch.buffer, patch.byteOffset, patch.byteLength);
  const storedPatchCrc = patchView.getUint32(patch.length - 4, true);
  assert.equal(storedPatchCrc, computeCrc32(patch.subarray(0, patch.length - 4)));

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
  const bodyEnd = patch.length - 12;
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
      throw new Error(`Unsupported BPS action ${action} in test`);
    }
  }
  assert.equal(patchView.getUint32(bodyEnd, true), computeCrc32(source));
  assert.equal(patchView.getUint32(bodyEnd + 4, true), computeCrc32(out));
  return out;
}

test('Phase 8: BPS encoder handles >16 MB offsets with valid CRC-32 round-trip', () => {
  const src = new Uint8Array(17 * 1024 * 1024);
  src[0x100] = 0x11;
  src[0x1080000] = 0x22;
  const dst = new Uint8Array(src);
  dst.set([0xde, 0xad, 0xbe, 0xef], 0x1080000);
  const patch = encodeBpsPatch(src, dst, [
    {
      offset: 0x1080000,
      label: 'High offset > 16 MB',
      before: src.slice(0x1080000, 0x1080004),
      after: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    },
  ]);
  assert.ok(patch.length < 64);
  assert.deepEqual(applyBps(src, patch).subarray(0x1080000, 0x1080004), new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
});

function writeAArch64Bl(buf: Uint8Array, fromOff: number, toOff: number) {
  const imm26 = ((toOff - fromOff) / 4) & 0x03ffffff;
  new DataView(buf.buffer, buf.byteOffset).setUint32(fromOff, (0x94000000 | imm26) >>> 0, true);
}

test('Phase 9 Switch 1: LZ4 + NSO0 parser + AArch64 IsRareColor scanner -> IPS32 & .pchtxt', () => {
  // 1. LZ4 anti-bomb & round-trip
  assert.throws(() => lz4DecompressBlock(new Uint8Array([0x10, 0xaa]), 200 * 1024 * 1024), /trop volumineux/);
  const sample = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(lz4DecompressBlock(lz4CompressBlockSimple(sample), sample.length), sample);

  // 2. Build synthetic NSO0 `.text` with AArch64 IsRareColor (< 16) + 2 reroll loops (normal & reversed cmp)
  const text = new Uint8Array(0x4000);
  const tv = new DataView(text.buffer);
  const isRareOff = 0x400;
  // IsRareColor(w0=id, w1=pid):
  // eor w8, w0, w0, lsr #16 (0x4a404008)
  // eor w9, w1, w1, lsr #16 (0x4a414029)
  // eor w8, w8, w9          (0x4a090108)
  // and w8, w8, #0xffff     (0x12003d08)
  // cmp w8, #0x10           (0x7100411f)
  // cset w0, lo             (0x1a9f27e0)
  // ret                     (0xd65f03c0)
  [0x4a404008, 0x4a414029, 0x4a090108, 0x12003d08, 0x7100411f, 0x1a9f27e0, 0xd65f03c0].forEach(
    (w, i) => tv.setUint32(isRareOff + i * 4, w, true)
  );

  // Loop 1: `bl IsRareColor; ... add w20, w20, #1; cmp w20, w21; b.lt -0x30` (wraps bl @ 0x1000)
  writeAArch64Bl(text, 0x1000, isRareOff);
  tv.setUint32(0x1020, 0x11000694, true); // add w20, w20, #1
  tv.setUint32(0x1024, 0x6b15029f, true); // cmp w20, w21
  tv.setUint32(0x1028, 0x54fffe8b, true); // b.lt -48 (-> 0x0FF8 < 0x1000)

  // Loop 2 (reversed): `bl IsRareColor; ... add w19, w19, #1; cmp w22, w19; b.gt -0x30` (wraps bl @ 0x2000)
  writeAArch64Bl(text, 0x2000, isRareOff);
  tv.setUint32(0x2020, 0x11000673, true); // add w19, w19, #1
  tv.setUint32(0x2024, 0x6b1302df, true); // cmp w22, w19
  tv.setUint32(0x2028, 0x54fffe8c, true); // b.gt -48 (-> 0x1FF8 < 0x2000)

  // Wrap in LZ4-compressed NSO0 container
  const compText = lz4CompressBlockSimple(text);
  const nso = new Uint8Array(NSO_HEADER_SIZE + compText.length);
  const nv = new DataView(nso.buffer);
  for (let i = 0; i < 4; i++) nso[i] = 'NSO0'.charCodeAt(i);
  nv.setUint32(0x0c, 1, true); // textCompressed = true
  nv.setUint32(0x10, NSO_HEADER_SIZE, true);
  nv.setUint32(0x14, 0, true);
  nv.setUint32(0x18, text.length, true);
  nv.setUint32(0x60, compText.length, true);
  // 20-byte Build ID at 0x40 (rest zeros)
  for (let i = 0; i < 20; i++) nso[0x40 + i] = 0xa0 + i;
  nso.set(compText, NSO_HEADER_SIZE);

  const hdr = parseNsoHeader(nso);
  assert.equal(hdr.textCompressed, true);
  assert.equal(hdr.buildId.length, 40);

  const analysis = analyzeSwitchNso(nso);
  assert.equal(analysis.readyToPatch, true);
  assert.equal(analysis.isRareColorOffset, isRareOff);
  assert.equal(analysis.sites.length, 2);

  // Patch to 1/100 (41 rolls in G8/G9 1/4096)
  const p100 = patchSwitchNso(analysis, 100);
  assert.equal(new TextDecoder().decode(p100.ips32Patch.subarray(0, 5)), 'IPS32');
  assert.equal(new TextDecoder().decode(p100.ips32Patch.subarray(p100.ips32Patch.length - 4)), 'EEOF');
  assert.match(p100.pchtxt, new RegExp(`@nsobid-${hdr.buildId}`));
  assert.match(p100.pchtxt, /@flag offset_shift 0x100/);

  // Verify Loop 1 got `cmp w20, #41` and Loop 2 got `cmp w19, #41` + flipped `b.lt`
  const cmp1 = new DataView(p100.hunks[0].after.buffer).getUint32(0, true);
  assert.equal(cmp1, encodeAArch64CmpImm12(20, 41));
  const br2 = new DataView(p100.hunks[2].after.buffer).getUint32(0, true);
  assert.equal(br2 & 0x0f, 0x0b); // flipped from b.gt (0xC) to b.lt (0xB)

  // Patch to 1/1 -> NOP on `add wC, wC, #1` + `cmp wC, #1` (works even when rareTryCount == 0) + flip reversed branch
  const p1 = patchSwitchNso(analysis, 1);
  assert.equal(p1.hunks.length, 5); // Loop 1 (nop+cmp#1) + Loop 2 (nop+cmp#1+flip)
  assert.equal(new DataView(p1.hunks[0].after.buffer).getUint32(0, true), 0xd503201f);
  assert.equal(new DataView(p1.hunks[1].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(20, 1));

  // 3. Clang/LLVM inlined IsRareColor (< 16) reroll loops (Pokémon Legends: Arceus CoreData::Setup):
  // - Form B (primary Xoroshiro128+ overworld loop): `add w9,#1; cmp w9,w8; b.hs +0x1C` + `eor lsr #16` + `cmp w15,#15; b.hi -0x3C`
  // - Form A (global-RNG fallback loop): `eor lsr #16` + `cmp w8,#16; b.lo` + `ldrb` + `add w21,#1; cmp w21,w8; b.lo -0x40`
  // - Plus a non-loop decoy (`cset`) that MUST be ignored.
  const plaText = new Uint8Array(0x4000);
  const pv = new DataView(plaText.buffer);
  // Decoy check (no loop)
  [0x121c2c0a, 0x4a40414a, 0x7100411f, 0x1a9f27e8].forEach((w, i) => pv.setUint32(0x400 + i * 4, w, true));
  // Form B: primary Xoroshiro128+ loop at 0x0C44..0x0C80
  const xoroWords = [
    0x11000529, // add w9, w9, #1          (0x0C60)
    0x6b08013f, // cmp w9, w8              (0x0C64)
    0x540000e2, // b.hs +0x1C (exit)       (0x0C68)
    0x121c2dcf, // and w15, w14, #0xfff0   (0x0C6C)
    0x4a4e41ef, // eor w15, w15, w14, lsr #16
    0x4a0c01ef, // eor w15, w15, w12
    0x4a0a01ef, // eor w15, w15, w10
    0x71003dff, // cmp w15, #15            (0x0C7C)
    0x54fffe28, // b.hi -0x3C (-> 0x0C44)  (0x0C80)
  ];
  xoroWords.forEach((w, i) => pv.setUint32(0x0c60 + i * 4, w, true));
  // Form A: global-RNG fallback loop at 0x1248..0x1288
  const loopWords = [
    0x121c2c0a, // and w10, w0, #0xfff0
    0x4a40414a, // eor w10, w10, w0, lsr #16
    0x121c2d09, // and w9, w8, #0xfff0
    0x4a090149, // eor w9, w10, w9
    0x4a484128, // eor w8, w9, w8, lsr #16
    0x7100411f, // cmp w8, #0x10  (0x1274)
    0x54ffcf43, // b.lo <exit_shiny>
    0x3940e668, // ldrb w8, [x19, #0x39]
    0x110006b5, // add w21, w21, #1 (0x1280)
    0x6b0802bf, // cmp w21, w8      (0x1284)
    0x54fffe03, // b.lo -0x40       (0x1288 -> 0x1248 < 0x1274)
  ];
  loopWords.forEach((w, i) => pv.setUint32(0x1260 + i * 4, w, true));
  const plaNso = new Uint8Array(NSO_HEADER_SIZE + plaText.length);
  const pnv = new DataView(plaNso.buffer);
  for (let i = 0; i < 4; i++) plaNso[i] = 'NSO0'.charCodeAt(i);
  pnv.setUint32(0x0c, 0, true); // uncompressed
  pnv.setUint32(0x10, NSO_HEADER_SIZE, true);
  pnv.setUint32(0x18, plaText.length, true);
  pnv.setUint32(0x60, plaText.length, true);
  for (let i = 0; i < 20; i++) plaNso[0x40 + i] = 0xb0 + i;
  plaNso.set(plaText, NSO_HEADER_SIZE);

  const plaAn = analyzeSwitchNso(plaNso);
  assert.equal(plaAn.readyToPatch, true);
  assert.equal(plaAn.sites.length, 2);
  assert.equal(plaAn.sites[0].counterReg, 9);
  assert.equal(plaAn.sites[0].cmpOffset, 0x0c64);
  assert.equal(plaAn.sites[1].counterReg, 21);
  assert.equal(plaAn.sites[1].cmpOffset, 0x1284);
  const plaPatch100 = patchSwitchNso(plaAn, 100);
  assert.equal(plaPatch100.hunks.length, 2);
  assert.equal(plaPatch100.hunks[0].offset, NSO_HEADER_SIZE + 0x0c64);
  assert.equal(new DataView(plaPatch100.hunks[0].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(9, 41));
  assert.equal(plaPatch100.hunks[1].offset, NSO_HEADER_SIZE + 0x1284);
  assert.equal(new DataView(plaPatch100.hunks[1].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(21, 41));
  const plaPatch1 = patchSwitchNso(plaAn, 1);
  assert.equal(plaPatch1.hunks.length, 4); // 2 loops × (nop + cmp #1)
  assert.equal(plaPatch1.hunks[0].offset, NSO_HEADER_SIZE + 0x0c60);
  assert.equal(new DataView(plaPatch1.hunks[0].after.buffer).getUint32(0, true), 0xd503201f);
  assert.equal(plaPatch1.hunks[1].offset, NSO_HEADER_SIZE + 0x0c64);
  assert.equal(new DataView(plaPatch1.hunks[1].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(9, 1));
  assert.equal(plaPatch1.hunks[2].offset, NSO_HEADER_SIZE + 0x1280);
  assert.equal(new DataView(plaPatch1.hunks[2].after.buffer).getUint32(0, true), 0xd503201f);
  assert.equal(plaPatch1.hunks[3].offset, NSO_HEADER_SIZE + 0x1284);
  assert.equal(new DataView(plaPatch1.hunks[3].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(21, 1));

  // 4. Pokémon Sword & Shield shape: `IsRareColor` starting with unshifted `eor w8, w1, w0` (4 bytes before `eor ..., lsr #16`)
  // called via `bl` from CoreData::Setup (preheader `ldrb; cbz` + Xoroshiro128+ & global-RNG), CreateEgg, and Overworld8.
  const swshText = new Uint8Array(0x4000);
  const sv = new DataView(swshText.buffer);
  const swshFn = 0x2000;
  [
    0x4a000028, // eor w8, w1, w0           (0x2000 <-- REAL ENTRY!)
    0x4a484108, // eor w8, w8, w8, lsr #16  (0x2004)
    0x12003d08, // and w8, w8, #0xffff      (0x2008)
    0x7100411f, // cmp w8, #0x10            (0x200C)
    0x1a9f27e0, // cset w0, lo              (0x2010)
    0xd65f03c0, // ret                      (0x2014)
  ].forEach((w, i) => sv.setUint32(swshFn + i * 4, w, true));
  // Preheader guard at 0x1064..0x1068 (`ldrb w8, [x19, #0x35]; cbz w8, +0x1A8`)
  sv.setUint32(0x1064, 0x3940d668, true);
  sv.setUint32(0x1068, 0x34000d48, true);
  // Caller 1 (CoreData::Setup Xoroshiro128+): bl 0x2000; tbnz w0,#0; ldrb w8,[x19,#0x35]; add w21,w21,#1; cmp w21,w8; b.lo 0x1074
  writeAArch64Bl(swshText, 0x10a4, swshFn);
  [0x37000b40, 0x3940d668, 0x110006b5, 0x6b0802bf, 0x54fffde3].forEach((w, i) =>
    sv.setUint32(0x10a8 + i * 4, w, true)
  );
  // Caller 2 (CoreData::Setup Global RNG): bl 0x2000; tbnz w0,#0; ldrb w8,[x19,#0x35]; add w21,w21,#1; cmp w21,w8; b.lo 0x10c0
  writeAArch64Bl(swshText, 0x10d4, swshFn);
  [0x370009c0, 0x3940d668, 0x110006b5, 0x6b0802bf, 0x54fffec3].forEach((w, i) =>
    sv.setUint32(0x10d8 + i * 4, w, true)
  );
  // Caller 3 (CreateEgg): bl 0x2000; cmp w25,w24; b.hs +0xC; add w25,w25,#1; tbz w0,#0,-0x28
  writeAArch64Bl(swshText, 0x1478, swshFn);
  [0x6b18033f, 0x54000062, 0x11000739, 0x3607fec0].forEach((w, i) =>
    sv.setUint32(0x147c + i * 4, w, true)
  );
  // Caller 4 (Overworld8 field spawner): bl 0x2000; mov w24,w0; cmp w25,w23; b.hs +0xC; add w25,w25,#1; tbz w0,#0,-0x3C
  writeAArch64Bl(swshText, 0x18b0, swshFn);
  [0x2a000318, 0x6b17033f, 0x54000062, 0x11000739, 0x3607fe20].forEach((w, i) =>
    sv.setUint32(0x18b4 + i * 4, w, true)
  );
  // Dynamax Adventures (Crown Tundra Max Lair): mov w1,#632 ... ldr w23,[x8,#0x26E4]; orr w8,wzr,#3; csinc w24,w8,wzr,ne ... cmp w23,#1
  sv.setUint32(0x2800, 0x52804f01, true);
  sv.setUint32(0x2818, 0xb966e517, true);
  sv.setUint32(0x281c, 0x320007e8, true);
  sv.setUint32(0x2820, 0x1a9f1518, true);
  sv.setUint32(0x2878, 0x710006ff, true);
  const swshNso = new Uint8Array(NSO_HEADER_SIZE + swshText.length);
  const snv = new DataView(swshNso.buffer);
  for (let i = 0; i < 4; i++) swshNso[i] = 'NSO0'.charCodeAt(i);
  snv.setUint32(0x0c, 0, true);
  snv.setUint32(0x10, NSO_HEADER_SIZE, true);
  snv.setUint32(0x18, swshText.length, true);
  snv.setUint32(0x60, swshText.length, true);
  for (let i = 0; i < 20; i++) swshNso[0x40 + i] = 0xc0 + i;
  swshNso.set(swshText, NSO_HEADER_SIZE);

  const swshAn = analyzeSwitchNso(swshNso);
  assert.equal(swshAn.readyToPatch, true);
  assert.equal(swshAn.isRareColorOffset, swshFn);
  assert.equal(swshAn.sites.length, 4);
  assert.equal(swshAn.sites[0].guardCbzOffset, 0x1068);
  assert.equal(swshAn.sites[0].cmpOffset, 0x10b4);
  assert.equal(swshAn.sites[1].cmpOffset, 0x10e4);
  assert.equal(swshAn.sites[2].cmpOffset, 0x147c);
  assert.equal(swshAn.sites[2].exitBranchOnlyIn1of1, true);
  assert.equal(swshAn.sites[3].cmpOffset, 0x18b8);
  assert.equal(swshAn.sites[3].exitBranchOnlyIn1of1, true);
  assert.equal(swshAn.dynamaxSite?.denomOffset, 0x2818);
  assert.equal(swshAn.dynamaxSite?.numOffset, 0x2820);

  const swshP1 = patchSwitchNso(swshAn, 1);
  // 1 guard cbz->nop + 2×(nop+cmp#1) + 2×(exit b.hs->nop) + 1 Dynamax mov w23,#1 = 8 hunks
  assert.equal(swshP1.hunks.length, 8);
  assert.equal(swshP1.hunks[0].offset, NSO_HEADER_SIZE + 0x1068);
  assert.equal(swshP1.hunks[5].offset, NSO_HEADER_SIZE + 0x1480);
  assert.equal(swshP1.hunks[6].offset, NSO_HEADER_SIZE + 0x18bc);
  assert.equal(swshP1.hunks[7].offset, NSO_HEADER_SIZE + 0x2818);
  assert.equal(new DataView(swshP1.hunks[7].after.buffer).getUint32(0, true), encodeAArch64MovzImm16(23, 1));
  const swshP100 = patchSwitchNso(swshAn, 100);
  // 1 guard cbz->nop + 4×(cmp wC, #41) + 2 Dynamax (mov w23,#100 + mov w24,#1) = 7 hunks
  assert.equal(swshP100.hunks.length, 7);
  assert.equal(new DataView(swshP100.hunks[4].after.buffer).getUint32(0, true), encodeAArch64CmpImm12(25, 41));
  assert.equal(new DataView(swshP100.hunks[5].after.buffer).getUint32(0, true), encodeAArch64MovzImm16(23, 100));
  assert.equal(new DataView(swshP100.hunks[6].after.buffer).getUint32(0, true), encodeAArch64MovzImm16(24, 1));
  // 1/512 must NOT nerf Dynamax Adventures (vanilla 1/300 / 1/100)
  const swshP512 = patchSwitchNso(swshAn, 512);
  assert.equal(swshP512.hunks.length, 5);
});

test('Optional shiny-lock bypass: G5 NDS & 3DS unlock locks only when explicitly enabled', () => {
  // 1. G5 NDS uncompressed CalcPID fixture
  const dec = new Uint8Array(0x8000);
  dec.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xfcc);
  const sdkStr = '[SDK+NINTENDO:DWC5.3.30054]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Nintendo:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) dec[0x1050 + i] = sdkStr.charCodeAt(i);
  const tailOff = 0x5200;
  const hookOff = tailOff + 18;
  dec[hookOff - 0xb2] = 0x00;
  dec[hookOff - 0xb1] = 0x20;
  writeThumbBl(dec, hookOff - 0xb0, 0x4100);
  dec.set(
    [0x01, 0x20, 0x06, 0x99, 0x00, 0x04, 0x22, 0x1c, 0x02, 0x40, 0x09, 0x04, 0x8a, 0x42, 0x00, 0xd0, 0x44, 0x40, 0x20, 0x1c, 0xf8, 0xbd],
    tailOff
  );
  const hdr = new Uint8Array(0x200);
  const hv = new DataView(hdr.buffer);
  for (const [off, s] of [[0x00, 'POKEMON W'], [0x0c, 'IRAF'], [0x10, '01']] as const) {
    for (let i = 0; i < s.length; i++) hdr[off + i] = s.charCodeAt(i);
  }
  hv.setUint32(0x20, 0x4000, true);
  hv.setUint32(0x28, 0x02004000, true);
  hv.setUint32(0x2c, dec.length, true);
  const ndsAnalysis = analyzeNdsArm9(parseNdsHeader(hdr, 128 * 1024 * 1024), dec);

  const ndsDefault = patchNdsArm9(hdr, dec, ndsAnalysis, 100);
  assert.equal(new DataView(ndsDefault.stub.bytes.buffer).getUint16(0x02, true), 0x2802); // cmp r0, #2 (locks kept)
  assert.equal(new DataView(ndsDefault.stub.bytes.buffer).getUint16(0x04, true), 0xd121); // bne .ret

  const ndsUnlocked = patchNdsArm9(hdr, dec, ndsAnalysis, 100, { unlockShinyLocks: true });
  assert.equal(new DataView(ndsUnlocked.stub.bytes.buffer).getUint16(0x02, true), 0x2801); // cmp r0, #1 (locks bypassed)
  assert.equal(new DataView(ndsUnlocked.stub.bytes.buffer).getUint16(0x04, true), 0xd021); // beq .ret

  // 2. 3DS CoreData::Setup with `cmp r0, #2; beq +0x40` (NO_RARE) right before `bl IsRareColor`
  const code = new Uint8Array(0x4000);
  const cv = new DataView(code.buffer);
  const isRareOff = 0x1000;
  [0xe6ff3070, 0xe0230820, 0xe6ff2071, 0xe0200821, 0xe0200002, 0xe3500010, 0x33a00001, 0x23a00000, 0xe12fff1e].forEach(
    (w, i) => cv.setUint32(isRareOff + i * 4, w, true)
  );
  cv.setUint32(0x1fe0, 0xe3500002, true); // cmp r0, #2 (NO_RARE)
  cv.setUint32(0x1fe4, 0x0a000010, true); // beq +0x40
  writeArmBl(code, 0x2000, isRareOff);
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
  const ctrAnalysis = analyze3dsCode(info, code);
  assert.equal(ctrAnalysis.noRareBranchOffset, 0x1fe4);

  const ctrDefault = patch3dsCode(code, ctrAnalysis, 100);
  assert.equal(ctrDefault.hunks.length, 1);

  const ctrUnlocked = patch3dsCode(code, ctrAnalysis, 100, { unlockShinyLocks: true });
  assert.equal(ctrUnlocked.hunks.length, 2);
  const patchedCtr = applyIps(code, ctrUnlocked.ipsPatch);
  assert.equal(new DataView(patchedCtr.buffer).getUint32(0x1fe4, true), 0xe320f000); // nop
});

test('Per-source toggles (G2 GBC & 3DS) and existing-rate inspection on already-patched ROMs', () => {
  // 1. G2 GBC: egg-only toggle patches only InitEgg + checksum (no wild/starter hooks)
  const gbc = createFixtureGbcRom();
  const gbcAnalysis = analyzeGbcRom(gbc);
  const eggOnly = patchGbcRom(gbc, gbcAnalysis, 100, { wild: false, staticGift: false, egg: true });
  assert.equal(eggOnly.hunks.length, 3); // 1 egg stub + 1 egg hook + 1 checksum
  assert.throws(
    () => patchGbcRom(gbc, gbcAnalysis, 100, { wild: false, staticGift: false, egg: false }),
    /au moins une source/
  );

  // 2. 3DS: egg-only toggle patches only CreateEgg
  const code = new Uint8Array(0x4000);
  const cv = new DataView(code.buffer);
  const isRareOff = 0x1000;
  [0xe6ff3070, 0xe0230820, 0xe6ff2071, 0xe0200821, 0xe0200002, 0xe3500010, 0x33a00001, 0x23a00000, 0xe12fff1e].forEach(
    (w, i) => cv.setUint32(isRareOff + i * 4, w, true)
  );
  writeArmBl(code, 0x2000, isRareOff);
  [0xe5d40023, 0xe2855001, 0xe1500005, 0xcaffffde].forEach((w, i) => cv.setUint32(0x2040 + i * 4, w, true));
  writeArmBl(code, 0x3000, isRareOff);
  [0xe2866001, 0xe1560007, 0x3affffe2].forEach((w, i) => cv.setUint32(0x3040 + i * 4, w, true));
  const ctrInfo: CtrContainerInfo = {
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
  const ctrAnalysis = analyze3dsCode(ctrInfo, code);
  const ctrEggOnly = patch3dsCode(code, ctrAnalysis, 100, { encounters: false, egg: true });
  assert.equal(ctrEggOnly.hunks.length, 1);
  assert.equal(ctrEggOnly.hunks[0].offset, 0x3044);

  // 3. Already-patched GBA ROM reports exact existingExtraRolls (81 for 1/100)
  const gba = createFixtureGbaRom();
  const gbaPatched = patchGbaRom(gba, analyzeGbaRom(gba), 100).patched;
  const gbaRecheck = analyzeGbaRom(gbaPatched);
  assert.equal(gbaRecheck.alreadyPatched, true);
  assert.equal(gbaRecheck.existingExtraRolls, 81);
  assert.match(gbaRecheck.warnings[0], /82 tirages PID/);
});

// Minimal Thumb-1 VM executing assembleThumbMod25() machine code to prove bit-exactness
function execThumbMod25(code: Uint8Array, inputPid: number): number {
  const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const r = new Uint32Array(16);
  r[0] = inputPid >>> 0;
  let pc = 0;
  let flagZ = false;
  let flagC = false;

  for (let steps = 0; steps < 500; steps++) {
    const insn = view.getUint16(pc, true);
    pc += 2;
    if (insn === 0x4770) return r[1]; // bx lr
    if ((insn & 0xf800) === 0x2000) {
      // mov rD, #imm8
      const rd = (insn >>> 8) & 7;
      r[rd] = insn & 0xff;
    } else if ((insn & 0xf800) === 0x0000) {
      // lsl rD, rM, #imm5
      const imm5 = (insn >>> 6) & 31;
      const rm = (insn >>> 3) & 7;
      const rd = insn & 7;
      r[rd] = (r[rm] << imm5) >>> 0;
    } else if ((insn & 0xf800) === 0x0800) {
      // lsr rD, rM, #imm5
      const imm5 = (insn >>> 6) & 31;
      const rm = (insn >>> 3) & 7;
      const rd = insn & 7;
      r[rd] = (r[rm] >>> imm5) >>> 0;
    } else if ((insn & 0xffc0) === 0x4300) {
      // orr rD, rM
      const rm = (insn >>> 3) & 7;
      const rd = insn & 7;
      r[rd] = (r[rd] | r[rm]) >>> 0;
    } else if ((insn & 0xf800) === 0x2800) {
      // cmp rN, #imm8
      const rn = (insn >>> 8) & 7;
      const imm8 = insn & 0xff;
      flagZ = r[rn] === imm8;
      flagC = r[rn] >= imm8;
    } else if ((insn & 0xf800) === 0x3800) {
      // sub rD, #imm8
      const rd = (insn >>> 8) & 7;
      const imm8 = insn & 0xff;
      flagC = r[rd] >= imm8;
      r[rd] = (r[rd] - imm8) >>> 0;
      flagZ = r[rd] === 0;
    } else if ((insn & 0xff00) === 0xd300) {
      // bcc
      let off = insn & 0xff;
      if (off & 0x80) off -= 0x100;
      if (!flagC) pc += 2 + off * 2;
    } else if ((insn & 0xff00) === 0xd100) {
      // bne
      let off = insn & 0xff;
      if (off & 0x80) off -= 0x100;
      if (!flagZ) pc += 2 + off * 2;
    } else {
      throw new Error(`Unexpected Thumb opcode 0x${insn.toString(16)} at pc=${pc - 2}`);
    }
  }
  throw new Error('Thumb mod25 VM exceeded step budget');
}

test('Phase 10 PKHeX Legality: Thumb mod25 VM, Method 1 PID/IV/Nature, G5 constraints, G2 DVs & XORoshiro128+', () => {
  // 1. Execute assembled ARMv4T Thumb mod25 machine code on edge cases
  const mod25Code = assembleThumbMod25();
  assert.equal(mod25Code.length, 24);
  for (const v of [0, 1, 24, 25, 26, 99, 100, 0x12345678, 0xdeadbeef, 0xffffffff]) {
    assert.equal(execThumbMod25(mod25Code, v), (v >>> 0) % 25);
  }

  // 2. G3 Method 1 PID/IV correlation + Synchro Nature preservation (1/100 = 81 extraRolls)
  let seed = 0x1337c0de;
  let shinies = 0;
  for (let i = 0; i < 400; i++) {
    const enc = simulateG3Method1Encounter(seed, 12345, 54321, 81, true);
    assert.equal(enc.method1Valid, true, 'Corrélation Méthode 1 PID/IV brisée');
    assert.equal(enc.finalNature, enc.origNature, 'Nature Synchro non préservée');
    if (enc.shiny) shinies++;
    seed = enc.nextSeed;
  }
  assert.ok(shinies >= 1, 'Aucun shiny généré sur 400 rencontres à 1/100');

  // 3. G5 CalcPID: preserves gender byte & ability slot even on 1/1 guaranteed shiny
  const g5 = simulateG5CalcPid(0xabcdef01, 42000, 1337, 0x7f, 1, 0xffffffff);
  assert.equal(g5.shiny, true);
  assert.equal(g5.genderPreserved, true);
  assert.equal(g5.abilityPreserved, true);

  // 4. G2 DV legality rules
  assert.equal(isLegalShinyG2(0x2a, 0xaa), true);
  assert.equal(isLegalShinyG2(0x1a, 0xaa), false); // Attack=1 not in shiny set
  assert.equal(isLegalShinyG2(0x2b, 0xaa), false); // Defense=11 != 10

  // 5. Switch XORoshiro128+ + < 16 legality
  let s0 = 0x0123456789abcdefcn & 0xffffffffffffffffn;
  let s1 = 0xfedcba9876543210n;
  let foundSwitchShiny = false;
  for (let i = 0; i < 50_000; i++) {
    const step = xoroshiro128PlusNext(s0, s1);
    s0 = step.s0;
    s1 = step.s1;
    const pid = Number(step.value & 0xffffffffn) >>> 0;
    if (isLegalShinyPid(1000, 2000, pid, 16)) {
      foundSwitchShiny = true;
      break;
    }
  }
  assert.equal(foundSwitchShiny, true);
});

test('Lot R1 Randomizer (G3 GBA): deterministic seed, trade evos, 3-stage starters, wilds, trainers & abilities', () => {
  // 1. PRNG determinism & preset matching
  const rA = new SeededRng('SOULLINK-42');
  const rB = new SeededRng('SOULLINK-42');
  for (let i = 0; i < 10; i++) assert.equal(rA.nextU32(), rB.nextU32());
  assert.equal(matchRandomizerPreset({ seed: 'X', ...RANDOMIZER_PRESETS.nuzlocke }), 'nuzlocke');

  // 2. Build a synthetic GBA Emerald ROM with gBaseStats, gEvolutionTable, sStarterMon, gWildMonHeaders, gTrainers
  const rom = createFixtureGbaRom();
  rom.fill(0x00, 0x20000, 0x2c000);
  const view = new DataView(rom.buffer);

  // gBaseStats at 0x20000 (412 * 28 = 11536 bytes)
  const bsOff = 0x20000;
  // Populate all valid species with basic BSTs & abilities
  for (let sp = 1; sp <= 411; sp++) {
    if (!isValidGen3Species(sp)) continue;
    const o = bsOff + sp * 28;
    rom.set([50, 50, 50, 50, 50, 50, 0, 0, 30, 64], o);
    rom[o + 22] = 65; // ability1
    rom[o + 23] = 0;
  }
  // Authentic Bulbasaur (#1) and Ivysaur (#2) signatures
  rom.set([0x2d, 0x31, 0x31, 0x2d, 0x41, 0x41, 0x0c, 0x03, 0x2d, 0x40], bsOff + 1 * 28);
  rom.set([0x3c, 0x3e, 0x3f, 0x3c, 0x50, 0x50, 0x0c, 0x03, 0x2d, 0x8d], bsOff + 2 * 28);

  // gEvolutionTable at 0x24000 (412 * 40 = 16480 bytes)
  const evoOff = 0x24000;
  // Bulbasaur (#1) -> Ivysaur (#2) lvl 16, Ivysaur (#2) -> Venusaur (#3) lvl 32 (3-stage!)
  rom.set([0x04, 0x00, 0x10, 0x00, 0x02, 0x00, 0x00, 0x00], evoOff + 1 * 40);
  rom.set([0x04, 0x00, 0x20, 0x00, 0x03, 0x00, 0x00, 0x00], evoOff + 2 * 40);
  // Charmander (#4) -> #5 -> #6 & Squirtle (#7) -> #8 -> #9 (more 3-stage candidates)
  rom.set([0x04, 0x00, 0x10, 0x00, 0x05, 0x00, 0x00, 0x00], evoOff + 4 * 40);
  rom.set([0x04, 0x00, 0x24, 0x00, 0x06, 0x00, 0x00, 0x00], evoOff + 5 * 40);
  rom.set([0x04, 0x00, 0x10, 0x00, 0x08, 0x00, 0x00, 0x00], evoOff + 7 * 40);
  rom.set([0x04, 0x00, 0x24, 0x00, 0x09, 0x00, 0x00, 0x00], evoOff + 8 * 40);
  // Kadabra (#64) -> Alakazam (#65) EVO_TRADE (5) & Onix (#95) -> Steelix (#208) EVO_TRADE_ITEM (6)
  rom.set([0x05, 0x00, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00], evoOff + 64 * 40);
  rom.set([0x06, 0x00, 0xc7, 0x00, 0xd0, 0x00, 0x00, 0x00], evoOff + 95 * 40);

  // sStarterMon at 0x29000: Treecko (277), Torchic (280), Mudkip (283)
  const stOff = 0x29000;
  rom.set([0x15, 0x01, 0x18, 0x01, 0x1b, 0x01], stOff);

  // Wild encounters: 4 headers at 0x2A000 pointing to land info at 0x2A200 -> 12 slots at 0x2A300
  const wildHdrOff = 0x2a000;
  const wildInfoOff = 0x2a200;
  const wildArrOff = 0x2a300;
  view.setUint8(wildInfoOff, 20);
  view.setUint32(wildInfoOff + 4, 0x08000000 + wildArrOff, true);
  for (let i = 0; i < 12; i++) {
    view.setUint8(wildArrOff + i * 4, 2);
    view.setUint8(wildArrOff + i * 4 + 1, 5);
    view.setUint16(wildArrOff + i * 4 + 2, 261, true); // Poochyena? Wait: use valid species 19 (Rattata)
    view.setUint16(wildArrOff + i * 4 + 2, 19, true);
  }
  for (let h = 0; h < 4; h++) {
    const o = wildHdrOff + h * 20;
    view.setUint8(o, 0);
    view.setUint8(o + 1, h);
    view.setUint32(o + 4, 0x08000000 + wildInfoOff, true);
  }
  rom[wildHdrOff + 4 * 20] = 0xff;
  rom[wildHdrOff + 4 * 20 + 1] = 0xff;

  // Trainers: 5 entries at 0x2B000 pointing to parties at 0x2B400
  const trOff = 0x2b000;
  const partyBase = 0x2b400;
  for (let t = 0; t < 5; t++) {
    const o = trOff + t * 40;
    const pOff = partyBase + t * 16;
    view.setUint8(o, 0); // flags = 0 (8 bytes per mon)
    view.setUint8(o + 32, 2); // partySize = 2
    view.setUint32(o + 36, 0x08000000 + pOff, true);
    for (let m = 0; m < 2; m++) {
      view.setUint16(pOff + m * 8 + 2, 20, true); // level 20
      view.setUint16(pOff + m * 8 + 4, 25, true); // Pikachu
    }
  }

  const tables = scanGbaRandomizerTables(rom, 'BPEF');
  assert.equal(tables.baseStatsOffset, bsOff);
  assert.equal(tables.evolutionTableOffset, evoOff);
  assert.deepEqual(tables.starterOffsets, [stOff, stOff + 2, stOff + 4]);
  assert.equal(tables.wildHeadersOffset, wildHdrOff);
  assert.equal(tables.trainersOffset, trOff);

  const res = applyGbaRandomizer(rom, tables, {
    ...RANDOMIZER_PRESETS.chaos,
    seed: 'SOULLINK-42',
    starters: 'three-stage',
    trainerLevelBoostPct: 20,
  });

  // Trade evos fixed (Kadabra -> lvl 37, Onix -> lvl 35)
  assert.equal(res.summary.tradeEvosFixed, 2);
  const pv = new DataView(res.patched.buffer);
  assert.equal(pv.getUint16(evoOff + 64 * 40, true), 4);
  assert.equal(pv.getUint16(evoOff + 64 * 40 + 2, true), 37);
  assert.equal(pv.getUint16(evoOff + 95 * 40, true), 4);
  assert.equal(pv.getUint16(evoOff + 95 * 40 + 2, true), 35);

  // Starters chosen exclusively from 3-stage pool {1, 4, 7}
  assert.equal(res.summary.starters.length, 3);
  for (const s of res.summary.starters) assert.ok([1, 4, 7].includes(s.after));

  // Wilds randomized to valid Gen 3 species
  assert.equal(res.summary.wildSlotsChanged, 12);
  for (let i = 0; i < 12; i++) assert.ok(isValidGen3Species(pv.getUint16(wildArrOff + i * 4 + 2, true)));

  // Trainers boosted +20% (20 -> 24) and randomized
  assert.equal(res.summary.trainerMonsChanged, 10);
  assert.equal(pv.getUint16(partyBase + 2, true), 24);

  // Wonder Guard (25) & Truant (54) banned in abilities
  for (let sp = 1; sp <= 411; sp++) {
    if (!isValidGen3Species(sp)) continue;
    const ab1 = res.patched[bsOff + sp * 28 + 22];
    assert.ok(ab1 !== 25 && ab1 !== 54, `Talent banni ${ab1} trouvé sur espèce #${sp}`);
  }

  // Spoiler Log generated & composable with legal shiny patch
  assert.match(res.spoilerLog, /SOULLINK-42/);
  const shinyAnalysis = analyzeGbaRom(res.patched);
  assert.equal(shinyAnalysis.readyToPatch, true);
  const combined = patchGbaRom(res.patched, shinyAnalysis, 100);
  assert.ok(combined.ipsPatch !== null);
});

test('Lot R2 Randomizer (G1 GB & G2 GBC): trade evos, catch rate, G1 wilds (no MissingNo) & global checksum', () => {
  // 1. G1 Red fixture with BaseStats, 4 trade evos, and 10-slot wild block
  const g1 = new Uint8Array(64 * 1024);
  g1.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
  const redTitle = 'POKEMON RED';
  for (let i = 0; i < redTitle.length; i++) g1[0x0134 + i] = redTitle.charCodeAt(i);
  const g1Hdr = detectGbGen1Header(g1);
  assert.ok(g1Hdr);
  assert.equal(g1Hdr.gameName, 'Pokémon Rouge (G1)');

  // BaseStats at 0x4200 (28 bytes * 150)
  g1.set([0x01, 0x2d, 0x31, 0x31, 0x2d, 0x41], 0x4200);
  g1.set([0x02, 0x3c, 0x3e, 0x3f, 0x3c, 0x50], 0x4200 + 28);
  // 4 trade evolutions (`03 01 <target> 00`)
  g1.set([0x03, 0x01, 0x95, 0x00], 0x6000); // Alakazam
  g1.set([0x03, 0x01, 0x7e, 0x00], 0x6010); // Machamp
  g1.set([0x03, 0x01, 0x31, 0x00], 0x6020); // Golem
  g1.set([0x03, 0x01, 0x0e, 0x00], 0x6030); // Gengar
  // 10-slot wild grass block at 0x7000 (rate=25 + 10 × [lvl=5, Pidgey=0x24])
  g1[0x7000] = 25;
  for (let i = 0; i < 10; i++) {
    g1[0x7001 + i * 2] = 5;
    g1[0x7002 + i * 2] = 0x24;
  }

  const g1Tables = scanGbGen1Tables(g1);
  assert.equal(g1Tables.baseStatsOffset, 0x4200);
  assert.equal(g1Tables.tradeEvoOffsets.length, 4);
  assert.equal(g1Tables.wildBlockOffsets.length, 1);

  const g1Res = applyGbRandomizer(g1, g1Tables, { ...RANDOMIZER_PRESETS.nuzlocke, seed: 'GEN1-RUN' }, true);
  assert.equal(g1Res.summary.tradeEvosFixed, 4);
  assert.equal(g1Res.patched[0x6000], 0x01); // EV_LEVEL
  assert.equal(g1Res.patched[0x6001], 37);   // Level 37
  assert.equal(g1Res.summary.wildSlotsChanged, 10);
  const validG1 = new Set(G1_DEX_TO_INTERNAL);
  for (let i = 0; i < 10; i++) assert.ok(validG1.has(g1Res.patched[0x7002 + i * 2]));
  const expectedSum = computeGbGlobalChecksum(g1Res.patched);
  assert.equal((g1Res.patched[0x014e] << 8) | g1Res.patched[0x014f], expectedSum);
  assert.deepEqual(applyIps(g1, g1Res.ipsPatch), g1Res.patched);

  // 2. G2 Crystal fixture with BaseStats + trade evos (Alakazam 65, Scizor 212)
  const g2 = createFixtureGbcRom();
  g2.set([0x01, 0x2d, 0x31, 0x31, 0x2d, 0x41, 0x41], 0x5000);
  g2.set([0x02, 0x3c, 0x3e, 0x3f, 0x3c, 0x50, 0x50], 0x5000 + 32);
  g2.set([0x05, 0xff, 65, 0x00], 0x6200);  // Kadabra -> Alakazam
  g2.set([0x05, 0x8f, 212, 0x00], 0x6210); // Scyther -> Scizor (Metal Coat)
  const g2Tables = scanGbcGen2Tables(g2);
  assert.equal(g2Tables.baseStatsOffset, 0x5000);
  assert.equal(g2Tables.tradeEvoOffsets.length, 2);
  const g2Res = applyGbRandomizer(g2, g2Tables, { ...RANDOMIZER_PRESETS.qol, seed: 'G2-QOL' }, false);
  assert.equal(g2Res.summary.tradeEvosFixed, 2);
  assert.equal(g2Res.patched[0x6200], 0x01);
  assert.equal(g2Res.patched[0x6201], 37);
  assert.equal(g2Res.patched[0x6210], 0x01);
  assert.equal(g2Res.patched[0x6211], 37);
});

// Build a valid minimal NARC archive from raw subfile buffers
function buildFixtureNarc(subfiles: Uint8Array[]): Uint8Array {
  const btafSize = 12 + subfiles.length * 8;
  const btnfSize = 16;
  let dataSize = 0;
  for (const s of subfiles) dataSize += s.length;
  const gmifSize = 8 + dataSize;
  const totalSize = 16 + btafSize + btnfSize + gmifSize;

  const out = new Uint8Array(totalSize);
  const v = new DataView(out.buffer);
  const writeTag = (off: number, tag: string) => {
    for (let i = 0; i < 4; i++) out[off + i] = tag.charCodeAt(i);
  };
  writeTag(0, 'NARC');
  v.setUint16(4, 0xfffe, true);
  v.setUint16(6, 0x0100, true);
  v.setUint32(8, totalSize, true);
  v.setUint16(12, 16, true);
  v.setUint16(14, 3, true);

  // BTAF
  writeTag(16, 'BTAF');
  v.setUint32(20, btafSize, true);
  v.setUint32(24, subfiles.length, true);
  let cursor = 0;
  for (let i = 0; i < subfiles.length; i++) {
    v.setUint32(28 + i * 8, cursor, true);
    cursor += subfiles[i].length;
    v.setUint32(28 + i * 8 + 4, cursor, true);
  }

  // BTNF
  const btnfOff = 16 + btafSize;
  writeTag(btnfOff, 'BTNF');
  v.setUint32(btnfOff + 4, btnfSize, true);

  // GMIF
  const gmifOff = btnfOff + btnfSize;
  writeTag(gmifOff, 'GMIF');
  v.setUint32(gmifOff + 4, gmifSize, true);
  let pos = gmifOff + 8;
  for (const s of subfiles) {
    out.set(s, pos);
    pos += s.length;
  }
  return out;
}

test('Lot R3 Randomizer (NDS G4/G5): NitroFS FNT/FAT/NARC streaming patches evo, personal & trainers', async () => {
  // Build 4 Platinum NARCs: personal, evo, trdata, trpoke
  const personalSubs: Uint8Array[] = [new Uint8Array(44)];
  for (let sp = 1; sp <= 10; sp++) {
    const p = new Uint8Array(44);
    p.set([50, 50, 50, 50, 50, 50, 0, 0, 20], 0); // catchRate=20
    p[22] = 65; // ability1
    p[23] = 0;
    personalSubs.push(p);
  }
  const personalNarc = buildFixtureNarc(personalSubs);

  const evoSub0 = new Uint8Array(42);
  const evoSub1 = new Uint8Array(42);
  const ev1 = new DataView(evoSub1.buffer);
  ev1.setUint16(0, 5, true); // EVO_TRADE -> lvl 37
  ev1.setUint16(4, 65, true);
  ev1.setUint16(6, 6, true); // EVO_TRADE_ITEM -> lvl 35
  ev1.setUint16(10, 212, true);
  const evoNarc = buildFixtureNarc([evoSub0, evoSub1]);

  const trDataSub0 = new Uint8Array(20);
  const trDataSub1 = new Uint8Array(20);
  trDataSub1[0] = 0; // flags = 0
  trDataSub1[3] = 2; // partyCount = 2
  const trDataNarc = buildFixtureNarc([trDataSub0, trDataSub1]);

  const trPokeSub0 = new Uint8Array(8);
  const trPokeSub1 = new Uint8Array(16);
  const tpv = new DataView(trPokeSub1.buffer);
  tpv.setUint16(2, 20, true); // lvl 20
  tpv.setUint16(4, 25, true); // Pikachu
  tpv.setUint16(10, 25, true); // lvl 25
  tpv.setUint16(12, 1, true); // Bulbasaur
  const trPokeNarc = buildFixtureNarc([trPokeSub0, trPokeSub1]);

  // Build NitroFS FNT with `poketool/personal/{pl_personal.narc,evo.narc}` and `poketool/trainer/{trdata.narc,trpoke.narc}`
  // Directories: 0=root -> 1=poketool -> 2=personal (files 0,1), 3=trainer (files 2,3)
  const fnt = new Uint8Array(0x200);
  const fv = new DataView(fnt.buffer);
  const writeDirSub = (dirIdx: number, subOff: number, firstFileId: number, parentOrCount: number) => {
    fv.setUint32(dirIdx * 8, subOff, true);
    fv.setUint16(dirIdx * 8 + 4, firstFileId, true);
    fv.setUint16(dirIdx * 8 + 6, parentOrCount, true);
  };
  const writeSubDir = (off: number, name: string, id: number): number => {
    fnt[off] = 0x80 | name.length;
    for (let i = 0; i < name.length; i++) fnt[off + 1 + i] = name.charCodeAt(i);
    fv.setUint16(off + 1 + name.length, 0xf000 | id, true);
    return off + 3 + name.length;
  };
  const writeSubFile = (off: number, name: string): number => {
    fnt[off] = name.length;
    for (let i = 0; i < name.length; i++) fnt[off + 1 + i] = name.charCodeAt(i);
    return off + 1 + name.length;
  };

  writeDirSub(0, 0x40, 0, 4); // 4 dirs total
  writeDirSub(1, 0x60, 0, 0xf000);
  writeDirSub(2, 0x90, 0, 0xf001);
  writeDirSub(3, 0xd0, 2, 0xf001);

  writeSubDir(0x40, 'poketool', 1);
  let p = writeSubDir(0x60, 'personal', 2);
  writeSubDir(p, 'trainer', 3);
  p = writeSubFile(0x90, 'pl_personal.narc');
  writeSubFile(p, 'evo.narc');
  p = writeSubFile(0xd0, 'trdata.narc');
  writeSubFile(p, 'trpoke.narc');

  // Assemble synthetic .nds image
  const rom = new Uint8Array(0x10000);
  const rv = new DataView(rom.buffer);
  const fntOff = 0x1000;
  const fatOff = 0x2000;
  const f0Off = 0x3000;
  const f1Off = f0Off + personalNarc.length;
  const f2Off = f1Off + evoNarc.length;
  const f3Off = f2Off + trDataNarc.length;

  rv.setUint32(0x40, fntOff, true);
  rv.setUint32(0x44, fnt.length, true);
  rv.setUint32(0x48, fatOff, true);
  rv.setUint32(0x4c, 32, true); // 4 FAT entries

  rom.set(fnt, fntOff);
  const fatPairs = [
    [f0Off, f1Off],
    [f1Off, f2Off],
    [f2Off, f3Off],
    [f3Off, f3Off + trPokeNarc.length],
  ];
  fatPairs.forEach(([s, e], i) => {
    rv.setUint32(fatOff + i * 8, s, true);
    rv.setUint32(fatOff + i * 8 + 4, e, true);
  });
  rom.set(personalNarc, f0Off);
  rom.set(evoNarc, f1Off);
  rom.set(trDataNarc, f2Off);
  rom.set(trPokeNarc, f3Off);

  const readSlice = async (s: number, e: number) => rom.slice(s, e);
  const idx = await indexNdsRandomizerNarcs(rom.subarray(0, 0x200), 'CPUF', rom.length, readSlice);
  assert.ok(idx);
  assert.ok(idx.personal && idx.evo && idx.trdata && idx.trpoke);

  const res = await applyNdsRandomizerFromSlices(idx, readSlice, {
    ...RANDOMIZER_PRESETS.chaos,
    seed: 'PLAT-NARC',
    trainerLevelBoostPct: 20,
  });

  assert.equal(res.summary.tradeEvosFixed, 2);
  assert.equal(res.summary.catchRatesRaised, 10);
  assert.equal(res.summary.abilitiesChanged, 10);
  assert.equal(res.summary.trainerMonsChanged, 2);
  assert.equal(res.hunks.length, 3); // evo + personal + trpoke
  assert.match(res.spoilerLog, /PLAT-NARC/);

  // Verify evo.narc patch converted EVO_TRADE -> EVO_LEVEL (4) lvl 37
  const evoHunk = res.hunks.find((h) => h.offset === f1Off)!;
  const evoSubOff = evoHunk.after.length - 42;
  const evAfter = new DataView(evoHunk.after.buffer, evoHunk.after.byteOffset + evoSubOff);
  assert.equal(evAfter.getUint16(0, true), 4);
  assert.equal(evAfter.getUint16(2, true), 37);

  // Verify trpoke.narc boosted level 20 -> 24
  const tpHunk = res.hunks.find((h) => h.offset === f3Off)!;
  const tpSubOff = tpHunk.after.length - 16;
  const tpAfter = new DataView(tpHunk.after.buffer, tpHunk.after.byteOffset + tpSubOff);
  assert.equal(tpAfter.getUint16(2, true), 24);
});

test('Lot R4 IronMON: preserves exact BST when shuffling base stats, avoids ??? type, randomizes evolutions', () => {
  assert.equal(matchRandomizerPreset({ seed: 'IRON', ...RANDOMIZER_PRESETS.ironmon }), 'ironmon');

  const rom = createFixtureGbaRom();
  rom.fill(0x00, 0x20000, 0x2c000);
  const bsOff = 0x20000;
  for (let sp = 1; sp <= 411; sp++) {
    if (!isValidGen3Species(sp)) continue;
    rom.set([40, 50, 60, 70, 80, 90, 0, 0, 45, 64], bsOff + sp * 28);
  }
  rom.set([0x2d, 0x31, 0x31, 0x2d, 0x41, 0x41, 0x0c, 0x03, 0x2d, 0x40], bsOff + 1 * 28);
  rom.set([0x3c, 0x3e, 0x3f, 0x3c, 0x50, 0x50, 0x0c, 0x03, 0x2d, 0x8d], bsOff + 2 * 28);

  const evoOff = 0x24000;
  rom.set([0x04, 0x00, 0x10, 0x00, 0x02, 0x00, 0x00, 0x00], evoOff + 1 * 40);
  rom.set([0x04, 0x00, 0x20, 0x00, 0x03, 0x00, 0x00, 0x00], evoOff + 2 * 40);

  const tables = scanGbaRandomizerTables(rom, 'BPEF');
  const res = applyGbaRandomizer(rom, tables, { ...RANDOMIZER_PRESETS.ironmon, seed: 'KAIZO-99' });

  // Bulbasaur BST (45+49+49+45+65+65 = 318) must be strictly preserved after shuffling
  const o1 = bsOff + 1 * 28;
  const newBst =
    res.patched[o1] + res.patched[o1 + 1] + res.patched[o1 + 2] +
    res.patched[o1 + 3] + res.patched[o1 + 4] + res.patched[o1 + 5];
  assert.equal(newBst, 318);
  assert.equal(res.summary.statsShuffled, 386);
  assert.equal(res.summary.typesRandomized, 386);
  assert.equal(res.summary.evosRandomized, 2);

  // Never emit TYPE_MYSTERY (9) in Gen 3
  for (let sp = 1; sp <= 411; sp++) {
    if (!isValidGen3Species(sp)) continue;
    assert.notEqual(res.patched[bsOff + sp * 28 + 6], 9);
    assert.notEqual(res.patched[bsOff + sp * 28 + 7], 9);
  }
  const evoTarget = new DataView(res.patched.buffer).getUint16(evoOff + 1 * 40 + 4, true);
  assert.ok(isValidGen3Species(evoTarget));
});

test('Settings String (SoulLink / IronMON): round-trips presets & custom configs and rejects invalid codes', () => {
  assert.equal(RANDOMIZER_PRESETS.ironmon.trainerLevelBoostPct, 40);

  // 1. Named preset round-trip (v4 versioned format + legacy SF3 retrocompatibility)
  const presetCode = encodeSettingsString(100, { seed: 'DUO-2026', ...RANDOMIZER_PRESETS.nuzlocke });
  assert.equal(presetCode, 'SF4:v1:100:nuzlocke:DUO-2026');
  const dec1 = decodeSettingsString(presetCode);
  assert.equal(dec1.denom, 100);
  assert.equal(dec1.algoVersion, 'v1');
  assert.equal(dec1.config.seed, 'DUO-2026');
  assert.equal(matchRandomizerPreset(dec1.config), 'nuzlocke');
  const decLegacy = decodeSettingsString('SF3:100:nuzlocke:DUO-2026');
  assert.equal(decLegacy.algoVersion, 'legacy-sf3');
  assert.deepEqual(decLegacy.config, dec1.config);

  // 2. Custom flags round-trip
  const customCfg = {
    ...RANDOMIZER_PRESETS.qol,
    seed: 'CUSTOM-7',
    starters: 'three-stage' as const,
    wilds: 'similar-bst' as const,
    trainers: 'random' as const,
    trainerLevelBoostPct: 25,
    minCatchRate: 60,
    shuffleBaseStats: true,
    randomizeTypes: true,
  };
  const customCode = encodeSettingsString(512, customCfg);
  const dec2 = decodeSettingsString(customCode);
  assert.equal(dec2.denom, 512);
  assert.deepEqual(dec2.config, customCfg);

  // 3. Rejects malformed codes
  assert.throws(() => decodeSettingsString('INVALID'), /invalide/);
  assert.throws(() => decodeSettingsString('SF3:99999:nuzlocke:SEED'), /invalide/);
});

test('NDS encdata.narc (DPPl 424 B & BW 232 B) and G2 GBC wild encounter randomization', async () => {
  // 1. Platinum (DPPl 424 B) encdata.narc
  const dpplZone = new Uint8Array(424);
  const dv = new DataView(dpplZone.buffer);
  for (let i = 0; i < 12; i++) dv.setUint32(4 + i * 8 + 4, 16, true); // walk 12
  for (let i = 0; i < 10; i++) dv.setUint32(100 + i * 4, 19, true); // swarm/day/night/radar 10
  for (let i = 0; i < 10; i++) dv.setUint32(164 + i * 4, 25, true); // dual-slot 10
  for (const base of [208, 296, 340, 384]) {
    for (let i = 0; i < 5; i++) dv.setUint32(base + i * 8 + 4, 129, true); // surf + 3 rods
  }
  const dpplEncNarc = buildFixtureNarc([dpplZone]);

  // Build minimal NitroFS with `fielddata/encountdata/pl_enc_data.narc`
  const buildSingleFileNds = (dirs: string[], fileName: string, fileData: Uint8Array) => {
    const fnt = new Uint8Array(0x200);
    const fv = new DataView(fnt.buffer);
    const dirCount = dirs.length + 1;
    let subCur = dirCount * 8;
    for (let d = 0; d < dirCount; d++) {
      fv.setUint32(d * 8, subCur, true);
      fv.setUint16(d * 8 + 4, 0, true);
      fv.setUint16(d * 8 + 6, d === 0 ? dirCount : 0xf000 | (d - 1), true);
      if (d < dirs.length) {
        const name = dirs[d];
        fnt[subCur] = 0x80 | name.length;
        for (let i = 0; i < name.length; i++) fnt[subCur + 1 + i] = name.charCodeAt(i);
        fv.setUint16(subCur + 1 + name.length, 0xf000 | (d + 1), true);
        subCur += 3 + name.length + 1; // +1 zero terminator
      } else {
        fnt[subCur] = fileName.length;
        for (let i = 0; i < fileName.length; i++) fnt[subCur + 1 + i] = fileName.charCodeAt(i);
        subCur += 1 + fileName.length + 1;
      }
    }
    const rom = new Uint8Array(0x4000 + fileData.length);
    const rv = new DataView(rom.buffer);
    rv.setUint32(0x40, 0x1000, true);
    rv.setUint32(0x44, fnt.length, true);
    rv.setUint32(0x48, 0x2000, true);
    rv.setUint32(0x4c, 8, true);
    rom.set(fnt, 0x1000);
    rv.setUint32(0x2000, 0x3000, true);
    rv.setUint32(0x2004, 0x3000 + fileData.length, true);
    rom.set(fileData, 0x3000);
    return rom;
  };

  const platRom = buildSingleFileNds(['fielddata', 'encountdata'], 'pl_enc_data.narc', dpplEncNarc);
  const platSlice = async (s: number, e: number) => platRom.slice(s, e);
  const platIdx = await indexNdsRandomizerNarcs(platRom.subarray(0, 0x200), 'CPUF', platRom.length, platSlice);
  assert.ok(platIdx?.encdata);
  const platRes = await applyNdsRandomizerFromSlices(platIdx, platSlice, {
    ...RANDOMIZER_PRESETS.nuzlocke,
    seed: 'DPPL-WILD',
    wilds: 'random',
    noLegendariesInWilds: true,
  });
  assert.equal(platRes.summary.wildSlotsChanged, 52);
  assert.equal(platRes.hunks.length, 1);

  // 2. Black (BW 232 B) encdata.narc at `a/1/2/6`
  const bwZone = new Uint8Array(232);
  const bv = new DataView(bwZone.buffer);
  for (let i = 0; i < 56; i++) bv.setUint16(8 + i * 4, 504, true); // Patrat
  const bwEncNarc = buildFixtureNarc([bwZone]);
  const bwRom = buildSingleFileNds(['a', '1', '2'], '6', bwEncNarc);
  const bwSlice = async (s: number, e: number) => bwRom.slice(s, e);
  const bwIdx = await indexNdsRandomizerNarcs(bwRom.subarray(0, 0x200), 'IRBF', bwRom.length, bwSlice);
  assert.ok(bwIdx?.encdata);
  const bwRes = await applyNdsRandomizerFromSlices(bwIdx, bwSlice, {
    ...RANDOMIZER_PRESETS.chaos,
    seed: 'BW-WILD',
    wilds: 'random',
    noLegendariesInWilds: true,
  });
  assert.equal(bwRes.summary.wildSlotsChanged, 56);
  assert.equal(bwRes.hunks.length, 1);

  // 3. G2 GBC 47-byte grass wild entries (3 contiguous routes = 63 slots)
  const gbc = createFixtureGbcRom();
  const baseWild = 0xc000;
  for (let r = 0; r < 3; r++) {
    const off = baseWild + r * 47;
    gbc.set([1 + r, 2 + r, 10, 10, 10], off); // group, map, morning/day/night rates
    for (let i = 0; i < 21; i++) {
      gbc[off + 5 + i * 2] = 4 + (i % 5); // level 4..8
      gbc[off + 6 + i * 2] = 16; // Pidgey
    }
  }
  gbc[baseWild + 3 * 47] = 0xff; // G2 wild table terminator (db -1)
  const g2Tables = scanGbcGen2Tables(gbc);
  assert.equal(g2Tables.wildBlockOffsets.length, 3);
  const g2Res = applyGbRandomizer(gbc, g2Tables, {
    ...RANDOMIZER_PRESETS.nuzlocke,
    seed: 'G2-WILD',
    wilds: 'random',
    noLegendariesInWilds: true,
  });
  assert.equal(g2Res.summary.wildSlotsChanged, 63);
  for (const blockOff of g2Tables.wildBlockOffsets) {
    for (let i = 0; i < 21; i++) {
      const sp = g2Res.patched[blockOff + i * 2 + 1];
      assert.ok(sp >= 1 && sp <= 251);
      assert.equal(G2_LEGENDARIES.has(sp), false);
    }
  }
});

test('Phase 0 P0: IPS adjacent 0x454F45/0x454F46 EOF regression, fail-closed GBA plugin, safeStorage & integer math', () => {
  // 1. Exact IPS adjacent EOF boundary bug regression (two distinct contiguous hunks at 0x454F45 & 0x454F46)
  const rom = new Uint8Array(0x455000).fill(0xaa);
  const expected = new Uint8Array(rom);
  expected[0x454f45] = 0x11;
  expected[0x454f46] = 0x22;
  expected[0x454f47] = 0x33;

  const patch = encodeIpsPatch(
    [
      { offset: 0x454f45, label: 'Hunk A', before: new Uint8Array([0xaa]), after: new Uint8Array([0x11]) },
      { offset: 0x454f46, label: 'Hunk B', before: new Uint8Array([0xaa, 0xaa]), after: new Uint8Array([0x22, 0x33]) },
    ],
    rom
  );
  const applied = applyIps(rom, patch);
  assert.deepEqual(applied, expected);

  // normalizeHunks must reject overlapping hunks
  assert.throws(
    () =>
      normalizeHunks([
        { offset: 0x10, label: 'A', before: new Uint8Array([0, 0]), after: new Uint8Array([1, 2]) },
        { offset: 0x11, label: 'B', before: new Uint8Array([0]), after: new Uint8Array([3]) },
      ]),
    /Chevauchement/
  );

  // 2. Fail-closed GBA pokeemerald plugin rejects unsafe GCC register allocation (rBase = r0 clobbered by stub)
  const badGccRom = createFixtureGbaRom();
  const hookPos = 0x018400;
  badGccRom.fill(0x00, hookPos, hookPos + 22);
  // rBase = r0 (Rb=0 -> 0x7a81, 0x7ac2, 0x7b02, 0x7b42) must be rejected fail-closed
  badGccRom.set(
    [0x81, 0x7a, 0xc2, 0x7a, 0x12, 0x02, 0x11, 0x43, 0x02, 0x7b, 0x12, 0x04, 0x11, 0x43, 0x42, 0x7b, 0x12, 0x06, 0x11, 0x43, 0x06, 0x91],
    hookPos
  );
  const badAnalysis = analyzeGbaRom(badGccRom);
  assert.equal(badAnalysis.readyToPatch, false);
  assert.equal(badAnalysis.pluginMatch, null);

  // Valid vanilla GBA stub uses stack store `str r4, [sp, #0x28]` (0x940a, no r9) + SFv1 magic
  const goodRom = createFixtureGbaRom();
  const goodRes = patchGbaRom(goodRom, analyzeGbaRom(goodRom), 100);
  const sv = new DataView(goodRes.stub.bytes.buffer, goodRes.stub.bytes.byteOffset);
  assert.equal(sv.getUint16(0x16, true), 0x940a); // str r4, [sp, #0x28]
  assert.equal(sv.getUint16(0x5e, true), 0x39a2); // sub r1, #162 (post-VBlank window [162..217])
  assert.equal(sv.getUint16(0x60, true), 0x2938); // cmp r1, #56
  assert.equal(sv.getUint16(0x6a, true), 0x1c21); // mov r1, r4 (restores r1 = OTID)
  assert.equal(sv.getUint32(GBA_STUB_POOL_MAGIC, true), GBA_STUB_MAGIC);
  assert.equal(analyzeGbaRom(goodRes.patched).alreadyPatched, true);

  // 3. safeStorage survives SecurityError on getItem/setItem and falls back to memory
  const throwingBackend = {
    getItem() {
      throw new Error('SecurityError: storage denied');
    },
    setItem() {
      throw new Error('SecurityError: storage denied');
    },
  };
  const store = createSafeStorage(throwingBackend);
  assert.equal(store.get('k'), null);
  store.set('k', 'dark');
  assert.equal(store.get('k'), 'dark');

  // 4. computeRerollPlan rejects non-integer denominators and exposes UNBOUNDED_ROLLS
  assert.throws(() => computeRerollPlan(2.5, 8192), /entier/);
  assert.equal(computeRerollPlan(1, 8192).extraRolls, UNBOUNDED_ROLLS);
});

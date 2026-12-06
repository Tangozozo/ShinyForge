import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyze3dsCode,
  autoDecompress3dsCode,
  encodeArmImm12,
  parse3dsHeader,
  parse3dsHeaderFromSlices,
  patch3dsCode,
  type CtrContainerInfo,
} from '../src/core/ctr/patcher.ts';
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
import { analyzeNdsArm9, parseNdsHeader, patchNdsArm9 } from '../src/core/nds/patcher.ts';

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
  assert.equal(stubView.getUint16(0x2a, true), 0x2808);
  assert.equal(stubView.getUint16(0x54, true), 0x4718);
  assert.equal(stubView.getUint32(0x58, true), 81);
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

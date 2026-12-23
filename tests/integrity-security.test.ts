import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeGbOrGbaBuffer, detectRomFileBucket, loadAndAnalyzeCtrFile } from '../src/app/rom-loader.ts';
import { encodeBpsPatch } from '../src/core/bps.ts';
import { readAscii, readAsciiDiagnostic } from '../src/core/bytes.ts';
import {
  analyze3dsCode,
  parse3dsHeader,
  parse3dsHeaderFromSlices,
  verify3dsExefsCodeHash,
  type CtrContainerInfo,
} from '../src/core/ctr/patcher.ts';
import { blzCompress, blzDecompress } from '../src/core/nds/blz.ts';
import { parseNarc, parseNitroFsIndex } from '../src/core/nds/narc.ts';
import { parseNdsOverlayTable, readOverlayDecompressed } from '../src/core/nds/overlays.ts';
import { parseNdsHeader, patchNdsArm9, type NdsAnalysis } from '../src/core/nds/patcher.ts';
import { lz4DecompressBlock } from '../src/core/nx/lz4.ts';
import {
  extractNsoTextSegment,
  NSO_HEADER_SIZE,
  parseNsoHeader,
  verifyNsoBufferTextHash,
} from '../src/core/nx/nso.ts';
import { analyzeSwitchNso, encodePchtxtPatch } from '../src/core/nx/patcher.ts';
import {
  applyIpsBytes,
  assertDifferentialPatch,
  revertPatchHunks,
  verifyDifferentialPatch,
} from '../src/core/patch-validator.ts';
import { scanGbGen1Tables, scanGbcGen2Tables } from '../src/core/randomizer/gb.ts';
import { scanGbaRandomizerTables } from '../src/core/randomizer/gba.ts';
import { applyNdsRandomizerFromSlices, type NdsRandomizerIndex } from '../src/core/randomizer/nds.ts';
import { SeededRng } from '../src/core/randomizer/rng.ts';
import {
  decodeSettingsString,
  encodeSettingsString,
  RANDOMIZER_PRESETS,
  type RandomizerConfig,
} from '../src/core/randomizer/types.ts';
import { buildStoredZip } from '../src/core/zip.ts';
import { buildCompatMetaRow, formatCompatTier } from '../src/core/compat-db.ts';
import { build3dsSdBundleZip, sanitizeFilenamePart } from '../src/ui/export-helpers.ts';
import {
  applyImportedSettingsToUi,
  applyRandomizerPresetToUi,
  ConfigHistory,
  readRandomizerConfigFromUi,
  resetConfigPanelToDefaults,
  resolveActiveQuickProfile,
  type ConfigPanelElements,
} from '../src/ui/config-panel.ts';
import { renderHexDiff } from '../src/ui/inspector.ts';

function buildMinimalNarc(entriesData: Uint8Array[]): Uint8Array {
  const btafSize = 12 + entriesData.length * 8;
  const btnfSize = 16;
  let dataSize = 0;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const e of entriesData) {
    starts.push(dataSize);
    dataSize += e.length;
    ends.push(dataSize);
    while (dataSize % 4 !== 0) dataSize++;
  }
  const gmifSize = 8 + dataSize;
  const total = 16 + btafSize + btnfSize + gmifSize;
  const buf = new Uint8Array(total);
  const v = new DataView(buf.buffer);
  const enc = new TextEncoder();
  buf.set(enc.encode('NARC'), 0);
  v.setUint16(0x0c, 16, true);
  let pos = 16;
  buf.set(enc.encode('BTAF'), pos);
  v.setUint32(pos + 4, btafSize, true);
  v.setUint32(pos + 8, entriesData.length, true);
  for (let i = 0; i < entriesData.length; i++) {
    v.setUint32(pos + 12 + i * 8, starts[i], true);
    v.setUint32(pos + 12 + i * 8 + 4, ends[i], true);
  }
  pos += btafSize;
  buf.set(enc.encode('BTNF'), pos);
  v.setUint32(pos + 4, btnfSize, true);
  pos += btnfSize;
  buf.set(enc.encode('GMIF'), pos);
  v.setUint32(pos + 4, gmifSize, true);
  const gmifData = pos + 8;
  for (let i = 0; i < entriesData.length; i++) {
    buf.set(entriesData[i], gmifData + starts[i]);
  }
  return buf;
}

test('Integrity P0: verifyDifferentialPatch detects unauthorized writes, mismatches & size changes, and revertPatchHunks restores exact bytes', () => {
  const src = new Uint8Array(64);
  for (let i = 0; i < src.length; i++) src[i] = i;
  const patched = new Uint8Array(src);
  const hunks = [
    { offset: 8, label: 'h1', before: src.slice(8, 12), after: new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]) },
    { offset: 40, label: 'h2', before: src.slice(40, 44), after: new Uint8Array([0x11, 0x22, 0x33, 0x44]) },
  ];
  for (const h of hunks) patched.set(h.after, h.offset);

  const ok = assertDifferentialPatch(src, patched, hunks);
  assert.equal(ok.ok, true);
  assert.equal(ok.authorizedBytes, 8);
  assert.equal(ok.changedBytes, 8);

  // Deterministic undo / rollback
  const restored = revertPatchHunks(patched, hunks);
  assert.deepEqual(restored, src);

  // Unauthorized byte outside hunk range
  const tamperedOutside = new Uint8Array(patched);
  tamperedOutside[20] ^= 0xff;
  const rOut = verifyDifferentialPatch(src, tamperedOutside, hunks);
  assert.equal(rOut.ok, false);
  assert.equal(rOut.unauthorizedOffset, 20);
  assert.throws(() => assertDifferentialPatch(src, tamperedOutside, hunks), /hors plage autorisée/);

  // Divergent byte inside hunk range
  const tamperedInside = new Uint8Array(patched);
  tamperedInside[9] ^= 0xff;
  const rIn = verifyDifferentialPatch(src, tamperedInside, hunks);
  assert.equal(rIn.ok, false);
  assert.equal(rIn.mismatchOffset, 9);

  // Size mismatch
  const rSize = verifyDifferentialPatch(src, new Uint8Array(32), hunks);
  assert.equal(rSize.ok, false);
  assert.equal(rSize.sizeMatch, false);

  // Truncated before hunk rejected for rollback
  assert.throws(
    () => revertPatchHunks(patched, [{ offset: 8, label: 'short', before: new Uint8Array(2), after: new Uint8Array(4) }]),
    /Annulation impossible/
  );
});

test('Integrity P0: applyIpsBytes rejects OOB RLE & normal records instead of silently truncating', () => {
  const src = new Uint8Array(16);
  // IPS RLE at offset 12, rleLen 10 -> 22 > 16
  const oobRle = new Uint8Array([
    0x50, 0x41, 0x54, 0x43, 0x48, // PATCH
    0x00, 0x00, 0x0c,             // offset 12
    0x00, 0x00,                   // RLE marker
    0x00, 0x0a, 0x77,             // len 10, val 0x77
    0x45, 0x4f, 0x46,             // EOF
  ]);
  assert.throws(() => applyIpsBytes(src, oobRle), /hors limites/);

  // IPS normal record at offset 14, size 4 -> 18 > 16
  const oobNormal = new Uint8Array([
    0x50, 0x41, 0x54, 0x43, 0x48,
    0x00, 0x00, 0x0e,
    0x00, 0x04,
    1, 2, 3, 4,
    0x45, 0x4f, 0x46,
  ]);
  assert.throws(() => applyIpsBytes(src, oobNormal), /hors limites/);
});

test('Integrity P0: BLZ avoids OOM literalMap when untracked, rejects negative startOff, and BPS/bytes/ZIP enforce bounds & path safety', () => {
  const dec = new Uint8Array(0x4200);
  for (let i = 0; i < dec.length; i++) dec[i] = (i * 31) & 0xff;
  const comp = blzCompress(dec, 0x4000);
  const resUntracked = blzDecompress(comp);
  assert.equal(resUntracked.literalMap.size, 0);
  const resTracked = blzDecompress(comp, new Set([0x4010]));
  assert.ok(resTracked.literalMap.size <= 1);
  assert.throws(() => blzCompress(dec, -1), /hors limites/);

  // bytes negative start safety
  assert.equal(readAscii(new Uint8Array([65, 66]), -5, 2), '');
  assert.equal(readAsciiDiagnostic(new Uint8Array([65, 66]), -1, 2), '');

  // BPS size mismatch rejected
  assert.throws(() => encodeBpsPatch(new Uint8Array(16), new Uint8Array(32), []), /Taille BPS incompatible/);

  // ZIP path traversal rejected & 3DS bundle Central Directory + EOCD verified
  assert.throws(() => buildStoredZip([{ path: '../evil.txt', data: new Uint8Array([1]) }]), /non sûr/);
  assert.throws(() => buildStoredZip([{ path: 'a/../b.txt', data: new Uint8Array([1]) }]), /non sûr/);
  assert.throws(() => buildStoredZip([{ path: '', data: new Uint8Array([1]) }]), /non sûr/);

  const bundle = build3dsSdBundleZip('0004000000055d00', new Uint8Array([1, 2, 3]), 100, 'fr');
  assert.equal(bundle.filename, 'ShinyForge_3DS_0004000000055D00_1-100.zip');
  const zv = new DataView(bundle.zip.buffer, bundle.zip.byteOffset, bundle.zip.byteLength);
  // EOCD at end: 3 entries
  const eocdOff = bundle.zip.length - 22;
  assert.equal(zv.getUint32(eocdOff, true), 0x06054b50);
  assert.equal(zv.getUint16(eocdOff + 8, true), 3);
  const cdOff = zv.getUint32(eocdOff + 16, true);
  assert.equal(zv.getUint32(cdOff, true), 0x02014b50);

  // Filename sanitization
  assert.equal(sanitizeFilenamePart('../my seed?*/bad'), 'my_seed_bad');
});

test('Integrity P0: NitroFS iterative walkDir survives deep chains, parseNarc rejects corrupt FAT/headers, and overlays avoid aliasing', async () => {
  // Build a 3,000-level deep FNT directory chain (would risk stack issues recursively)
  const depth = 3000;
  const fnt = new Uint8Array(depth * 8 + depth * 6);
  const fv = new DataView(fnt.buffer);
  const subBase = depth * 8;
  for (let i = 0; i < depth; i++) {
    const subOff = subBase + i * 6;
    fv.setUint32(i * 8, subOff, true);
    fv.setUint16(i * 8 + 4, 0, true);
    fv.setUint16(i * 8 + 6, i === 0 ? depth : i - 1, true);
    if (i + 1 < depth) {
      fnt[subOff] = 0x81; // dir, nameLen=1
      fnt[subOff + 1] = 0x64; // 'd'
      fv.setUint16(subOff + 2, 0xf000 | (i + 1), true);
      fnt[subOff + 4] = 0;
    } else {
      fnt[subOff] = 0;
    }
  }
  const fat = new Uint8Array(8);
  const idx = parseNitroFsIndex(fnt, fat, 0x10000);
  assert.equal(idx.size, 0);

  // parseNarc rejects corrupt headerSize, btafSize, end < start, and OOB entry
  const goodNarc = buildMinimalNarc([new Uint8Array([1, 2, 3, 4])]);
  const badHdr = new Uint8Array(goodNarc);
  new DataView(badHdr.buffer).setUint16(0x0c, 8, true);
  assert.throws(() => parseNarc(badHdr), /headerSize/);

  const badRange = new Uint8Array(goodNarc);
  new DataView(badRange.buffer).setUint32(16 + 12, 10, true);
  new DataView(badRange.buffer).setUint32(16 + 16, 4, true);
  assert.throws(() => parseNarc(badRange), /corrompue/);

  const oobEntry = new Uint8Array(goodNarc);
  new DataView(oobEntry.buffer).setUint32(16 + 16, 0x9999, true);
  assert.throws(() => parseNarc(oobEntry), /hors limites/);

  // Uncompressed overlay returns non-aliased copy; corrupt compressedSize rejected
  const rawOv = new Uint8Array([10, 20, 30, 40]);
  const ovRes = await readOverlayDecompressed(
    {
      y9Index: 0, overlayId: 0, ramAddr: 0x02100000, ramSize: 4, bssSize: 0,
      fileId: 0, romOffset: 0, romEnd: 4, romSize: 4, compressed: false, compressedSize: 0, flags: 0,
    },
    async () => rawOv
  );
  ovRes.dec[0] = 99;
  assert.equal(ovRes.raw[0], 10);

  await assert.rejects(
    () =>
      readOverlayDecompressed(
        {
          y9Index: 0, overlayId: 1, ramAddr: 0x02100000, ramSize: 4, bssSize: 0,
          fileId: 0, romOffset: 0, romEnd: 4, romSize: 4, compressed: true, compressedSize: 99, flags: 0x01000063,
        },
        async () => rawOv
      ),
    /taille compressée Y9 incohérente/
  );
});

test('Integrity P0: NDS header/patcher, 3DS NCCH, and Switch NSO/LZ4/PCHTXT reject malformed bounds', async () => {
  // NDS header arm9Offset < 0x200 rejected
  const ndsHdr = new Uint8Array(0x200);
  const nv = new DataView(ndsHdr.buffer);
  nv.setUint32(0x20, 0x100, true);
  nv.setUint32(0x2c, 0x400, true);
  assert.throws(() => parseNdsHeader(ndsHdr, 0x10000), /offsets ARM9 incohérents/);

  // patchNdsArm9 rejects short headerBytes
  assert.throws(
    () => patchNdsArm9(new Uint8Array(0x40), new Uint8Array(0x100), { readyToPatch: false } as NdsAnalysis, 100),
    /En-tête NDS trop court/
  );

  // 3DS NCCH with zero exefsMediaOff rejected
  const ncsd = new Uint8Array(0x200);
  ncsd.set(new TextEncoder().encode('NCSD'), 0x100);
  new DataView(ncsd.buffer).setUint32(0x120, 1, true); // part0Off = 0x200
  const ncch = new Uint8Array(0x400);
  ncch.set(new TextEncoder().encode('NCCH'), 0x100);
  ncch[0x18f] = 0x04; // noCrypto
  // exefsMediaOff at 0x1a0 left as 0
  await assert.rejects(
    () =>
      parse3dsHeaderFromSlices(
        async (start, end) => (start === 0 ? ncsd.slice(0, end) : ncch.slice(0, end - start)),
        0x1000
      ),
    /offset ExeFS nul/
  );

  // Switch NSO0 textMemoryOffset !== 0 rejected, uncompressed .text non-aliased
  const nso = new Uint8Array(NSO_HEADER_SIZE + 16);
  nso.set(new TextEncoder().encode('NSO0'), 0);
  const sv = new DataView(nso.buffer);
  sv.setUint32(0x10, NSO_HEADER_SIZE, true);
  sv.setUint32(0x14, 0x1000, true); // invalid non-zero textMemoryOffset
  sv.setUint32(0x18, 16, true);
  sv.setUint32(0x60, 16, true);
  assert.throws(() => parseNsoHeader(nso), /textMemoryOffset/);

  sv.setUint32(0x14, 0, true);
  const parsedNso = parseNsoHeader(nso);
  const seg = extractNsoTextSegment(nso, parsedNso);
  seg[0] = 0xfe;
  assert.equal(nso[NSO_HEADER_SIZE], 0);

  // LZ4 rejects NaN / non-integer uncompressedSize
  assert.throws(() => lz4DecompressBlock(new Uint8Array(4), Number.NaN), /trop volumineux/);
  assert.throws(() => lz4DecompressBlock(new Uint8Array(4), 12.5), /trop volumineux/);

  // PCHTXT rejects offset < 0x100
  assert.throws(
    () =>
      encodePchtxtPatch('AABBCCDD', [{ offset: 0x40, label: 'bad', before: new Uint8Array(4), after: new Uint8Array(4) }], 100, 41),
    /Offset PCHTXT invalide/
  );
});

test('Randomizer P0: NDS trpoke respects trdata flags stride under NARC padding & SF4 round-trips banBrokenAbilities=false', async () => {
  // 2 trainers: t=0 dummy, t=1 with flags=0 (8B/mon), partyCount=2, padded to 20 bytes in NARC!
  const td0 = new Uint8Array(20);
  const td1 = new Uint8Array(20);
  td1[0] = 0; // flags=0 -> 8 bytes/mon
  td1[3] = 2; // 2 Pokémon
  const tp0 = new Uint8Array(8);
  const tp1 = new Uint8Array(20); // 16 bytes data + 4 bytes padding!
  const tp1v = new DataView(tp1.buffer);
  // Mon 0 at +0: lvl=10, species=25
  tp1v.setUint16(2, 10, true);
  tp1v.setUint16(4, 25, true);
  // Mon 1 at +8 (NOT +10!): lvl=20, species=150
  tp1v.setUint16(8 + 2, 20, true);
  tp1v.setUint16(8 + 4, 150, true);
  // Padding sentinel at +16..+19 must stay untouched
  tp1.set([0xde, 0xad, 0xbe, 0xef], 16);

  const trDataNarc = buildMinimalNarc([td0, td1]);
  const trPokeNarc = buildMinimalNarc([tp0, tp1]);
  const rom = new Uint8Array(0x4000);
  rom.set(trDataNarc, 0x1000);
  rom.set(trPokeNarc, 0x2000);

  const index: NdsRandomizerIndex = {
    paths: {
      gen: 4,
      encFormat: 'dppl',
      maxSpecies: 493,
      maxAbility: 123,
      ability1Off: 22,
      ability2Off: 23,
      personal: 'personal',
      evo: 'evo',
      encdata: 'encdata',
      trdata: 'trdata',
      trpoke: 'trpoke',
    },
    evo: null,
    personal: null,
    encdata: null,
    trdata: { path: 'trdata', fileId: 0, romOffset: 0x1000, romEnd: 0x1000 + trDataNarc.length, size: trDataNarc.length },
    trpoke: { path: 'trpoke', fileId: 1, romOffset: 0x2000, romEnd: 0x2000 + trPokeNarc.length, size: trPokeNarc.length },
  };

  const cfg: RandomizerConfig = {
    seed: 'STRIDE-TEST',
    ...RANDOMIZER_PRESETS.off,
    trainers: 'random',
    trainerLevelBoostPct: 50,
  };
  const res = await applyNdsRandomizerFromSlices(index, async (s, e) => rom.slice(s, e), cfg);
  assert.equal(res.summary.trainerMonsChanged, 2);
  // Full hunk.before preserved on NDS NARCs -> deterministic bit-exact rollback via revertPatchHunks!
  assert.equal(res.hunks[0].before.length, res.hunks[0].after.length);
  const patchedRom = new Uint8Array(rom);
  for (const h of res.hunks) patchedRom.set(h.after, h.offset);
  assert.deepEqual(revertPatchHunks(patchedRom, res.hunks), rom);
  const patchedNarc = parseNarc(res.hunks[0].after);
  const outTp1 = patchedNarc.bytes.subarray(patchedNarc.entries[1].offset, patchedNarc.entries[1].offset + 20);
  const ov = new DataView(outTp1.buffer, outTp1.byteOffset, outTp1.byteLength);
  assert.equal(ov.getUint16(2, true), 15);      // mon 0 lvl 10 * 1.5
  assert.equal(ov.getUint16(8 + 2, true), 30);  // mon 1 lvl 20 * 1.5 at exact +8!
  assert.deepEqual(Array.from(outTp1.subarray(16, 20)), [0xde, 0xad, 0xbe, 0xef]);

  // SF4 Settings String round-trips banBrokenAbilities: false & clamps boost
  const customCfg: RandomizerConfig = {
    seed: 'DUO-99',
    ...RANDOMIZER_PRESETS.off,
    randomizeAbilities: true,
    banBrokenAbilities: false,
    trainerLevelBoostPct: 99,
  };
  const code = encodeSettingsString(100, customCfg);
  const decoded = decodeSettingsString(code);
  assert.equal(decoded.config.banBrokenAbilities, false);
  assert.equal(decoded.config.randomizeAbilities, true);
  assert.equal(decoded.config.trainerLevelBoostPct, 50);

  // SeededRng.nextInt rejects invalid bounds
  const rng = new SeededRng('BOUNDS');
  assert.equal(rng.nextInt(1), 0);
  assert.throws(() => rng.nextInt(0), /invalide/);
  assert.throws(() => rng.nextInt(Number.NaN), /invalide/);
  assert.throws(() => rng.nextInt(1.5), /invalide/);
});

test('Fuzzing P1: 200 seeded malformed inputs across NitroFS, Y9 overlays, 3DS code, Switch NSO body, and GB/GBA randomizers never crash unhandled', () => {
  const rng = new SeededRng('FUZZ-ROUND-2');
  for (let i = 0; i < 40; i++) {
    const len = 32 + rng.nextInt(512);
    const buf = new Uint8Array(len);
    for (let k = 0; k < len; k++) buf[k] = rng.nextU32() & 0xff;

    // 1. NitroFS FNT/FAT
    const fnt = buf.subarray(0, Math.floor(len / 2));
    const fat = buf.subarray(Math.floor(len / 2));
    parseNitroFsIndex(fnt, fat, 0x100000);

    // 2. Y9 Overlays
    parseNdsOverlayTable(fnt, fat, 0x100000);

    // 3. 3DS code.bin body
    const ctrInfo: CtrContainerInfo = {
      sourceKind: 'code.bin', titleId: null, productCode: null, gameName: null, gen: null,
      encrypted: false, codeCompressed: false, codeOffsetInFile: 0, codeSizeInFile: buf.length, fileSize: buf.length,
    };
    const ctrRes = analyze3dsCode(ctrInfo, buf);
    assert.equal(typeof ctrRes.readyToPatch, 'boolean');

    // 4. Switch NSO0 valid header + random .text body
    const nso = new Uint8Array(NSO_HEADER_SIZE + buf.length);
    nso.set(new TextEncoder().encode('NSO0'), 0);
    const sv = new DataView(nso.buffer);
    sv.setUint32(0x10, NSO_HEADER_SIZE, true);
    sv.setUint32(0x14, 0, true);
    sv.setUint32(0x18, buf.length, true);
    sv.setUint32(0x60, buf.length, true);
    nso.set(buf, NSO_HEADER_SIZE);
    const nxRes = analyzeSwitchNso(nso);
    assert.equal(typeof nxRes.readyToPatch, 'boolean');

    // 5. GB, GBC & GBA randomizer scanners
    const gb1Res = scanGbGen1Tables(buf);
    assert.equal(gb1Res.gen, 1);
    const gb2Res = scanGbcGen2Tables(buf);
    assert.equal(gb2Res.gen, 2);
    const gbaRes = scanGbaRandomizerTables(buf, 'BPEF');
    assert.equal(typeof gbaRes.trainerCount, 'number');
  }
});

test('v5.2 Crypto Integrity (BL-07): verifies internal SHA-256 for 3DS ExeFS .code (reverse slot) and Switch NSO0 .text', async () => {
  const enc = new TextEncoder();

  // 1. 3DS ExeFS fixture with `.code` in entry slot #1 (hash stored at 0x1E0 - 1*0x20 = 0x1C0)
  const codeRaw = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0xaa, 0xbb, 0xcc, 0xdd]);
  const codeDigest = new Uint8Array(createHash('sha256').update(codeRaw).digest());
  const rom3ds = new Uint8Array(0x1000);
  rom3ds.set(enc.encode('NCSD'), 0x100);
  new DataView(rom3ds.buffer).setUint32(0x120, 1, true); // part0Off = 0x200
  rom3ds.set(enc.encode('NCCH'), 0x300);
  rom3ds[0x38f] = 0x04; // noCrypto
  new DataView(rom3ds.buffer).setUint32(0x3a0, 2, true); // exefsAbsOff = 0x200 + 2*0x200 = 0x600
  // ExeFS header at 0x600: slot 0 = "banner", slot 1 = ".code"
  rom3ds.set(enc.encode('banner'), 0x600);
  rom3ds.set(enc.encode('.code'), 0x610);
  new DataView(rom3ds.buffer).setUint32(0x618, 0, true);
  new DataView(rom3ds.buffer).setUint32(0x61c, codeRaw.length, true);
  rom3ds.set(codeDigest, 0x600 + 0x1c0); // reverse hash slot for entry #1
  rom3ds.set(codeRaw, 0x800);

  const info3ds = parse3dsHeader(rom3ds, rom3ds.length);
  assert.equal(info3ds.codeSha256?.length, 64);
  const ok3ds = await verify3dsExefsCodeHash(info3ds, codeRaw);
  assert.equal(ok3ds.status, 'verified');

  const tampered3ds = new Uint8Array(codeRaw);
  tampered3ds[0] ^= 0xff;
  const bad3ds = await verify3dsExefsCodeHash(info3ds, tampered3ds);
  assert.equal(bad3ds.status, 'mismatch');

  rom3ds.fill(0, 0x600 + 0x1c0, 0x600 + 0x1e0);
  const absent3ds = await verify3dsExefsCodeHash(parse3dsHeader(rom3ds, rom3ds.length), codeRaw);
  assert.equal(absent3ds.status, 'absent');

  // 2. Switch NSO0 fixture with `.text` SHA-256 at 0xA0..0xBF
  const textRaw = new Uint8Array(64);
  for (let i = 0; i < textRaw.length; i++) textRaw[i] = (i * 13) & 0xff;
  const textDigest = new Uint8Array(createHash('sha256').update(textRaw).digest());
  const nso = new Uint8Array(NSO_HEADER_SIZE + textRaw.length);
  nso.set(enc.encode('NSO0'), 0);
  const nv = new DataView(nso.buffer);
  nv.setUint32(0x0c, 0x08, true); // textHashCheck flag, uncompressed
  nv.setUint32(0x10, NSO_HEADER_SIZE, true);
  nv.setUint32(0x14, 0, true);
  nv.setUint32(0x18, textRaw.length, true);
  nv.setUint32(0x60, textRaw.length, true);
  nso.set(textDigest, 0xa0);
  nso.set(textRaw, NSO_HEADER_SIZE);

  const parsedNso = parseNsoHeader(nso);
  assert.equal(parsedNso.textHashCheck, true);
  assert.equal(parsedNso.textSha256?.length, 64);
  const okNso = await verifyNsoBufferTextHash(nso);
  assert.equal(okNso.status, 'verified');

  const badNso = new Uint8Array(nso);
  badNso[NSO_HEADER_SIZE + 5] ^= 0x01;
  const mismatchNso = await verifyNsoBufferTextHash(badNso);
  assert.equal(mismatchNso.status, 'mismatch');

  const noHashNso = new Uint8Array(nso);
  noHashNso.fill(0, 0xa0, 0xc0);
  const absentNso = await verifyNsoBufferTextHash(noHashNso);
  assert.equal(absentNso.status, 'absent');
});

test('v5.2 UI Inspector (BL-09): renderHexDiff renders optional collapsible <details> SHA-256 block safely without innerHTML', () => {
  interface MockNode {
    tag: string;
    className: string;
    textContent: string;
    children: MockNode[];
    appendChild(n: MockNode): MockNode;
    append(...ns: MockNode[]): void;
    replaceChildren(...ns: MockNode[]): void;
  }
  const makeNode = (tag: string): MockNode => {
    const node: MockNode = {
      tag,
      className: '',
      textContent: '',
      children: [],
      appendChild(n) {
        this.children.push(n);
        return n;
      },
      append(...ns) {
        this.children.push(...ns);
      },
      replaceChildren(...ns) {
        this.children = [];
        for (const n of ns) {
          if (n.tag === '#fragment') this.children.push(...n.children);
          else this.children.push(n);
        }
      },
    };
    return node;
  };

  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: unknown }).document = {
    createElement: (tag: string) => makeNode(tag),
    createDocumentFragment: () => makeNode('#fragment'),
  };
  try {
    const container = makeNode('div');
    const hunks = [{ offset: 0x100, label: 'Hook', before: new Uint8Array([1, 2]), after: new Uint8Array([3, 4]) }];

    // Without integrity -> no <details>
    renderHexDiff(container as unknown as HTMLElement, hunks, 30, 'fr');
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].tag, 'div');

    // With integrity -> collapsible <details> with summary, internalCheck, source & target SHA-256
    renderHexDiff(container as unknown as HTMLElement, hunks, 30, 'en', {
      sourceLabel: 'SHA-256 source (ROM)',
      sourceSha256: 'aaaa',
      targetLabel: 'SHA-256 target (patched ROM)',
      targetSha256: 'bbbb',
      internalCheck: 'ExeFS .code SHA-256 ✓',
    });
    assert.equal(container.children.length, 2);
    const details = container.children[0];
    assert.equal(details.tag, 'details');
    assert.equal(details.children[0].tag, 'summary');
    assert.match(details.children[0].textContent, /Independent integrity verification/);
    assert.equal(details.children[1].textContent, 'ExeFS .code SHA-256 ✓');
    assert.equal(details.children[2].textContent, 'SHA-256 source (ROM) : aaaa');
    assert.equal(details.children[3].textContent, 'SHA-256 target (patched ROM) : bbbb');
  } finally {
    (globalThis as unknown as { document: unknown }).document = prevDoc;
  }
});

test('v5.3 Architecture & Compat UI (BL-08): compat-db builds bilingual validation rows & config-panel round-trips presets and #cfg=', () => {
  const bpefFr = buildCompatMetaRow('BPEF', 'experimental', 'fr');
  assert.match(bpefFr.value, /Validé émulateur ✓/);
  const bpefEn = buildCompatMetaRow('BPEF', 'experimental', 'en');
  assert.match(bpefEn.value, /Emulator validated ✓/);
  const crystal = buildCompatMetaRow('PM_CRYSTAL', 'tested-vm', 'fr');
  assert.match(crystal.value, /Validé émulateur ✓/);
  const unknownNx = buildCompatMetaRow('DEADBEEF', 'experimental', 'en');
  assert.equal(unknownNx.value, formatCompatTier('experimental', 'en'));

  const els: ConfigPanelElements = {
    denomInput: { value: '100' },
    randoSeedInput: { value: 'SEED-1' },
    chkRandoTradeEvo: { checked: false },
    numRandoCatch: { value: '0' },
    selRandoStarters: { value: 'off' },
    selRandoWilds: { value: 'off' },
    chkRandoNoLeg: { checked: false },
    selRandoTrainers: { value: 'off' },
    numRandoBoost: { value: '0' },
    chkRandoAbilities: { checked: false },
    chkRandoStats: { checked: false },
    chkRandoTypes: { checked: false },
    chkRandoEvos: { checked: false },
  };
  applyRandomizerPresetToUi(els, 'nuzlocke');
  const cfg = readRandomizerConfigFromUi(els);
  assert.equal(cfg.removeTradeEvos, true);
  assert.equal(cfg.starters, 'three-stage');
  assert.equal(resolveActiveQuickProfile(100, 8192, cfg), 'nuzlocke');

  const imported = applyImportedSettingsToUi(els, '#cfg=SF4%3Av1%3A512%3Aironmon%3ADUO-77');
  assert.equal(imported.denom, 512);
  assert.equal(imported.seed, 'DUO-77');
  assert.equal(els.denomInput.value, '512');
  assert.equal(els.chkRandoStats.checked, true);

  // BL-12: ConfigHistory Undo/Redo/Reset invariants
  const hist = new ConfigHistory(3);
  assert.equal(hist.canUndo(), false);
  assert.equal(hist.canRedo(), false);
  hist.record('SF4:v1:100:off:A');
  hist.record('SF4:v1:100:off:A'); // deduplicated
  assert.equal(hist.canUndo(), false);
  hist.record('SF4:v1:512:qol:A');
  hist.record('SF4:v1:50:nuzlocke:A');
  assert.equal(hist.canUndo(), true);
  assert.equal(hist.undo(), 'SF4:v1:512:qol:A');
  assert.equal(hist.canRedo(), true);
  assert.equal(hist.redo(), 'SF4:v1:50:nuzlocke:A');
  assert.equal(hist.undo(), 'SF4:v1:512:qol:A');
  hist.record('SF4:v1:1:chaos:A'); // new branch clears redo stack
  assert.equal(hist.canRedo(), false);
  hist.record('SF4:v1:256:off:A'); // maxEntries=3 evicts oldest
  assert.equal(hist.undo(), 'SF4:v1:1:chaos:A');
  assert.equal(hist.undo(), 'SF4:v1:512:qol:A');
  assert.equal(hist.undo(), null);

  resetConfigPanelToDefaults(els, 100);
  assert.equal(els.denomInput.value, '100');
  assert.equal(els.randoSeedInput.value, 'SHINY-2026');
  assert.equal(els.chkRandoStats.checked, false);
});

test('v5.3 Rom Loader (BL-08): detectRomFileBucket & loaders return typed Result<T, AppError> for valid/rejected inputs', async () => {
  const nsp = detectRomFileBucket('game.nsp', new Uint8Array(4));
  assert.equal(nsp.ok, false);
  if (!nsp.ok) assert.equal(nsp.error.kind, 'encrypted-rom');

  const npdm = detectRomFileBucket('main.npdm', new Uint8Array(4));
  assert.equal(npdm.ok, false);
  if (!npdm.ok) assert.equal(npdm.error.kind, 'unsupported-format');

  const nso = detectRomFileBucket('custom', new Uint8Array([0x4e, 0x53, 0x4f, 0x30]));
  assert.equal(nso.ok, true);
  if (nso.ok) assert.equal(nso.value, 'nx');

  const badGba = analyzeGbOrGbaBuffer('bad.gba', new Uint8Array(16));
  assert.equal(badGba.ok, false);

  const hugeCtr = await loadAndAnalyzeCtrFile(
    'code.bin',
    40 * 1024 * 1024,
    async () => new Uint8Array(0),
    async () => new Uint8Array(0)
  );
  assert.equal(hugeCtr.ok, false);
  if (!hugeCtr.ok) assert.equal(hugeCtr.error.kind, 'oom');
});

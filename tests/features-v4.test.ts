// Phase 7 feature unit tests: Hunt Stats (p50/p90), zero-dep ZIP builder, Patch Validator, and Compatibility Lab.

import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCrc32 } from '../src/core/bps.ts';
import { formatCompatTier, lookupCompatEntry } from '../src/core/compat-db.ts';
import { encodeIpsPatch } from '../src/core/ips.ts';
import { computeHuntStats } from '../src/core/math.ts';
import { verifyIpsRoundTrip } from '../src/core/patch-validator.ts';
import { buildStoredZip } from '../src/core/zip.ts';

test('Phase 7 Hunt Stats: exact geometric mean, median (p50) and 90th percentile (p90)', () => {
  const s100 = computeHuntStats(1 / 100);
  assert.equal(s100.mean, 100);
  assert.equal(s100.p50, 69);  // ceil(ln(0.5)/ln(0.99)) = 69
  assert.equal(s100.p90, 230); // ceil(ln(0.1)/ln(0.99)) = 230

  const s1 = computeHuntStats(1);
  assert.deepEqual(s1, { mean: 1, p50: 1, p90: 1 });

  assert.throws(() => computeHuntStats(0), /invalide/);
  assert.throws(() => computeHuntStats(1.5), /invalide/);
});

test('Phase 7 ZIP Builder: emits valid stored PKZIP archive with exact CRC-32 and EOCD', () => {
  const payloadA = new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48, 0x45, 0x4f, 0x46]);
  const payloadB = new TextEncoder().encode('ShinyForge SD Ready');
  const zip = buildStoredZip([
    { path: 'luma/titles/0004000000055D00/code.ips', data: payloadA },
    { path: 'README_SHINYFORGE.txt', data: payloadB },
  ]);

  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header #1
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint16(8, true), 0); // stored
  assert.equal(dv.getUint32(14, true), computeCrc32(payloadA));
  assert.equal(dv.getUint32(18, true), payloadA.length);
  // EOCD at end of archive (22 bytes)
  const eocdOff = zip.length - 22;
  assert.equal(dv.getUint32(eocdOff, true), 0x06054b50);
  assert.equal(dv.getUint16(eocdOff + 8, true), 2);  // 2 entries
  assert.equal(dv.getUint16(eocdOff + 10, true), 2);
});

test('Phase 7 Patch Validator & Compat DB: verifies IPS round-trip and resolves compatibility tiers', () => {
  const src = new Uint8Array(256).fill(0x10);
  const dst = new Uint8Array(src);
  dst.set([0xaa, 0xbb, 0xcc], 40);
  const patch = encodeIpsPatch(
    [{ offset: 40, label: 'test', before: src.slice(40, 43), after: dst.slice(40, 43) }],
    src
  );
  assert.equal(verifyIpsRoundTrip(src, dst, patch), true);

  const wrongDst = new Uint8Array(dst);
  wrongDst[40] = 0x00;
  assert.equal(verifyIpsRoundTrip(src, wrongDst, patch), false);

  const em = lookupCompatEntry('bpef');
  assert.ok(em);
  assert.equal(em.tier, 'validated-emulator');
  assert.match(formatCompatTier(em.tier), /Validé émulateur/);
  assert.equal(lookupCompatEntry('XXXX'), null);
});

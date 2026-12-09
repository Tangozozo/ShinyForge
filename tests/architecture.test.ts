// Phase 4 architecture unit tests: streaming NDS assembly, Result<T, AppError>, and PlatformCatalog.

import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeHunks } from '../src/core/hunks.ts';
import { buildStreamingNdsBlob, planStreamingSlices } from '../src/core/nds/streaming.ts';
import { appError, err, isInfraError, ok } from '../src/core/result.ts';
import { PLATFORM_CATALOG, type PlatformKind } from '../src/platforms/types.ts';

test('Phase 4 Streaming NDS: planStreamingSlices & buildStreamingNdsBlob merge contiguous hunks and reject overlaps', async () => {
  const src = new Uint8Array(64);
  for (let i = 0; i < src.length; i++) src[i] = i;

  // Unsorted + contiguous hunks at 10..12 and 12..15, plus another at 40..42
  const hunks = [
    { offset: 40, label: 'tail', before: src.slice(40, 42), after: new Uint8Array([0xee, 0xff]) },
    { offset: 12, label: 'b', before: src.slice(12, 15), after: new Uint8Array([0xbb, 0xcc, 0xdd]) },
    { offset: 10, label: 'a', before: src.slice(10, 12), after: new Uint8Array([0x99, 0xaa]) },
  ];

  const slices = planStreamingSlices(src.length, hunks);
  // Expect: file[0..10], patch(5 bytes merged), file[15..40], patch(2 bytes), file[42..64]
  assert.equal(slices.length, 5);
  assert.deepEqual(slices[0], { kind: 'file', start: 0, end: 10 });
  assert.equal(slices[1].kind, 'patch');
  assert.deepEqual(slices[1].bytes, new Uint8Array([0x99, 0xaa, 0xbb, 0xcc, 0xdd]));

  // Verify full Blob reconstruction via File
  const fakeFile = new File([src], 'test.nds');
  const blob = buildStreamingNdsBlob(fakeFile, hunks);
  const out = new Uint8Array(await blob.arrayBuffer());
  const expected = new Uint8Array(src);
  expected.set([0x99, 0xaa, 0xbb, 0xcc, 0xdd], 10);
  expected.set([0xee, 0xff], 40);
  assert.deepEqual(out, expected);

  // Overlapping hunks must throw
  assert.throws(
    () =>
      planStreamingSlices(64, [
        { offset: 10, label: 'x', before: new Uint8Array([0, 0]), after: new Uint8Array([1, 2]) },
        { offset: 11, label: 'y', before: new Uint8Array([0]), after: new Uint8Array([3]) },
      ]),
    /Chevauchement/
  );
});

test('Phase 4 Result & PlatformCatalog: separates domain vs infra errors and covers all 6 platforms', () => {
  const good = ok(42);
  assert.equal(good.ok, true);
  assert.equal(good.value, 42);

  const domainErr = err(appError('encrypted-rom', 'ROM 3DS chiffrée', 'Extraire code.bin'));
  assert.equal(domainErr.ok, false);
  assert.equal(isInfraError(domainErr.error), false);

  const timeoutErr = appError('worker-timeout', 'Timeout worker');
  assert.equal(isInfraError(timeoutErr), true);
  assert.equal(isInfraError(appError('worker-crash', 'Crash')), true);
  assert.equal(isInfraError(appError('oom', 'Out of memory')), true);

  const kinds: PlatformKind[] = ['gb1', 'gbc', 'gba', 'nds', 'ctr', 'nx'];
  for (const k of kinds) {
    const meta = PLATFORM_CATALOG[k];
    assert.equal(meta.kind, k);
    assert.ok(meta.thresholdHint.length > 0);
    assert.ok(meta.asmTabLabel.length > 0);
  }
  assert.equal(PLATFORM_CATALOG.nx.supportTier, 'experimental');
  assert.equal(PLATFORM_CATALOG.ctr.baseDenominator, 4096);
  assert.equal(PLATFORM_CATALOG.gba.baseDenominator, 8192);
});

test('v5.0.1 normalizeHunks invariants: rejects non-integer/NaN/negative offsets and before > after', () => {
  for (const badOffset of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, -1]) {
    assert.throws(
      () => normalizeHunks([{ offset: badOffset, label: 'bad', before: new Uint8Array([0]), after: new Uint8Array([1]) }]),
      /Offset de hunk invalide/
    );
  }
  assert.throws(
    () => normalizeHunks([{ offset: 0x10, label: 'len', before: new Uint8Array([0, 0, 0]), after: new Uint8Array([1]) }]),
    /Longueur before/
  );
});

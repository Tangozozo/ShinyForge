// Phase 5 Worker resilience unit tests: adaptive timeout, domain vs infra error separation,
// progress watchdog refresh, and per-request AbortSignal cancellation without killing siblings.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAdaptiveTimeoutMs,
  createWorkerClient,
  shouldFallbackToMainThread,
  WorkerTaskError,
  type WorkerLike,
} from '../src/workers/client.ts';
import type { WorkerRequest, WorkerResponse } from '../src/workers/patch.worker.ts';

class MockWorker implements WorkerLike {
  terminated = false;
  readonly posted: WorkerRequest[] = [];
  private msgListeners = new Set<(e: { data: WorkerResponse }) => void>();
  private errListeners = new Set<(e: { message?: string }) => void>();

  postMessage(message: unknown) {
    this.posted.push(message as WorkerRequest);
  }
  addEventListener(type: 'message' | 'error', listener: (e: never) => void) {
    if (type === 'message') this.msgListeners.add(listener as (e: { data: WorkerResponse }) => void);
    else this.errListeners.add(listener as (e: { message?: string }) => void);
  }
  removeEventListener(type: 'message' | 'error', listener: (e: never) => void) {
    if (type === 'message') this.msgListeners.delete(listener as (e: { data: WorkerResponse }) => void);
    else this.errListeners.delete(listener as (e: { message?: string }) => void);
  }
  terminate() {
    this.terminated = true;
  }
  emitMessage(data: WorkerResponse) {
    for (const fn of [...this.msgListeners]) fn({ data });
  }
  emitError(message: string) {
    for (const fn of [...this.errListeners]) fn({ message });
  }
}

test('Phase 5 Worker: adaptive timeout scales with size and fallback triggers ONLY on unavailable worker', () => {
  assert.equal(computeAdaptiveTimeoutMs(0), 20_000);
  assert.equal(computeAdaptiveTimeoutMs(10 * 1024 * 1024), 60_000);
  assert.equal(computeAdaptiveTimeoutMs(100 * 1024 * 1024), 90_000);

  assert.equal(shouldFallbackToMainThread(new WorkerTaskError('unavailable', 'no Worker')), true);
  assert.equal(shouldFallbackToMainThread(new WorkerTaskError('domain', 'ROM invalide')), false);
  assert.equal(shouldFallbackToMainThread(new WorkerTaskError('timeout', 'timeout')), false);
  assert.equal(shouldFallbackToMainThread(new WorkerTaskError('aborted', 'cancelled')), false);
  assert.equal(shouldFallbackToMainThread(new WorkerTaskError('crash', 'boom')), false);
});

test('Phase 5 Worker: progress events refresh watchdog, AbortSignal cancels without killing sibling, domain errors do not fallback', async () => {
  const mock = new MockWorker();
  const client = createWorkerClient(() => mock);
  const progressLog: [number, string][] = [];

  // 1. Progress refreshes a short 60ms watchdog so a 90ms job succeeds
  const p1 = client.run(
    { op: 'analyze-nx', nsoBytes: new Uint8Array(4) },
    { timeoutMs: 60, onProgress: (pct, stage) => progressLog.push([pct, stage]) }
  );
  const id1 = mock.posted[0].id;
  await new Promise((r) => setTimeout(r, 35));
  mock.emitMessage({ id: id1, type: 'progress', percent: 50, stage: 'LZ4' });
  await new Promise((r) => setTimeout(r, 35));
  mock.emitMessage({ id: id1, type: 'result', ok: true, result: { readyToPatch: true } as never });
  const r1 = await p1;
  assert.equal((r1 as { readyToPatch: boolean }).readyToPatch, true);
  assert.deepEqual(progressLog, [[50, 'LZ4']]);
  assert.equal(mock.terminated, false);

  // 2. AbortSignal cancels req A without terminating worker or affecting sibling req B
  const ac = new AbortController();
  const pA = client.run({ op: 'analyze-nx', nsoBytes: new Uint8Array(4) }, { signal: ac.signal });
  const pB = client.run({ op: 'analyze-nx', nsoBytes: new Uint8Array(4) });
  const idB = mock.posted[2].id;
  ac.abort();
  await assert.rejects(pA, (e: unknown) => e instanceof WorkerTaskError && e.kind === 'aborted');
  assert.equal(mock.terminated, false);
  mock.emitMessage({ id: idB, type: 'result', ok: true, result: { readyToPatch: false } as never });
  assert.equal(((await pB) as { readyToPatch: boolean }).readyToPatch, false);

  // 3. Domain error rejects with kind === 'domain' (never falls back to main thread)
  const pErr = client.run({ op: 'analyze-nx', nsoBytes: new Uint8Array(4) });
  const idErr = mock.posted[3].id;
  mock.emitMessage({ id: idErr, type: 'result', ok: false, error: 'NSO invalide', errorKind: 'domain' });
  await assert.rejects(pErr, (e: unknown) => {
    assert.ok(e instanceof WorkerTaskError);
    assert.equal(e.kind, 'domain');
    assert.equal(shouldFallbackToMainThread(e), false);
    return true;
  });

  // 4. Unavailable Worker API rejects with kind === 'unavailable' (triggers safe fallback)
  const badClient = createWorkerClient(() => {
    throw new Error('Workers disabled');
  });
  await assert.rejects(
    badClient.run({ op: 'analyze-nx', nsoBytes: new Uint8Array(4) }),
    (e: unknown) => e instanceof WorkerTaskError && shouldFallbackToMainThread(e)
  );
});

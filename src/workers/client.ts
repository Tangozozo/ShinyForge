// Resilient Web Worker client: adaptive size-based timeout, watchdog reset on progress,
// per-request AbortSignal cancellation, and strict separation of domain vs infrastructure errors.

import type { WorkerOp, WorkerPayload, WorkerResponse, WorkerResultMap } from './patch.worker.ts';

export type WorkerErrorKind = 'domain' | 'timeout' | 'crash' | 'aborted' | 'unavailable';

export class WorkerTaskError extends Error {
  readonly kind: WorkerErrorKind;
  constructor(kind: WorkerErrorKind, message: string) {
    super(message);
    this.name = 'WorkerTaskError';
    this.kind = kind;
  }
}

// Fallback to main thread ONLY when Web Workers cannot be instantiated (never on domain/validation errors)
export function shouldFallbackToMainThread(err: unknown): boolean {
  return err instanceof WorkerTaskError && err.kind === 'unavailable';
}

// Adaptive timeout: 20 s base + 4 s per MiB, clamped to [20 s, 90 s] for constrained mobile CPUs
export function computeAdaptiveTimeoutMs(byteSize: number): number {
  const mib = Math.max(0, byteSize) / (1024 * 1024);
  return Math.min(90_000, Math.max(20_000, Math.round(20_000 + mib * 4_000)));
}

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (e: { data: WorkerResponse }) => void): void;
  addEventListener(type: 'error', listener: (e: { message?: string }) => void): void;
  removeEventListener(type: 'message', listener: (e: { data: WorkerResponse }) => void): void;
  removeEventListener(type: 'error', listener: (e: { message?: string }) => void): void;
  terminate(): void;
}

export interface RunWorkerOptions {
  transfer?: Transferable[];
  byteSize?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string) => void;
}

export function createWorkerClient(factory: () => WorkerLike) {
  let worker: WorkerLike | null = null;
  let seq = 0;
  let activeCount = 0;

  const reset = () => {
    worker?.terminate();
    worker = null;
    activeCount = 0;
  };

  function run<K extends WorkerOp>(
    req: Extract<WorkerPayload, { op: K }>,
    opts: RunWorkerOptions = {}
  ): Promise<WorkerResultMap[K]> {
    if (opts.signal?.aborted) {
      return Promise.reject(new WorkerTaskError('aborted', 'Opération annulée.'));
    }

    let w: WorkerLike;
    try {
      if (!worker) worker = factory();
      w = worker;
    } catch (err) {
      reset();
      return Promise.reject(
        new WorkerTaskError('unavailable', err instanceof Error ? err.message : 'Web Worker indisponible.')
      );
    }

    const id = ++seq;
    const timeoutMs = opts.timeoutMs ?? computeAdaptiveTimeoutMs(opts.byteSize ?? 0);
    activeCount++;

    return new Promise<WorkerResultMap[K]>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const armWatchdog = () => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          finish();
          // Only terminate the worker if no other sibling request is in flight
          if (activeCount <= 0) reset();
          reject(
            new WorkerTaskError(
              'timeout',
              `Délai dépassé dans le Web Worker (${Math.round(timeoutMs / 1000)} s).`
            )
          );
        }, timeoutMs);
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        activeCount = Math.max(0, activeCount - 1);
        if (timer !== null) clearTimeout(timer);
        w.removeEventListener('message', onMessage);
        w.removeEventListener('error', onError);
        opts.signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        finish();
        reject(new WorkerTaskError('aborted', 'Opération annulée.'));
      };

      const onMessage = (e: { data: WorkerResponse }) => {
        const msg = e.data;
        if (msg.id !== id) return;
        if (msg.type === 'progress') {
          armWatchdog();
          opts.onProgress?.(msg.percent, msg.stage);
          return;
        }
        finish();
        if (msg.ok) {
          resolve(msg.result as WorkerResultMap[K]);
        } else {
          reject(new WorkerTaskError(msg.errorKind === 'infra' ? 'crash' : 'domain', msg.error));
        }
      };

      const onError = (e: { message?: string }) => {
        finish();
        reset();
        reject(new WorkerTaskError('crash', e.message || 'Erreur Web Worker'));
      };

      w.addEventListener('message', onMessage);
      w.addEventListener('error', onError);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      armWatchdog();

      try {
        w.postMessage({ ...req, id }, opts.transfer ?? []);
      } catch (err) {
        finish();
        reset();
        reject(
          new WorkerTaskError('unavailable', err instanceof Error ? err.message : 'Envoi Worker impossible.')
        );
      }
    });
  }

  return { run, reset };
}

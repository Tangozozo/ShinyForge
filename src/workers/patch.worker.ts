// Web Worker offloading heavy binary tasks (NDS BLZ analysis/recompression & Switch NSO0 LZ4/ARM64)
// off the main UI thread with end-to-end compile-time typing.

import {
  analyzeNdsArm9,
  patchNdsArm9,
  type NdsAnalysis,
  type NdsHeader,
  type NdsPatchOptions,
  type NdsPatchResult,
} from '../core/nds/patcher.ts';
import { analyzeSwitchNso, type NxAnalysis } from '../core/nx/patcher.ts';

export interface WorkerResultMap {
  'analyze-nds': NdsAnalysis;
  'patch-nds': NdsPatchResult;
  'analyze-nx': NxAnalysis;
}

export type WorkerOp = keyof WorkerResultMap;

export type WorkerPayload =
  | { op: 'analyze-nds'; header: NdsHeader; arm9Raw: Uint8Array }
  | {
      op: 'patch-nds';
      headerBytes: Uint8Array;
      arm9Raw: Uint8Array;
      analysis: NdsAnalysis;
      denom: number;
      options: NdsPatchOptions;
    }
  | { op: 'analyze-nx'; nsoBytes: Uint8Array };

export type WorkerRequest = WorkerPayload & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; result: WorkerResultMap[WorkerOp] }
  | { id: number; ok: false; error: string };

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let result: WorkerResultMap[WorkerOp];
    if (req.op === 'analyze-nds') {
      result = analyzeNdsArm9(req.header, req.arm9Raw);
    } else if (req.op === 'patch-nds') {
      result = patchNdsArm9(req.headerBytes, req.arm9Raw, req.analysis, req.denom, req.options);
    } else {
      result = analyzeSwitchNso(req.nsoBytes);
    }
    const msg: WorkerResponse = { id: req.id, ok: true, result };
    self.postMessage(msg);
  } catch (err) {
    const msg: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
});

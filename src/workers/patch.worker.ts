// Web Worker offloading heavy binary tasks (NDS BLZ analysis/recompression & Switch NSO0 LZ4/ARM64)
// off the main UI thread with end-to-end compile-time typing, progress events, and error classification.

import {
  analyzeNdsArm9,
  patchNdsArm9,
  type NdsAnalysis,
  type NdsHeader,
  type NdsPatchOptions,
  type NdsPatchResult,
} from '../core/nds/patcher.ts';
import { verifyNsoBufferTextHash } from '../core/nx/nso.ts';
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
  | { id: number; type: 'progress'; percent: number; stage: string }
  | { id: number; type: 'result'; ok: true; result: WorkerResultMap[WorkerOp] }
  | { id: number; type: 'result'; ok: false; error: string; errorKind: 'domain' | 'infra' };

function postProgress(id: number, percent: number, stage: string) {
  const msg: WorkerResponse = { id, type: 'progress', percent, stage };
  self.postMessage(msg);
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let result: WorkerResultMap[WorkerOp];
    if (req.op === 'analyze-nds') {
      postProgress(req.id, 20, 'Analyse ARM9 & décompression BLZ…');
      result = analyzeNdsArm9(req.header, req.arm9Raw);
      postProgress(req.id, 100, 'Analyse NDS terminée');
    } else if (req.op === 'patch-nds') {
      postProgress(req.id, 20, 'Injection du hook & recompression BLZ en place…');
      result = patchNdsArm9(req.headerBytes, req.arm9Raw, req.analysis, req.denom, req.options);
      postProgress(req.id, 100, 'Recompression BLZ vérifiée');
    } else {
      postProgress(req.id, 20, 'Décompression LZ4 & scan AArch64…');
      const nx = analyzeSwitchNso(req.nsoBytes);
      if (nx.header.textSha256) {
        postProgress(req.id, 85, 'Vérification SHA-256 interne NSO0 .text…');
        nx.textHashCheck = await verifyNsoBufferTextHash(req.nsoBytes);
        if (nx.textHashCheck.status === 'mismatch') {
          nx.warnings.push(
            `Alerte intégrité NSO0 : SHA-256 .text divergent (attendu ${nx.textHashCheck.expected?.slice(0, 12)}…, calculé ${nx.textHashCheck.actual?.slice(0, 12)}…). Dump potentiellement corrompu.`
          );
        }
      }
      result = nx;
      postProgress(req.id, 100, 'Analyse Switch terminée');
    }
    const msg: WorkerResponse = { id: req.id, type: 'result', ok: true, result };
    self.postMessage(msg);
  } catch (err) {
    const isOom = err instanceof RangeError;
    const msg: WorkerResponse = {
      id: req.id,
      type: 'result',
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      errorKind: isOom ? 'infra' : 'domain',
    };
    self.postMessage(msg);
  }
});

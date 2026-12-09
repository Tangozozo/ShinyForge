// Streaming NDS ROM assembly via normalized non-overlapping hunks (zero full-ROM copy in RAM).

import { normalizeHunks } from '../hunks.ts';
import type { PatchHunk } from '../ips.ts';

export type StreamSlice =
  | { kind: 'file'; start: number; end: number }
  | { kind: 'patch'; bytes: Uint8Array };

// Pure slice planner (100 % unit-testable under Node without DOM File/Blob)
export function planStreamingSlices(fileSize: number, hunks: readonly PatchHunk[]): StreamSlice[] {
  const sorted = normalizeHunks(hunks, fileSize);
  const slices: StreamSlice[] = [];
  let cursor = 0;
  for (const h of sorted) {
    if (h.offset > cursor) slices.push({ kind: 'file', start: cursor, end: h.offset });
    slices.push({ kind: 'patch', bytes: h.after });
    cursor = h.offset + h.after.length;
  }
  if (cursor < fileSize) slices.push({ kind: 'file', start: cursor, end: fileSize });
  return slices;
}

// Assemble a patched NDS Blob via File.slice() without copying 512 MB into RAM
export function buildStreamingNdsBlob(file: File, hunks: readonly PatchHunk[]): Blob {
  const slices = planStreamingSlices(file.size, hunks);
  const parts: BlobPart[] = slices.map((s) =>
    s.kind === 'file'
      ? file.slice(s.start, s.end)
      : (s.bytes.buffer.slice(s.bytes.byteOffset, s.bytes.byteOffset + s.bytes.byteLength) as ArrayBuffer)
  );
  return new Blob(parts, { type: 'application/octet-stream' });
}

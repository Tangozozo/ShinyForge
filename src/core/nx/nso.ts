// Nintendo Switch NSO0 (`exefs/main`) header parser and `.text` segment extractor.
// Never handles .xci/.nsp or prod.keys — operates solely on extracted unencrypted `exefs/main`.

import { lz4DecompressBlock, MAX_LZ4_OUT_BYTES } from './lz4.ts';

export const NSO_HEADER_SIZE = 0x100;
export const MAX_NSO_FILE_BYTES = 96 * 1024 * 1024; // 96 MB ceiling

export interface NsoHeader {
  buildId: string;        // Uppercase hex Build ID (trailing zero bytes trimmed, min 16 bytes)
  buildIdFull: string;    // Full 32-byte (64-char) hex Build ID
  flags: number;
  textCompressed: boolean;
  textFileOffset: number;
  textMemoryOffset: number;
  textFileSize: number;
  textDecompSize: number;
  fileSize: number;
}

function formatBuildId(raw: Uint8Array): { trimmed: string; full: string } {
  const full = Array.from(raw, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  let end = raw.length;
  while (end > 16 && raw[end - 1] === 0) end--;
  const trimmed = Array.from(raw.subarray(0, end), (b) =>
    b.toString(16).toUpperCase().padStart(2, '0')
  ).join('');
  return { trimmed, full };
}

export function isNsoBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= NSO_HEADER_SIZE &&
    bytes[0] === 0x4e && // 'N'
    bytes[1] === 0x53 && // 'S'
    bytes[2] === 0x4f && // 'O'
    bytes[3] === 0x30    // '0'
  );
}

export function parseNsoHeader(bytes: Uint8Array): NsoHeader {
  if (!isNsoBuffer(bytes)) {
    throw new Error('Fichier NSO invalide (signature NSO0 manquante).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint32(0x0c, true);
  const textCompressed = (flags & 1) !== 0;
  const textFileOffset = view.getUint32(0x10, true);
  const textMemoryOffset = view.getUint32(0x14, true);
  const textDecompSize = view.getUint32(0x18, true);
  const textFileSize = view.getUint32(0x60, true);

  if (textFileOffset < NSO_HEADER_SIZE || textFileOffset + textFileSize > bytes.length) {
    throw new Error('En-tête NSO0 invalide (segment .text hors limites).');
  }
  if (textDecompSize === 0 || textDecompSize > MAX_LZ4_OUT_BYTES) {
    throw new Error(`Segment .text NSO0 hors limites (${textDecompSize} octets).`);
  }

  const { trimmed, full } = formatBuildId(bytes.subarray(0x40, 0x60));
  return {
    buildId: trimmed,
    buildIdFull: full,
    flags,
    textCompressed,
    textFileOffset,
    textMemoryOffset,
    textFileSize,
    textDecompSize,
    fileSize: bytes.length,
  };
}

export function extractNsoTextSegment(bytes: Uint8Array, header: NsoHeader): Uint8Array {
  const rawSlice = bytes.subarray(header.textFileOffset, header.textFileOffset + header.textFileSize);
  if (!header.textCompressed) {
    if (rawSlice.length < header.textDecompSize) {
      throw new Error('Segment .text NSO0 non compressé tronqué.');
    }
    return rawSlice.subarray(0, header.textDecompSize);
  }
  return lz4DecompressBlock(rawSlice, header.textDecompSize);
}

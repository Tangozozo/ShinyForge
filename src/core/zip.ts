// Zero-dependency ZIP ("store" method 0) archive builder for ready-to-extract 3DS / Switch SD bundles.
// Reuses IEEE 802.3 CRC-32 from src/core/bps.ts.

import { computeCrc32 } from './bps.ts';

export interface ZipEntry {
  path: string; // Forward-slash relative path inside the archive
  data: Uint8Array;
}

const encoder = new TextEncoder();

export function buildStoredZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > 0xffff) {
    throw new Error(`Archive ZIP32 : trop d'entrées (${entries.length} > 65535).`);
  }
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const normalized = entry.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (
      normalized.length === 0 ||
      normalized.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      throw new Error(`Chemin ZIP invalide ou non sûr : "${entry.path}".`);
    }
    const nameBytes = encoder.encode(normalized);
    if (nameBytes.length > 0xffff) {
      throw new Error(`Nom d'entrée ZIP trop long (${nameBytes.length} > 65535 o).`);
    }
    const data = entry.data;
    if (data.length > 0xffffffff || offset > 0xffffffff) {
      throw new Error('Limite ZIP32 (4 Gio) dépassée.');
    }
    const crc = computeCrc32(data);

    // Local File Header (30 bytes + name + data)
    const lfh = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true); // local header signature
    lv.setUint16(4, 20, true);         // version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, 0, true);          // method 0 = stored
    lv.setUint16(10, 0, true);         // mod time
    lv.setUint16(12, 0x5821, true);    // mod date (fixed deterministic DOS date)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);
    lfh.set(data, 30 + nameBytes.length);
    localChunks.push(lfh);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true); // central header signature
    cv.setUint16(4, 20, true);         // version made by
    cv.setUint16(6, 20, true);         // version needed
    cv.setUint16(8, 0x0800, true);     // UTF-8 flag
    cv.setUint16(10, 0, true);         // stored
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5821, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    centralChunks.push(cdh);

    offset += lfh.length;
  }

  const centralSize = centralChunks.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of localChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  for (const c of centralChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  out.set(eocd, pos);
  return out;
}

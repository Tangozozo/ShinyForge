// Pure ROM format detection and analysis pipeline extracted from src/main.ts.
// Uses Result<T, AppError> so domain vs infrastructure errors stay cleanly separated and unit-testable.

import {
  analyze3dsCode,
  autoDecompress3dsCode,
  decompress3dsCodeIfNeeded,
  MAX_3DS_CODE_BYTES,
  parse3dsHeaderFromSlices,
  verify3dsExefsCodeHash,
  type CtrAnalysis,
  type CtrContainerInfo,
} from '../core/ctr/patcher.ts';
import { analyzeGbaRom, type GbaAnalysis } from '../core/gba/patcher.ts';
import { analyzeGbcRom, type GbcAnalysis } from '../core/gbc/patcher.ts';
import type { SliceReader } from '../core/nds/overlays.ts';
import {
  detectGbGen1Header,
  scanGbcGen2Tables,
  scanGbGen1Tables,
  type GbGen1Header,
  type GbRandomizerTables,
} from '../core/randomizer/gb.ts';
import { scanGbaRandomizerTables, type GbaRandomizerTables } from '../core/randomizer/gba.ts';
import { appError, err, ok, type AppError, type Result } from '../core/result.ts';

export const MAX_GB_GBA_BYTES = 32 * 1024 * 1024;
export const MAX_NDS_ARM9_BYTES = 16 * 1024 * 1024;

export type DetectedFileBucket = 'nx' | 'ctr' | 'nds' | 'gb-gba';

export type LoadedGbGbaResult =
  | { kind: 'gb1'; bytes: Uint8Array; header: GbGen1Header; randoTables: GbRandomizerTables }
  | { kind: 'gbc'; bytes: Uint8Array; analysis: GbcAnalysis; randoTables: GbRandomizerTables }
  | { kind: 'gba'; bytes: Uint8Array; analysis: GbaAnalysis; randoTables: GbaRandomizerTables };

export interface LoadedCtrResult {
  info: CtrContainerInfo;
  codeDec: Uint8Array;
  analysis: CtrAnalysis;
  internalHashNote: string | null;
}

export function detectRomFileBucket(
  fileName: string,
  magic4: Uint8Array
): Result<DetectedFileBucket, AppError> {
  if (/\.(nsp|xci|nsz|xcz)$/i.test(fileName)) {
    return err(appError('encrypted-rom', 'err.switchEncrypted'));
  }
  if (/\.npdm$/i.test(fileName)) {
    return err(appError('unsupported-format', 'err.switchNpdm'));
  }
  const looksLikeNso =
    (magic4.length === 4 &&
      magic4[0] === 0x4e &&
      magic4[1] === 0x53 &&
      magic4[2] === 0x4f &&
      magic4[3] === 0x30) ||
    /\.nso$/i.test(fileName) ||
    /^main$/i.test(fileName);
  if (looksLikeNso) return ok('nx');
  if (/\.(3ds|bin)$/i.test(fileName)) return ok('ctr');
  if (/\.nds$/i.test(fileName)) return ok('nds');
  return ok('gb-gba');
}

export function analyzeGbOrGbaBuffer(
  fileName: string,
  bytes: Uint8Array
): Result<LoadedGbGbaResult, AppError> {
  if (bytes.length > MAX_GB_GBA_BYTES) {
    return err(appError('oom', 'err.gbTooBig'));
  }
  try {
    const isGbOrGbc =
      (bytes.length >= 0x150 && bytes[0x0104] === 0xce && bytes[0x0105] === 0xed) ||
      /\.gbc?$|\.gb$/i.test(fileName);
    const detectedGb1 = isGbOrGbc ? detectGbGen1Header(bytes) : null;
    if (detectedGb1) {
      return ok({ kind: 'gb1', bytes, header: detectedGb1, randoTables: scanGbGen1Tables(bytes) });
    }
    if (isGbOrGbc) {
      return ok({
        kind: 'gbc',
        bytes,
        analysis: analyzeGbcRom(bytes),
        randoTables: scanGbcGen2Tables(bytes),
      });
    }
    const analysis = analyzeGbaRom(bytes);
    return ok({
      kind: 'gba',
      bytes,
      analysis,
      randoTables: scanGbaRandomizerTables(bytes, analysis.header.gameCode),
    });
  } catch (e) {
    return err(appError('unsupported-format', e instanceof Error ? e.message : String(e)));
  }
}

export async function loadAndAnalyzeCtrFile(
  fileName: string,
  fileSize: number,
  readSlice: SliceReader,
  readAll: () => Promise<Uint8Array>
): Promise<Result<LoadedCtrResult, AppError>> {
  try {
    let info: CtrContainerInfo;
    let codeDec: Uint8Array;
    let internalHashNote: string | null = null;

    if (/\.3ds$/i.test(fileName)) {
      info = await parse3dsHeaderFromSlices(readSlice, fileSize);
      if (info.encrypted) {
        codeDec = new Uint8Array(0);
      } else {
        if (info.codeSizeInFile > MAX_3DS_CODE_BYTES) {
          return err(appError('oom', 'err.codeTooBig'));
        }
        const codeRaw = await readSlice(info.codeOffsetInFile, info.codeOffsetInFile + info.codeSizeInFile);
        const exefsCheck = await verify3dsExefsCodeHash(info, codeRaw);
        if (exefsCheck.status === 'verified') {
          internalHashNote = `ExeFS .code SHA-256 ✓ (${exefsCheck.actual?.slice(0, 16)}…)`;
        } else if (exefsCheck.status === 'mismatch') {
          internalHashNote = '⚠ ExeFS .code SHA-256 divergent';
        }
        codeDec = decompress3dsCodeIfNeeded(codeRaw, info.codeCompressed);
      }
    } else {
      if (fileSize > MAX_3DS_CODE_BYTES) {
        return err(appError('oom', 'err.codeTooBig'));
      }
      const raw = await readAll();
      const auto = autoDecompress3dsCode(raw);
      info = {
        sourceKind: 'code.bin',
        titleId: null,
        productCode: null,
        gameName: null,
        gen: null,
        encrypted: false,
        codeCompressed: auto.wasCompressed,
        codeOffsetInFile: 0,
        codeSizeInFile: raw.length,
        fileSize,
      };
      codeDec = auto.data;
    }

    const analysis = analyze3dsCode(info, codeDec);
    if (internalHashNote?.startsWith('⚠')) {
      analysis.warnings.push(
        'Alerte intégrité 3DS : le SHA-256 interne ExeFS de .code ne correspond pas au contenu extrait. Dump potentiellement corrompu.'
      );
    }
    return ok({ info, codeDec, analysis, internalHashNote });
  } catch (e) {
    return err(appError('unsupported-format', e instanceof Error ? e.message : String(e)));
  }
}

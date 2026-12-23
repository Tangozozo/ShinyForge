// Anonymous technical diagnostic report for unrecognized / non-patchable ROMs.
// Contains strictly zero save data and zero local file paths.

import type { CtrAnalysis } from './ctr/patcher.ts';
import type { GbaAnalysis } from './gba/patcher.ts';
import type { GbcAnalysis } from './gbc/patcher.ts';
import type { NdsAnalysis } from './nds/patcher.ts';
import type { NxAnalysis } from './nx/patcher.ts';
import { listGbaPlugins, listNdsPlugins } from './plugins/registry.ts';

export interface DiagnosticCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DiagnosticReport {
  platform: 'gbc' | 'gba' | 'nds' | 'ctr' | 'nx';
  title: string;
  gameCode: string;
  sizeBytes: number;
  hashLabel: string;
  sha256: string | null;
  checks: DiagnosticCheck[];
  pluginsChecked: string[];
  warnings: string[];
}

export interface InternalHashCheckResult {
  status: 'verified' | 'mismatch' | 'absent' | 'unavailable';
  expected: string | null;
  actual: string | null;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle || bytes.length === 0) return null;
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Read a 32-byte SHA-256 field from a binary header; returns null if absent/all-zero.
export function readOptionalSha256Hex(bytes: Uint8Array, offset: number): string | null {
  if (offset < 0 || offset + 32 > bytes.length) return null;
  let nonZero = false;
  for (let i = 0; i < 32; i++) {
    if (bytes[offset + i] !== 0) {
      nonZero = true;
      break;
    }
  }
  if (!nonZero) return null;
  return Array.from(bytes.subarray(offset, offset + 32), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyBufferSha256(
  bytes: Uint8Array,
  expectedHex: string | null | undefined
): Promise<InternalHashCheckResult> {
  if (!expectedHex) return { status: 'absent', expected: null, actual: null };
  const normalized = expectedHex.toLowerCase();
  const actual = await computeSha256Hex(bytes);
  if (!actual) return { status: 'unavailable', expected: normalized, actual: null };
  return {
    status: actual === normalized ? 'verified' : 'mismatch',
    expected: normalized,
    actual,
  };
}

const fmtHex = (n: number | null) => (n === null ? 'Non trouvé' : `0x${n.toString(16).toUpperCase()}`);

export function buildGbaDiagnostic(analysis: GbaAnalysis, sha256: string | null): DiagnosticReport {
  return {
    platform: 'gba',
    title: analysis.header.title || '(sans titre)',
    gameCode: `${analysis.header.gameCode} (v1.${analysis.header.version})`,
    sizeBytes: analysis.header.sizeBytes,
    hashLabel: 'SHA-256 (ROM)',
    sha256,
    checks: [
      { name: 'PRNG Random()', ok: analysis.randomOffset !== null, detail: fmtHex(analysis.randomOffset) },
      { name: 'Hook CreateBoxMon', ok: analysis.hookOffset !== null, detail: fmtHex(analysis.hookOffset) },
      { name: 'FreeSpace (0xFF)', ok: analysis.freeSpaceOffset !== null, detail: fmtHex(analysis.freeSpaceOffset) },
      {
        name: 'Idempotence',
        ok: !analysis.alreadyPatched,
        detail: analysis.alreadyPatched ? 'Déjà patchée par ShinyForge' : 'Propre',
      },
    ],
    pluginsChecked: listGbaPlugins().map((p) => p.id),
    warnings: analysis.warnings,
  };
}

export function buildGbcDiagnostic(analysis: GbcAnalysis, sha256: string | null): DiagnosticReport {
  return {
    platform: 'gbc',
    title: analysis.header.title || '(sans titre)',
    gameCode: analysis.header.isOfficialGen2 ? analysis.header.gameName ?? 'G2' : 'Inconnu',
    sizeBytes: analysis.header.sizeBytes,
    hashLabel: 'SHA-256 (ROM)',
    sha256,
    checks: [
      {
        name: 'PRNG Random()',
        ok: analysis.randomCpuAddr !== null,
        detail: analysis.randomCpuAddr !== null ? `$${analysis.randomCpuAddr.toString(16).toUpperCase()}` : 'Non trouvé',
      },
      {
        name: 'Hooks DVs',
        ok: analysis.sites.length > 0,
        detail: `${analysis.sites.length} site(s)`,
      },
      {
        name: 'FreeSpace banques',
        ok: analysis.sites.length > 0 && analysis.sites.every((s) => s.freeSpaceOffset >= 0),
        detail: analysis.sites.length > 0 ? fmtHex(analysis.sites[0].freeSpaceOffset) : 'Non trouvé',
      },
    ],
    pluginsChecked: [],
    warnings: analysis.warnings,
  };
}

export function buildNdsDiagnostic(
  analysis: NdsAnalysis,
  overlayCount: number,
  sha256: string | null
): DiagnosticReport {
  return {
    platform: 'nds',
    title: analysis.header.title || '(sans titre)',
    gameCode: `${analysis.header.gameCode} (v${analysis.header.version})`,
    sizeBytes: analysis.header.sizeBytes,
    hashLabel: 'SHA-256 (ARM9)',
    sha256,
    checks: [
      {
        name: 'CheckShiny (< 8)',
        ok: analysis.isShinyOffset !== null,
        detail: fmtHex(analysis.isShinyOffset),
      },
      {
        name: 'Hook ARM9 / Compteurs',
        ok: analysis.officialHook !== null || analysis.rerollSites.length > 0,
        detail: analysis.officialHook
          ? `${analysis.mode} @ ${fmtHex(analysis.officialHook.hookDecompOffset)}`
          : analysis.rerollSites.length > 0
            ? `${analysis.rerollSites.length} compteur(s)`
            : 'Non trouvé',
      },
      {
        name: 'Code Cave SDK',
        ok: analysis.officialHook !== null || analysis.rerollSites.length > 0,
        detail: analysis.officialHook
          ? `${fmtHex(analysis.officialHook.caveDecompOffset)} (${analysis.officialHook.caveSize} o)`
          : 'Non vérifié',
      },
      {
        name: 'Table Overlays Y9',
        ok: overlayCount > 0,
        detail: overlayCount > 0 ? `${overlayCount} overlay(s) indexé(s)` : 'Aucun / absente',
      },
      {
        name: 'Idempotence',
        ok: !analysis.alreadyPatched,
        detail: analysis.alreadyPatched ? 'Déjà patchée par ShinyForge' : 'Propre',
      },
    ],
    pluginsChecked: listNdsPlugins().map((p) => p.id),
    warnings: analysis.warnings,
  };
}

export function buildCtrDiagnostic(analysis: CtrAnalysis, sha256: string | null): DiagnosticReport {
  return {
    platform: 'ctr',
    title: analysis.info.gameName ?? analysis.info.productCode ?? 'code.bin',
    gameCode: analysis.info.titleId ?? analysis.info.productCode ?? 'Inconnu',
    sizeBytes: analysis.info.fileSize,
    hashLabel: 'SHA-256 (code.bin)',
    sha256,
    checks: [
      {
        name: 'Chiffrement NCCH',
        ok: !analysis.info.encrypted,
        detail: analysis.info.encrypted ? 'Chiffré (décryptage requis)' : 'Décrypté',
      },
      {
        name: 'Check IsRareColor',
        ok: analysis.isRareColorOffset !== null,
        detail: fmtHex(analysis.isRareColorOffset),
      },
      {
        name: 'Boucles PID (Setup/Egg)',
        ok: analysis.sites.length > 0,
        detail: `${analysis.sites.length} site(s)`,
      },
    ],
    pluginsChecked: [],
    warnings: analysis.warnings,
  };
}

export function buildNxDiagnostic(analysis: NxAnalysis, sha256: string | null): DiagnosticReport {
  return {
    platform: 'nx',
    title: 'exefs/main (NSO0)',
    gameCode: analysis.header.buildId,
    sizeBytes: analysis.header.fileSize,
    hashLabel: 'SHA-256 (en-tête NSO 16 Ko)',
    sha256,
    checks: [
      {
        name: 'Segment .text',
        ok: analysis.textSize > 0,
        detail: `${(analysis.textSize / (1024 * 1024)).toFixed(2)} Mo (${analysis.header.textCompressed ? 'LZ4' : 'brut'})`,
      },
      {
        name: 'Check IsRareColor (< 16)',
        ok: analysis.isRareColorOffset !== null,
        detail: fmtHex(analysis.isRareColorOffset),
      },
      {
        name: 'Boucles PID AArch64',
        ok: analysis.sites.length > 0,
        detail: `${analysis.sites.length} site(s)`,
      },
    ],
    pluginsChecked: [],
    warnings: [
      ...analysis.warnings,
      ...(analysis.diagnosticHints ?? []).map((hint) => `AArch64 hint: \`${hint}\``),
    ],
  };
}

export function formatDiagnosticMarkdown(report: DiagnosticReport): string {
  const lines: string[] = [
    '### Rapport technique anonyme — ShinyForge',
    '',
    `- **Plateforme** : \`${report.platform.toUpperCase()}\``,
    `- **En-tête** : \`${report.title}\` · \`${report.gameCode}\``,
    `- **Taille** : ${report.sizeBytes} octets (${(report.sizeBytes / (1024 * 1024)).toFixed(2)} Mo)`,
    `- **${report.hashLabel}** : \`${report.sha256 ?? 'indisponible'}\``,
    ...(report.pluginsChecked.length > 0
      ? [`- **Plugins testés** : ${report.pluginsChecked.map((p) => `\`${p}\``).join(', ')}`]
      : []),
    '',
    '#### Checklist scanners',
    ...report.checks.map((c) => `- [${c.ok ? 'x' : ' '}] **${c.name}** : ${c.detail}`),
  ];

  if (report.warnings.length > 0) {
    lines.push('', '#### Avertissements', ...report.warnings.map((w) => `- ${w}`));
  }
  lines.push('', '_Aucune donnée de sauvegarde ni chemin local inclus._');
  return lines.join('\n');
}

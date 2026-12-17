import './style.css';
import { computeGbcShinyThreshold } from './core/asm/sm83.ts';
import type { AssembledStub } from './core/asm/thumb.ts';
import { encodeBpsPatch } from './core/bps.ts';
import {
  analyze3dsCode,
  autoDecompress3dsCode,
  decompress3dsCodeIfNeeded,
  encodeArmImm12,
  MAX_3DS_CODE_BYTES,
  parse3dsHeaderFromSlices,
  patch3dsCode,
  type CtrAnalysis,
  type CtrContainerInfo,
} from './core/ctr/patcher.ts';
import {
  buildCtrDiagnostic,
  buildGbaDiagnostic,
  buildGbcDiagnostic,
  buildNdsDiagnostic,
  buildNxDiagnostic,
  computeSha256Hex,
  formatDiagnosticMarkdown,
  type DiagnosticReport,
} from './core/diagnostic.ts';
import { analyzeGbaRom, patchGbaRom, type GbaAnalysis } from './core/gba/patcher.ts';
import { analyzeGbcRom, patchGbcRom, type GbcAnalysis } from './core/gbc/patcher.ts';
import { encodeIpsPatch, type PatchHunk } from './core/ips.ts';
import { computeHuntStats, computeRerollPlan } from './core/math.ts';
import { buildStreamingNdsBlob } from './core/nds/streaming.ts';
import { safeStorage } from './core/storage.ts';
import { buildStoredZip } from './core/zip.ts';
import { detectInitialLocale, t, type I18nKey, type Locale } from './i18n/catalog.ts';
import { PLATFORM_CATALOG, type AppState, type PlatformKind } from './platforms/types.ts';
import { renderAsmTable, renderHexDiff, renderMetaList, renderWarningList } from './ui/inspector.ts';
import { loadNdsOverlayTableFromSlices } from './core/nds/overlays.ts';
import {
  analyzeNdsArm9,
  parseNdsHeader,
  patchNdsArm9,
  type NdsAnalysis,
} from './core/nds/patcher.ts';
import { isNsoBuffer, MAX_NSO_FILE_BYTES } from './core/nx/nso.ts';
import { analyzeSwitchNso, patchSwitchNso, type NxAnalysis } from './core/nx/patcher.ts';
import {
  applyGbRandomizer,
  detectGbGen1Header,
  scanGbcGen2Tables,
  scanGbGen1Tables,
  type GbGen1Header,
  type GbRandomizerTables,
} from './core/randomizer/gb.ts';
import {
  applyGbaRandomizer,
  scanGbaRandomizerTables,
  type GbaRandomizerTables,
} from './core/randomizer/gba.ts';
import {
  applyNdsRandomizerFromSlices,
  indexNdsRandomizerNarcs,
  type NdsRandomizerIndex,
} from './core/randomizer/nds.ts';
import { generateRandomSeedString } from './core/randomizer/rng.ts';
import {
  decodeSettingsString,
  encodeSettingsString,
  isRandomizerActive,
  matchRandomizerPreset,
  QUICK_PROFILES,
  RANDO_PRESET_DESCRIPTIONS,
  RANDOMIZER_PRESETS,
  type QuickProfileId,
  type RandomizerConfig,
  type RandomizerPresetId,
  type StarterMode,
  type TrainerMode,
  type WildMode,
} from './core/randomizer/types.ts';
import {
  createWorkerClient,
  shouldFallbackToMainThread,
  WorkerTaskError,
} from './workers/client.ts';
import type { WorkerOp, WorkerPayload, WorkerResultMap } from './workers/patch.worker.ts';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} manquant`);
  return el as T;
};

const dropzone = $<HTMLDivElement>('dropzone');
const fileInput = $<HTMLInputElement>('file-input');
const btnLang = $<HTMLButtonElement>('btn-lang');
const btnTheme = $<HTMLButtonElement>('btn-theme');
const romMeta = $<HTMLDListElement>('rom-meta');
const workerProgressWrap = $<HTMLDivElement>('worker-progress-wrap');
const workerProgress = $<HTMLProgressElement>('worker-progress');
const workerProgressLabel = $<HTMLSpanElement>('worker-progress-label');
const romWarnings = $<HTMLDivElement>('rom-warnings');
const romDiagnostic = $<HTMLDivElement>('rom-diagnostic');
const diagList = $<HTMLUListElement>('diag-list');
const btnCopyDiag = $<HTMLButtonElement>('btn-copy-diag');

const actualRateEl = $<HTMLElement>('actual-rate');
const rollCountEl = $<HTMLElement>('roll-count');
const actualPctEl = $<HTMLElement>('actual-pct');
const huntStatsEl = $<HTMLElement>('hunt-stats');
const denomInput = $<HTMLInputElement>('denom-input');
const rateNote = $<HTMLParagraphElement>('rate-note');
const shinyThresholdHint = $<HTMLSpanElement>('shiny-threshold-hint');
const sourceToggles = $<HTMLDivElement>('source-toggles');
const srcWildLabel = $<HTMLSpanElement>('src-wild-label');
const srcStaticWrap = $<HTMLLabelElement>('src-static-wrap');
const chkSrcWild = $<HTMLInputElement>('chk-src-wild');
const chkSrcStatic = $<HTMLInputElement>('chk-src-static');
const chkSrcEgg = $<HTMLInputElement>('chk-src-egg');
const unlockLocksWrap = $<HTMLLabelElement>('unlock-locks-wrap');
const chkUnlockLocks = $<HTMLInputElement>('chk-unlock-locks');
const shinyBlock = $<HTMLElement>('shiny-block');
const profileDesc = $<HTMLParagraphElement>('profile-desc');
const btnCopyCfg = $<HTMLButtonElement>('btn-copy-cfg');
const btnImportCfg = $<HTMLButtonElement>('btn-import-cfg');
const randoBlock = $<HTMLElement>('rando-block');
const randoScope = $<HTMLSpanElement>('rando-scope');
const randoPresetDesc = $<HTMLParagraphElement>('rando-preset-desc');
const randoSeedInput = $<HTMLInputElement>('rando-seed');
const btnRandoSeed = $<HTMLButtonElement>('btn-rando-seed');
const chkRandoTradeEvo = $<HTMLInputElement>('chk-rando-trade-evo');
const selRandoStarters = $<HTMLSelectElement>('sel-rando-starters');
const selRandoWilds = $<HTMLSelectElement>('sel-rando-wilds');
const chkRandoNoLeg = $<HTMLInputElement>('chk-rando-no-leg');
const selRandoTrainers = $<HTMLSelectElement>('sel-rando-trainers');
const numRandoBoost = $<HTMLInputElement>('num-rando-boost');
const numRandoCatch = $<HTMLInputElement>('num-rando-catch');
const chkRandoAbilities = $<HTMLInputElement>('chk-rando-abilities');
const chkRandoStats = $<HTMLInputElement>('chk-rando-stats');
const chkRandoTypes = $<HTMLInputElement>('chk-rando-types');
const chkRandoEvos = $<HTMLInputElement>('chk-rando-evos');
const randoSummary = $<HTMLParagraphElement>('rando-summary');
const btnExportSpoiler = $<HTMLButtonElement>('btn-export-spoiler');
const readyBanner = $<HTMLParagraphElement>('ready-banner');
const btnExportRom = $<HTMLButtonElement>('btn-export-rom');
const btnExportIps = $<HTMLButtonElement>('btn-export-ips');
const installGuide = $<HTMLDetailsElement>('install-guide');
const installGuideBody = $<HTMLParagraphElement>('install-guide-body');

const addrRandom = $<HTMLElement>('addr-random');
const addrHook = $<HTMLElement>('addr-hook');
const addrFree = $<HTMLElement>('addr-free');
const ipsSize = $<HTMLElement>('ips-size');

const inspectorEmpty = $<HTMLDivElement>('inspector-empty');
const tabBtnAsm = $<HTMLButtonElement>('tab-btn-asm');
const tabAsm = $<HTMLDivElement>('tab-asm');
const tabDiff = $<HTMLDivElement>('tab-diff');
const tabGuide = $<HTMLDivElement>('tab-guide');
const tabGuideNx = $<HTMLDivElement>('tab-guide-nx');
const guideLumaPath = $<HTMLElement>('guide-luma-path');
const guideNxPath = $<HTMLElement>('guide-nx-path');
const asmBody = $<HTMLTableSectionElement>('asm-body');
const diffBody = $<HTMLDivElement>('diff-body');

type RomKind = 'gb1' | 'gba' | 'gbc' | 'nds' | 'ctr' | 'nx';

interface ActivePatch {
  kind: RomKind;
  patchedBytes?: Uint8Array;
  ipsPatch: Uint8Array | null;
  supportsBps?: boolean;
  pchtxt?: string | null;
  spoilerLog?: string | null;
  hunks: PatchHunk[];
  stub: AssembledStub;
  targetDenominator: number;
}

let loadedName = '';
let loadedKind: RomKind = 'gba';
let loadedFile: File | null = null;
let loadedBytes: Uint8Array | null = null; // GBC/GBA full buffer, NDS arm9.bin, 3DS code.bin, or Switch NSO
let loadedNdsHeader: Uint8Array | null = null;
let gbaAnalysis: GbaAnalysis | null = null;
let gbaRandoTables: GbaRandomizerTables | null = null;
let gb1Header: GbGen1Header | null = null;
let gbRandoTables: GbRandomizerTables | null = null;
let gbcAnalysis: GbcAnalysis | null = null;
let ndsAnalysis: NdsAnalysis | null = null;
let ndsRandoIndex: NdsRandomizerIndex | null = null;
let ctrAnalysis: CtrAnalysis | null = null;
let nxAnalysis: NxAnalysis | null = null;
let currentDiagnostic: DiagnosticReport | null = null;
let currentPatch: ActivePatch | null = null;
let activeTab: 'asm' | 'diff' | 'guide' | 'guide-nx' = 'guide';

// Resilient Web Worker client with adaptive timeout, progress watchdog, AbortSignal & safe error classification
const workerClient = createWorkerClient(
  () => new Worker(new URL('./workers/patch.worker.ts', import.meta.url), { type: 'module' })
);
let patchRenderSeq = 0;
let activePatchAbort: AbortController | null = null;

function setWorkerProgress(percent: number | null, label = '') {
  if (percent === null) {
    workerProgressWrap.classList.add('hidden');
    workerProgress.value = 0;
    return;
  }
  workerProgress.value = Math.max(0, Math.min(100, percent));
  workerProgressLabel.textContent = label || 'Traitement en cours…';
  workerProgressWrap.classList.remove('hidden');
}

function runInWorker<K extends WorkerOp>(
  req: Extract<WorkerPayload, { op: K }>,
  opts: { transfer?: Transferable[]; byteSize?: number; signal?: AbortSignal } = {}
): Promise<WorkerResultMap[K]> {
  return workerClient.run(req, {
    ...opts,
    onProgress: (pct, stage) => setWorkerProgress(pct, stage),
  });
}

function syncSheetPanels() {
  if (activeTab === 'guide' || activeTab === 'guide-nx') {
    inspectorEmpty.classList.add('hidden');
    tabAsm.classList.add('hidden');
    tabDiff.classList.add('hidden');
    tabGuide.classList.toggle('hidden', activeTab !== 'guide');
    tabGuideNx.classList.toggle('hidden', activeTab !== 'guide-nx');
    return;
  }
  tabGuide.classList.add('hidden');
  tabGuideNx.classList.add('hidden');
  if (!currentPatch) {
    inspectorEmpty.classList.remove('hidden');
    tabAsm.classList.add('hidden');
    tabDiff.classList.add('hidden');
  } else {
    inspectorEmpty.classList.add('hidden');
    tabAsm.classList.toggle('hidden', activeTab !== 'asm');
    tabDiff.classList.toggle('hidden', activeTab !== 'diff');
  }
}

function fmtHexAddr(n: number | null, pad = 6): string {
  return n === null ? 'Non trouvé' : `0x${n.toString(16).toUpperCase().padStart(pad, '0')}`;
}

function fmtSize(n: number): string {
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} Mo` : `${(n / 1024).toFixed(0)} Ko`;
}

const MAX_GB_GBA_BYTES = 32 * 1024 * 1024;
const MAX_NDS_ARM9_BYTES = 16 * 1024 * 1024;

let appState: AppState = { phase: 'idle' };
function setAppState(next: AppState) {
  appState = next;
  document.documentElement.dataset.appPhase = appState.phase;
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const renderMetaRows = (rows: { label: string; value: string; isCode?: boolean }[]) =>
  renderMetaList(romMeta, rows);

const renderWarnings = (warnings: string[]) => renderWarningList(romWarnings, warnings);

function renderDiagnostic(report: DiagnosticReport | null) {
  currentDiagnostic = report;
  if (!report) {
    diagList.replaceChildren();
    romDiagnostic.classList.add('hidden');
    return;
  }
  const frag = document.createDocumentFragment();
  for (const check of report.checks) {
    const li = document.createElement('li');
    li.className = 'diag-item';
    const left = document.createElement('span');
    left.className = check.ok ? 'diag-ok' : 'diag-fail';
    left.textContent = `${check.ok ? '✓' : '✗'} ${check.name}`;
    const right = document.createElement('span');
    right.textContent = check.detail;
    li.append(left, right);
    frag.appendChild(li);
  }
  diagList.replaceChildren(frag);
  btnCopyDiag.textContent = 'Copier le rapport anonyme';
  romDiagnostic.classList.remove('hidden');
}

function readRandomizerConfig(): RandomizerConfig {
  return {
    seed: randoSeedInput.value.trim() || 'SHINY-2026',
    removeTradeEvos: chkRandoTradeEvo.checked,
    minCatchRate: Math.max(0, Math.min(255, Math.round(Number(numRandoCatch.value) || 0))),
    starters: (selRandoStarters.value as StarterMode) || 'off',
    wilds: (selRandoWilds.value as WildMode) || 'off',
    noLegendariesInWilds: chkRandoNoLeg.checked,
    trainers: (selRandoTrainers.value as TrainerMode) || 'off',
    trainerLevelBoostPct: Math.max(0, Math.min(50, Math.round(Number(numRandoBoost.value) || 0))),
    randomizeAbilities: chkRandoAbilities.checked,
    banBrokenAbilities: true,
    shuffleBaseStats: chkRandoStats.checked,
    randomizeTypes: chkRandoTypes.checked,
    randomizeEvolutions: chkRandoEvos.checked,
  };
}

function applyRandomizerPresetToUi(presetId: Exclude<RandomizerPresetId, 'custom'>) {
  const p = RANDOMIZER_PRESETS[presetId];
  chkRandoTradeEvo.checked = p.removeTradeEvos;
  numRandoCatch.value = String(p.minCatchRate);
  selRandoStarters.value = p.starters;
  selRandoWilds.value = p.wilds;
  chkRandoNoLeg.checked = p.noLegendariesInWilds;
  selRandoTrainers.value = p.trainers;
  numRandoBoost.value = String(p.trainerLevelBoostPct);
  chkRandoAbilities.checked = p.randomizeAbilities;
  chkRandoStats.checked = p.shuffleBaseStats;
  chkRandoTypes.checked = p.randomizeTypes;
  chkRandoEvos.checked = p.randomizeEvolutions;
}

let activeQuickProfile: QuickProfileId | null = null;

function getDefaultProfileDescription(): string {
  if (activeQuickProfile) {
    const p = QUICK_PROFILES.find((x) => x.id === activeQuickProfile);
    if (p) return `${p.label} : ${p.description}`;
  }
  return 'Passe la souris ou clique sur un profil pour régler automatiquement le taux shiny et le randomiseur.';
}

function syncQuickProfileButtons(clampedDenom: number, maxDenom: number, randoCfg: RandomizerConfig) {
  const activeRando = matchRandomizerPreset(randoCfg);
  activeQuickProfile = null;
  for (const p of QUICK_PROFILES) {
    const expectedDenom = p.denom === 'vanilla' ? maxDenom : p.denom;
    if (clampedDenom === expectedDenom && activeRando === p.randoPreset) {
      activeQuickProfile = p.id;
      break;
    }
  }
  document.querySelectorAll<HTMLButtonElement>('.profile-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.profile === activeQuickProfile);
  });
  profileDesc.textContent = getDefaultProfileDescription();
}

function syncRandoPresetButtons(cfg: RandomizerConfig) {
  const active = matchRandomizerPreset(cfg);
  document.querySelectorAll<HTMLButtonElement>('.rando-preset').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.randoPreset === active);
  });
  randoPresetDesc.textContent = RANDO_PRESET_DESCRIPTIONS[active];
}

function updateRatePreview() {
  const maxDenom = loadedKind === 'ctr' || loadedKind === 'nx' ? 4096 : 8192;
  denomInput.max = String(maxDenom);
  const raw = Number(denomInput.value);
  const clamped = Number.isFinite(raw) ? Math.max(1, Math.min(maxDenom, Math.round(raw))) : 100;

  if (loadedKind === 'gbc') {
    const rate = computeGbcShinyThreshold(clamped);
    actualRateEl.textContent =
      clamped === 1 ? '1 / 1' : `1 / ${rate.actualDenominator.toFixed(1).replace('.', ',')}`;
    rollCountEl.textContent =
      clamped === 1 ? 'DVs shiny directs' : `Seuil ${rate.threshold16}/65536`;
    actualPctEl.textContent =
      clamped === 1 ? '100 %' : `${rate.percent.toFixed(3).replace('.', ',')} %`;
    const hs = computeHuntStats(clamped === 1 ? 1 : rate.actualProbability);
    huntStatsEl.textContent = clamped === 1 ? '1 rencontre' : `~${hs.p50} · ~${hs.p90} rencontres`;
  } else {
    const plan = computeRerollPlan(clamped, maxDenom);
    // For 3DS ARM11, reflect the exact rotated imm12 roll count written into code.ips
    const rolls = loadedKind === 'ctr' && clamped > 1 ? encodeArmImm12(plan.totalRolls).value : plan.totalRolls;
    const prob = clamped === 1 ? 1 : 1 - Math.pow(1 - 1 / maxDenom, rolls);
    actualRateEl.textContent =
      clamped === 1 ? '1 / 1' : `1 / ${(1 / prob).toFixed(1).replace('.', ',')}`;
    rollCountEl.textContent = clamped === 1 ? '∞ (garanti)' : `${rolls}`;
    actualPctEl.textContent =
      clamped === 1 ? '100 %' : `${(prob * 100).toFixed(3).replace('.', ',')} %`;
    const hs = computeHuntStats(prob);
    huntStatsEl.textContent = clamped === 1 ? '1 rencontre' : `~${hs.p50} · ~${hs.p90} rencontres`;
  }

  safeStorage.set('shinyforge-denom', String(clamped));

  // Keep threshold hint accurate for the currently loaded generation via PLATFORM_CATALOG
  shinyThresholdHint.textContent = loadedKind
    ? PLATFORM_CATALOG[loadedKind as PlatformKind].thresholdHint
    : 'Seuils natifs intacts (DVs G2 · < 8 G3–G5 · < 16 G6–G9)';

  const notes: string[] = [];
  if (clamped === 1) {
    notes.push(
      loadedKind === 'ctr' || loadedKind === 'nx'
        ? 'Mode 1/1 : prudence sur les Pokémon shiny-locked en G6–G9 (risque de boucle infinie si la rencontre verrouille le PID).'
        : 'Mode 1/1 : peut induire un léger temps de calcul (~0,2 s sur GBA) lors des rencontres.'
    );
  }
  if (loadedKind === 'gba' && gbaAnalysis?.readyToPatch) {
    notes.push('GBA : le hook CreateBoxMon préserve le seuil < 8 et la corrélation Méthode 1 ; Synchro / Joli Sourire peuvent être écrasés lors d’une relance.');
  }
  if (loadedKind === 'ctr' && ctrAnalysis) {
    notes.push('3DS : assure-toi que le code.bin correspond à la version installée (v1.0 vs MAJ). Le patch fixe le nombre de tirages R (il remplace le bonus Charme Chroma / Masuda au lieu de s’y additionner).');
  }
  if (loadedKind === 'nx' && nxAnalysis) {
    notes.push('Switch 1 (expérimental — calibrage en attente sur dumps réels) : vérifie que exefs/main correspond exactement au Build ID de ta mise à jour.');
  }
  rateNote.textContent = notes.join(' ');
  rateNote.classList.toggle('hidden', notes.length === 0);

  let matchedPreset = false;
  document.querySelectorAll<HTMLButtonElement>('.shiny-preset').forEach((btn) => {
    const rawTag = btn.dataset.denom;
    const isMatch =
      rawTag === 'vanilla'
        ? clamped === maxDenom
        : rawTag !== 'custom' && Number(rawTag) === clamped;
    if (isMatch) matchedPreset = true;
    btn.classList.toggle('is-active', isMatch);
  });
  document.getElementById('btn-custom-preset')?.classList.toggle('is-active', !matchedPreset);

  const isGb1 = loadedKind === 'gb1' && Boolean(gb1Header && gbRandoTables);
  shinyBlock.classList.toggle('hidden', isGb1);

  const showRando =
    isGb1 ||
    (loadedKind === 'gba' && Boolean(gbaAnalysis?.readyToPatch && gbaRandoTables)) ||
    (loadedKind === 'gbc' && Boolean(gbcAnalysis?.readyToPatch && gbRandoTables)) ||
    (loadedKind === 'nds' && Boolean(ndsAnalysis?.readyToPatch && ndsRandoIndex));
  randoBlock.classList.toggle('hidden', !showRando);
  if (showRando) {
    randoScope.textContent =
      loadedKind === 'gb1'
        ? 'G1 Game Boy · Randomiseur & QoL'
        : loadedKind === 'gbc'
          ? 'G2 GBC · QoL & Randomiseur'
          : loadedKind === 'nds'
            ? 'G4–G5 NDS · NARC streaming'
            : 'G3 GBA · Seed partageable';
  }
  const randoCfg = readRandomizerConfig();
  syncRandoPresetButtons(randoCfg);
  syncQuickProfileButtons(clamped, maxDenom, randoCfg);
  randoSummary.classList.add('hidden');
  btnExportSpoiler.classList.add('hidden');

  const showSources =
    (loadedKind === 'gbc' && Boolean(gbcAnalysis?.readyToPatch)) ||
    (loadedKind === 'ctr' && Boolean(ctrAnalysis?.readyToPatch));
  sourceToggles.classList.toggle('hidden', !showSources);
  if (showSources) {
    srcWildLabel.textContent = loadedKind === 'gbc' ? 'Sauvages' : 'Rencontres & Fixes';
    srcStaticWrap.classList.toggle('hidden', loadedKind !== 'gbc');
  }

  const supportsUnlockLocks =
    (loadedKind === 'nds' && ndsAnalysis?.mode === 'gen5-official') ||
    (loadedKind === 'ctr' && ctrAnalysis?.noRareBranchOffset !== null && ctrAnalysis?.noRareBranchOffset !== undefined);
  unlockLocksWrap.classList.toggle('hidden', !supportsUnlockLocks);
  const unlockShinyLocks = supportsUnlockLocks && chkUnlockLocks.checked;

  const seq = ++patchRenderSeq;
  currentPatch = null;
  try {
    if (loadedBytes && loadedKind === 'gb1' && gbRandoTables) {
      if (isRandomizerActive(randoCfg)) {
        const rRes = applyGbRandomizer(loadedBytes, gbRandoTables, randoCfg, true);
        const parts: string[] = [];
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} évo(s) échange`);
        if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} taux capture`);
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} sauvages`);
        randoSummary.textContent =
          parts.length > 0
            ? `G1 actif (seed ${randoCfg.seed}) : ${parts.join(' · ')}.`
            : 'Aucune table G1 correspondante trouvée pour ces options.';
        randoSummary.classList.remove('hidden');
        if (rRes.spoilerLog) btnExportSpoiler.classList.remove('hidden');
        if (rRes.hunks.length > 0) {
          currentPatch = {
            kind: 'gb1',
            patchedBytes: rRes.patched,
            ipsPatch: rRes.ipsPatch,
            spoilerLog: rRes.spoilerLog,
            hunks: rRes.hunks,
            stub: { bytes: new Uint8Array(0), lines: [] },
            targetDenominator: 1,
          };
        }
      } else {
        randoSummary.textContent = 'G1 Game Boy : sélectionne un preset (QoL, Nuzlocke, Chaos) ou une option ci-dessus.';
        randoSummary.classList.remove('hidden');
      }
    } else if (loadedBytes && loadedKind === 'gba' && gbaAnalysis?.readyToPatch) {
      let baseForShiny = loadedBytes;
      let randoHunks: PatchHunk[] = [];
      let spoilerLog: string | null = null;
      if (gbaRandoTables && isRandomizerActive(randoCfg)) {
        const rRes = applyGbaRandomizer(loadedBytes, gbaRandoTables, randoCfg);
        baseForShiny = rRes.patched;
        randoHunks = rRes.hunks;
        spoilerLog = rRes.spoilerLog;
        const parts: string[] = [];
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} évo(s) échange`);
        if (rRes.summary.evosRandomized > 0) parts.push(`${rRes.summary.evosRandomized} évos aléatoires`);
        if (rRes.summary.statsShuffled > 0) parts.push(`${rRes.summary.statsShuffled} stats`);
        if (rRes.summary.typesRandomized > 0) parts.push(`${rRes.summary.typesRandomized} types`);
        if (rRes.summary.starters.length > 0) parts.push(`${rRes.summary.starters.length} starters`);
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} sauvages`);
        if (rRes.summary.trainerMonsChanged > 0) parts.push(`${rRes.summary.trainerMonsChanged} dresseurs`);
        if (rRes.summary.abilitiesChanged > 0) parts.push(`${rRes.summary.abilitiesChanged} talents`);
        randoSummary.textContent =
          parts.length > 0
            ? `Randomiseur actif (seed ${randoCfg.seed}) : ${parts.join(' · ')}. Hors légalité PKHeX.`
            : 'Aucune table correspondante trouvée pour ces options sur cette ROM.';
        randoSummary.classList.remove('hidden');
        if (spoilerLog) btnExportSpoiler.classList.remove('hidden');
      }
      const res = patchGbaRom(baseForShiny, gbaAnalysis, clamped);
      const allHunks = [...randoHunks, ...res.hunks];
      const fitsIps = allHunks.every((h) => h.offset + h.after.length <= 0xffffff);
      const ipsPatch =
        randoHunks.length === 0
          ? res.ipsPatch
          : fitsIps
            ? encodeIpsPatch(allHunks, loadedBytes)
            : null;
      currentPatch = {
        kind: 'gba',
        patchedBytes: res.patched,
        ipsPatch,
        supportsBps: ipsPatch === null, // Computed lazily on click to avoid 64 MB CRC-32 per preview
        spoilerLog,
        hunks: allHunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
    } else if (loadedBytes && loadedKind === 'gbc' && gbcAnalysis?.readyToPatch) {
      let baseForShiny = loadedBytes;
      let randoHunks: PatchHunk[] = [];
      let spoilerLog: string | null = null;
      if (gbRandoTables && isRandomizerActive(randoCfg)) {
        const rRes = applyGbRandomizer(loadedBytes, gbRandoTables, randoCfg, false);
        baseForShiny = rRes.patched;
        randoHunks = rRes.hunks;
        spoilerLog = rRes.spoilerLog;
        const parts: string[] = [];
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} sauvages`);
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} évo(s) échange`);
        if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} taux capture`);
        if (rRes.summary.statsShuffled > 0) parts.push(`${rRes.summary.statsShuffled} stats`);
        if (rRes.summary.typesRandomized > 0) parts.push(`${rRes.summary.typesRandomized} types`);
        if (parts.length > 0) {
          randoSummary.textContent = `Randomiseur G2 (seed ${randoCfg.seed}) : ${parts.join(' · ')}.`;
          randoSummary.classList.remove('hidden');
          if (spoilerLog) btnExportSpoiler.classList.remove('hidden');
        }
      }
      const res = patchGbcRom(baseForShiny, gbcAnalysis, clamped, {
        wild: chkSrcWild.checked,
        staticGift: chkSrcStatic.checked,
        egg: chkSrcEgg.checked,
      });
      const allHunks = [...randoHunks, ...res.hunks];
      currentPatch = {
        kind: 'gbc',
        patchedBytes: res.patched,
        ipsPatch: randoHunks.length === 0 ? res.ipsPatch : encodeIpsPatch(allHunks, loadedBytes),
        spoilerLog,
        hunks: allHunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
      romWarnings.classList.add('hidden');
    } else if (loadedBytes && loadedNdsHeader && loadedKind === 'nds' && ndsAnalysis?.readyToPatch) {
      const wantNdsRando = Boolean(ndsRandoIndex && loadedFile && isRandomizerActive(randoCfg));
      const boundlessNeedsBlz =
        clamped === 1 || Boolean(ndsAnalysis.boundlessDetection?.data.subSites.some((s) => s.isNopped));
      const needBlzArm9 =
        ndsAnalysis.arm9Compressed && (ndsAnalysis.mode !== 'inplace-counters' || boundlessNeedsBlz);
      const needAsync = needBlzArm9 || wantNdsRando;
      if (needAsync) {
        btnExportRom.disabled = true;
        btnExportRom.textContent = wantNdsRando
          ? 'Patch ARM9 + NARCs en cours…'
          : 'Recompression BLZ en cours…';
        const hdrSnap = loadedNdsHeader;
        const arm9Snap = loadedBytes;
        const anSnap = ndsAnalysis;
        const fileSnap = loadedFile;
        const randoIdxSnap = ndsRandoIndex;
        activePatchAbort?.abort();
        activePatchAbort = new AbortController();
        const patchSignal = activePatchAbort.signal;
        setWorkerProgress(10, wantNdsRando ? 'Patch ARM9 + NARCs en cours…' : 'Recompression BLZ en cours…');
        const arm9Promise = needBlzArm9
            ? runInWorker(
                {
                  op: 'patch-nds',
                  headerBytes: hdrSnap,
                  arm9Raw: arm9Snap,
                  analysis: anSnap,
                  denom: clamped,
                  options: { unlockShinyLocks },
                },
                { byteSize: arm9Snap.length, signal: patchSignal }
              ).catch((err) => {
                if (shouldFallbackToMainThread(err)) {
                  return patchNdsArm9(hdrSnap, arm9Snap, anSnap, clamped, { unlockShinyLocks });
                }
                throw err;
              })
            : Promise.resolve(patchNdsArm9(hdrSnap, arm9Snap, anSnap, clamped, { unlockShinyLocks }));
        const randoPromise =
          wantNdsRando && randoIdxSnap && fileSnap
            ? applyNdsRandomizerFromSlices(
                randoIdxSnap,
                async (s, e) => new Uint8Array(await fileSnap.slice(s, e).arrayBuffer()),
                randoCfg
              )
            : Promise.resolve(null);

        void Promise.all([arm9Promise, randoPromise])
          .then(([res, rRes]) => {
            if (seq !== patchRenderSeq) return;
            setWorkerProgress(null);
            const allHunks = rRes ? [...res.hunks, ...rRes.hunks] : res.hunks;
            if (rRes) {
              const parts: string[] = [];
              if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} sauvages`);
              if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} évo(s) échange`);
              if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} taux capture`);
              if (rRes.summary.abilitiesChanged > 0) parts.push(`${rRes.summary.abilitiesChanged} talents`);
              if (rRes.summary.trainerMonsChanged > 0) parts.push(`${rRes.summary.trainerMonsChanged} dresseurs`);
              randoSummary.textContent =
                parts.length > 0
                  ? `NDS Randomiseur (seed ${randoCfg.seed}) : ${parts.join(' · ')}.`
                  : 'Aucune archive NARC modifiée pour ces options.';
              randoSummary.classList.remove('hidden');
              if (rRes.spoilerLog) btnExportSpoiler.classList.remove('hidden');
            }
            currentPatch = {
              kind: 'nds',
              ipsPatch: null,
              spoilerLog: rRes?.spoilerLog ?? null,
              hunks: allHunks,
              stub: res.stub,
              targetDenominator: clamped,
            };
            romWarnings.classList.add('hidden');
            applyReadyPatchUi(currentPatch);
          })
          .catch((err) => {
            if (seq !== patchRenderSeq) return;
            setWorkerProgress(null);
            if (err instanceof WorkerTaskError && err.kind === 'aborted') return;
            romWarnings.textContent = err instanceof Error ? err.message : String(err);
            romWarnings.classList.remove('hidden');
          });
        return;
      }
      const res = patchNdsArm9(loadedNdsHeader, loadedBytes, ndsAnalysis, clamped, { unlockShinyLocks });
      currentPatch = {
        kind: 'nds',
        ipsPatch: null, // NDS ROMs exceed the 16 MB IPS offset limit
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
      romWarnings.classList.add('hidden');
    } else if (loadedBytes && loadedKind === 'ctr' && ctrAnalysis?.readyToPatch) {
      const res = patch3dsCode(loadedBytes, ctrAnalysis, clamped, {
        unlockShinyLocks,
        encounters: chkSrcWild.checked,
        egg: chkSrcEgg.checked,
      });
      currentPatch = {
        kind: 'ctr',
        ipsPatch: res.ipsPatch,
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
      romWarnings.classList.add('hidden');
    } else if (loadedKind === 'nx' && nxAnalysis?.readyToPatch) {
      const res = patchSwitchNso(nxAnalysis, clamped);
      currentPatch = {
        kind: 'nx',
        ipsPatch: res.ips32Patch,
        pchtxt: res.pchtxt,
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
      romWarnings.classList.add('hidden');
    }
  } catch (err) {
    romWarnings.textContent = err instanceof Error ? err.message : String(err);
    romWarnings.classList.remove('hidden');
  }

  applyReadyPatchUi(currentPatch);
}

function applyReadyPatchUi(patch: ActivePatch | null) {
  if (patch) {
    renderPatchViews(patch);
    readyBanner.classList.remove('hidden');
    if (patch.kind === 'nx') {
      const bid = nxAnalysis?.header.buildId ?? 'BUILD_ID';
      btnExportRom.textContent = `Télécharger ${bid.slice(0, 16)}….ips (IPS32 · Switch)`;
      btnExportRom.disabled = false;
      btnExportIps.textContent = 'Exporter en .pchtxt (IPSwitch / Ryujinx / Eden)';
      btnExportIps.disabled = !patch.pchtxt;
      installGuideBody.textContent = `Atmosphère : copier dans /atmosphere/exefs_patches/ShinyForge/${bid}.ips. Ryujinx / Eden : clic droit → Dossier des mods → ShinyForge/exefs/${bid}.ips (ou .pchtxt). Voir l'onglet Guide Switch.`;
    } else if (patch.kind === 'ctr') {
      const tid = ctrAnalysis?.info.titleId ? ctrAnalysis.info.titleId.toUpperCase() : 'TITLE_ID';
      btnExportRom.textContent = 'Télécharger code.ips (Azahar / Citra / Luma3DS)';
      btnExportRom.disabled = false;
      btnExportIps.textContent = 'Télécharger ZIP prêt-à-extraire (SD Luma / Azahar)';
      btnExportIps.disabled = !patch.ipsPatch;
      installGuideBody.textContent = `Azahar / Citra : clic droit sur le jeu → Ouvrir le dossier des mods → placer code.ips dans load/mods/${tid}/code.ips. Sur 3DS (Luma3DS) : copier dans /luma/titles/${tid}/code.ips avec "Enable game patching" activé (ou décompresser le ZIP à la racine de la carte SD).`;
    } else if (patch.kind === 'nds') {
      btnExportRom.textContent = 'Télécharger la ROM patchée (.nds)';
      btnExportRom.disabled = false;
      btnExportIps.textContent = 'Exporter uniquement le patch (.ips)';
      btnExportIps.disabled = true;
      installGuideBody.textContent =
        'melonDS / DeSmuME / Delta / TWiLight Menu++ : ouvrir directement la ROM .nds téléchargée (compatible avec ta sauvegarde .sav existante).';
    } else {
      const ext = patch.kind === 'gb1' ? 'gb' : patch.kind;
      btnExportRom.textContent = `Télécharger la ROM patchée (.${ext})`;
      btnExportRom.disabled = false;
      if (patch.ipsPatch) {
        btnExportIps.textContent = 'Exporter uniquement le patch (.ips)';
        btnExportIps.disabled = false;
      } else if (patch.supportsBps) {
        btnExportIps.textContent = 'Exporter uniquement le patch (.bps · >16 Mo)';
        btnExportIps.disabled = false;
      } else {
        btnExportIps.textContent = 'Exporter uniquement le patch (.ips)';
        btnExportIps.disabled = true;
      }
      installGuideBody.textContent =
        patch.kind === 'gb1' || patch.kind === 'gbc'
          ? 'SameBoy / mGBA / BGB / Delta : ouvrir la ROM .gb/.gbc patchée, ou appliquer le .ips sur ta ROM originale avec Flips / Lunar IPS.'
          : 'mGBA / VBA-M / Delta / flashcart : ouvrir la ROM .gba patchée, ou appliquer le .ips / .bps sur ta ROM originale avec Flips.';
    }
    installGuide.classList.remove('hidden');
  } else {
    ipsSize.textContent = '—';
    readyBanner.classList.add('hidden');
    installGuide.classList.add('hidden');
    btnExportRom.disabled = true;
    btnExportIps.disabled = true;
  }
}

function renderPatchViews(patch: ActivePatch) {
  setAppState({ phase: 'patched', kind: patch.kind, fileName: loadedName });
  ipsSize.textContent = patch.ipsPatch
    ? `${patch.ipsPatch.length} o`
    : patch.supportsBps
      ? 'BPS (>16 Mo)'
      : 'N/A (>16 Mo)';
  tabBtnAsm.textContent = PLATFORM_CATALOG[patch.kind].asmTabLabel;
  syncSheetPanels();
  renderAsmTable(asmBody, patch.stub.lines);
  renderHexDiff(diffBody, patch.hunks, 30);
}

async function handleFile(file: File) {
  setAppState({ phase: 'analyzing', fileName: file.name });
  loadedFile = file;
  loadedName = file.name;
  loadedBytes = null;
  loadedNdsHeader = null;
  gbaAnalysis = null;
  gbaRandoTables = null;
  gb1Header = null;
  gbRandoTables = null;
  gbcAnalysis = null;
  ndsAnalysis = null;
  ndsRandoIndex = null;
  ctrAnalysis = null;
  nxAnalysis = null;
  romWarnings.classList.add('hidden');
  romWarnings.textContent = '';
  renderDiagnostic(null);

  try {
    if (/\.(nsp|xci|nsz|xcz)$/i.test(file.name)) {
      throw new Error(
        'Fichier Switch chiffré (.nsp/.xci) non pris en charge directement : extrais le dossier ExeFS (Ryujinx / Eden : clic droit → Extract Data → ExeFS ; Switch : nxdumptool) puis dépose uniquement le fichier exefs/main (voir Guide Switch).'
      );
    }
    if (/\.npdm$/i.test(file.name)) {
      throw new Error(
        'main.npdm est un fichier de métadonnées : dépose uniquement le fichier « main » (sans extension) situé dans le même dossier exefs/ (voir Guide Switch).'
      );
    }

    // Peek first 4 bytes to detect Switch NSO0 (`exefs/main` without extension or `.nso`)
    const magicPeek = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const looksLikeNso =
      (magicPeek.length === 4 &&
        magicPeek[0] === 0x4e &&
        magicPeek[1] === 0x53 &&
        magicPeek[2] === 0x4f &&
        magicPeek[3] === 0x30) ||
      /\.nso$/i.test(file.name) ||
      /^main$/i.test(file.name);

    if (looksLikeNso) {
      loadedKind = 'nx';
      if (file.size > MAX_NSO_FILE_BYTES) {
        throw new Error(`Fichier NSO Switch trop volumineux (${fmtSize(file.size)} > 96 Mo).`);
      }
      const nsoBytes = new Uint8Array(await file.arrayBuffer());
      if (!isNsoBuffer(nsoBytes)) {
        throw new Error('Fichier NSO Switch invalide (en-tête NSO0 introuvable).');
      }
      // Compute SHA-256 only if needed later; transfer buffer zero-copy to Worker (-50% peak RAM)
      const diagHashPromise = computeSha256Hex(nsoBytes.subarray(0, Math.min(nsoBytes.length, 0x4000)));
      try {
        setWorkerProgress(10, 'Décompression LZ4 & scan AArch64…');
        nxAnalysis = await runInWorker(
          { op: 'analyze-nx', nsoBytes },
          { transfer: [nsoBytes.buffer], byteSize: nsoBytes.length }
        );
      } catch (err) {
        if (!shouldFallbackToMainThread(err)) throw err;
        // Re-read only when Worker API is unavailable since transferred buffer is detached
        const fallbackBytes = new Uint8Array(await file.arrayBuffer());
        nxAnalysis = analyzeSwitchNso(fallbackBytes);
      } finally {
        setWorkerProgress(null);
      }
      loadedBytes = null;
      const { header, isRareColorOffset, sites, textSize, warnings } = nxAnalysis;
      guideNxPath.textContent = `/atmosphere/exefs_patches/ShinyForge/${header.buildId}.ips`;
      renderMetaRows([
        { label: 'Console', value: 'G8–G9 · Nintendo Switch 1' },
        { label: 'Binaire', value: `NSO0 .text (${fmtSize(textSize)} · ${header.textCompressed ? 'LZ4' : 'brut'})` },
        { label: 'Build ID', value: header.buildId, isCode: true },
        { label: 'Patch IPS32', value: `${header.buildId}.ips`, isCode: true },
      ]);
      addrRandom.textContent = isRareColorOffset !== null ? `IsRare ${fmtHexAddr(isRareColorOffset)}` : '—';
      addrHook.textContent = sites.length > 0 ? `${sites.length} boucle(s)` : 'Non trouvé';
      addrFree.textContent = 'En place (IPS32)';
      renderWarnings(warnings);
      if (!nxAnalysis.readyToPatch) {
        renderDiagnostic(buildNxDiagnostic(nxAnalysis, await diagHashPromise));
      }
    } else if (/\.(3ds|bin)$/i.test(file.name)) {
      loadedKind = 'ctr';
      let info: CtrContainerInfo;
      let codeDec: Uint8Array;
      if (/\.3ds$/i.test(file.name)) {
        info = await parse3dsHeaderFromSlices(
          async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
          file.size
        );
        if (info.encrypted) {
          codeDec = new Uint8Array(0);
        } else {
          const codeRaw = new Uint8Array(
            await file.slice(info.codeOffsetInFile, info.codeOffsetInFile + info.codeSizeInFile).arrayBuffer()
          );
          codeDec = decompress3dsCodeIfNeeded(codeRaw, info.codeCompressed);
        }
      } else {
        if (file.size > MAX_3DS_CODE_BYTES) {
          throw new Error(`Fichier code.bin trop volumineux (${fmtSize(file.size)} > 32 Mo).`);
        }
        const raw = new Uint8Array(await file.arrayBuffer());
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
          fileSize: file.size,
        };
        codeDec = auto.data;
      }
      loadedBytes = codeDec;
      ctrAnalysis = analyze3dsCode(info, codeDec);

      const { isRareColorOffset, sites, warnings } = ctrAnalysis;
      const tid = info.titleId ? info.titleId.toUpperCase() : 'TITLE_ID';
      guideLumaPath.textContent = `/luma/titles/${tid}/code.ips`;
      renderMetaRows([
        { label: 'Console', value: `G${info.gen ?? '6/7'} · Nintendo 3DS` },
        { label: 'Jeu détecté', value: info.gameName ?? info.productCode ?? 'code.bin' },
        { label: 'Title ID', value: tid, isCode: true },
        { label: 'Dossier mod', value: `load/mods/${tid}/code.ips`, isCode: true },
      ]);
      addrRandom.textContent = isRareColorOffset !== null ? `IsRare ${fmtHexAddr(isRareColorOffset)}` : '—';
      addrHook.textContent = sites.length > 0 ? `${sites.length} boucle(s)` : 'Non trouvé';
      addrFree.textContent = 'En place (code.ips)';
      renderWarnings(warnings);
      if (!ctrAnalysis.readyToPatch) {
        renderDiagnostic(buildCtrDiagnostic(ctrAnalysis, await computeSha256Hex(codeDec)));
      }
    } else if (/\.nds$/i.test(file.name)) {
      loadedKind = 'nds';
      const hdrBuf = new Uint8Array(await file.slice(0, 0x200).arrayBuffer());
      const header = parseNdsHeader(hdrBuf, file.size);
      if (header.arm9Size > MAX_NDS_ARM9_BYTES) {
        throw new Error(`Binaire ARM9 NDS trop volumineux (${fmtSize(header.arm9Size)} > 16 Mo).`);
      }
      const arm9Buf = new Uint8Array(
        await file.slice(header.arm9Offset, header.arm9Offset + header.arm9Size).arrayBuffer()
      );
      loadedNdsHeader = hdrBuf;
      loadedBytes = arm9Buf;
      try {
        setWorkerProgress(10, 'Analyse ARM9 & décompression BLZ…');
        ndsAnalysis = await runInWorker(
          { op: 'analyze-nds', header, arm9Raw: arm9Buf },
          { byteSize: arm9Buf.length }
        );
      } catch (err) {
        if (!shouldFallbackToMainThread(err)) throw err;
        ndsAnalysis = analyzeNdsArm9(header, arm9Buf);
      } finally {
        setWorkerProgress(null);
      }
      const readNdsSlice = async (start: number, end: number) =>
        new Uint8Array(await file.slice(start, end).arrayBuffer());
      const [overlayTable, randoIdx] = await Promise.all([
        loadNdsOverlayTableFromSlices(hdrBuf, file.size, readNdsSlice),
        indexNdsRandomizerNarcs(hdrBuf, header.gameCode, file.size, readNdsSlice),
      ]);
      ndsRandoIndex = randoIdx;
      const overlayCount = overlayTable?.entries.length ?? 0;

      const { arm9Compressed, isShinyOffset, officialHook, rerollSites, pluginMatch, warnings } = ndsAnalysis;
      const metaRows = [
        { label: 'Console', value: `G${header.gen ?? '4/5'} · Nintendo DS` },
        { label: 'Jeu détecté', value: header.gameName ?? header.title },
        { label: 'ARM9', value: `${arm9Compressed ? 'BLZ compressé' : 'Non compressé'} (${fmtSize(header.arm9Size)})` },
        { label: 'Taille ROM', value: fmtSize(header.sizeBytes) },
      ];
      if (pluginMatch) metaRows.push({ label: 'Plugin', value: pluginMatch.pluginName });
      if (overlayCount > 0) metaRows.push({ label: 'Overlays Y9', value: `${overlayCount} indexé(s)` });
      renderMetaRows(metaRows);
      addrRandom.textContent = officialHook
        ? fmtHexAddr(officialHook.rngAddr, 8)
        : isShinyOffset !== null
          ? `isShiny ${fmtHexAddr(isShinyOffset)}`
          : '—';
      addrHook.textContent = officialHook
        ? fmtHexAddr(officialHook.hookDecompOffset)
        : rerollSites.length > 0
          ? `${rerollSites.length} compteurs`
          : 'Non trouvé';
      addrFree.textContent = officialHook
        ? `${fmtHexAddr(officialHook.caveDecompOffset)} (${officialHook.caveSize} o)`
        : 'En place (BLZ)';

      renderWarnings(warnings);
      if (!ndsAnalysis.readyToPatch) {
        renderDiagnostic(buildNdsDiagnostic(ndsAnalysis, overlayCount, await computeSha256Hex(arm9Buf)));
      }
    } else {
      if (file.size > MAX_GB_GBA_BYTES) {
        throw new Error(`Fichier trop volumineux pour une ROM GBC/GBA (${fmtSize(file.size)} > 32 Mo).`);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      loadedBytes = bytes;
      const isGbOrGbc =
        (bytes.length >= 0x150 && bytes[0x0104] === 0xce && bytes[0x0105] === 0xed) ||
        /\.gbc?$|\.gb$/i.test(file.name);
      const detectedGb1 = isGbOrGbc ? detectGbGen1Header(bytes) : null;
      loadedKind = detectedGb1 ? 'gb1' : isGbOrGbc ? 'gbc' : 'gba';

      if (loadedKind === 'gb1' && detectedGb1) {
        gb1Header = detectedGb1;
        gbRandoTables = scanGbGen1Tables(bytes);
        if (matchRandomizerPreset(readRandomizerConfig()) === 'off') {
          applyRandomizerPresetToUi('qol');
        }
        renderMetaRows([
          { label: 'Console', value: 'G1 · Game Boy (Randomiseur & QoL)' },
          { label: 'Jeu détecté', value: detectedGb1.gameName },
          { label: 'Tables G1', value: `${gbRandoTables.tradeEvoOffsets.length} évo(s) · ${gbRandoTables.wildBlockOffsets.length} zone(s)` },
          { label: 'Taille', value: fmtSize(detectedGb1.sizeBytes) },
        ]);
        addrRandom.textContent = 'N/A (G1)';
        addrHook.textContent = `${gbRandoTables.wildBlockOffsets.length} zones`;
        addrFree.textContent = 'En place';
        renderWarnings([]);
      } else if (loadedKind === 'gbc') {
        gbcAnalysis = analyzeGbcRom(bytes);
        gbRandoTables = scanGbcGen2Tables(bytes);
        const { header, randomCpuAddr, sites, warnings } = gbcAnalysis;
        renderMetaRows([
          { label: 'Console', value: 'G2 · Game Boy Color' },
          { label: 'Jeu détecté', value: header.gameName ?? header.title },
          { label: 'Sites DVs', value: `${sites.length} hook(s)` },
          { label: 'Taille', value: fmtSize(header.sizeBytes) },
        ]);
        addrRandom.textContent =
          randomCpuAddr !== null ? `$${randomCpuAddr.toString(16).toUpperCase().padStart(4, '0')}` : 'Non trouvé';
        addrHook.textContent = sites.length > 0 ? fmtHexAddr(sites[0].offset) : 'Non trouvé';
        addrFree.textContent = sites.length > 0 ? fmtHexAddr(sites[0].freeSpaceOffset) : 'Non trouvé';
        renderWarnings(warnings);
        if (!gbcAnalysis.readyToPatch) {
          renderDiagnostic(buildGbcDiagnostic(gbcAnalysis, await computeSha256Hex(bytes)));
        }
      } else {
        gbaAnalysis = analyzeGbaRom(bytes);
        gbaRandoTables = scanGbaRandomizerTables(bytes, gbaAnalysis.header.gameCode);
        const { header, randomOffset, hookOffset, freeSpaceOffset, pluginMatch, warnings } = gbaAnalysis;
        const metaRows = [
          { label: 'Console', value: 'G3 · Game Boy Advance' },
          { label: 'Jeu détecté', value: header.gameName ?? header.title },
          { label: 'Game Code', value: `${header.gameCode} · ${header.region} (v1.${header.version})` },
          { label: 'Taille', value: fmtSize(header.sizeBytes) },
        ];
        if (pluginMatch) metaRows.push({ label: 'Plugin', value: pluginMatch.pluginName });
        renderMetaRows(metaRows);
        addrRandom.textContent = fmtHexAddr(randomOffset);
        addrHook.textContent = fmtHexAddr(hookOffset);
        addrFree.textContent = fmtHexAddr(freeSpaceOffset);
        renderWarnings(warnings);
        if (!gbaAnalysis.readyToPatch) {
          renderDiagnostic(buildGbaDiagnostic(gbaAnalysis, await computeSha256Hex(bytes)));
        }
      }
    }
  } catch (err) {
    romMeta.classList.add('hidden');
    romWarnings.textContent = err instanceof Error ? err.message : String(err);
    romWarnings.classList.remove('hidden');
    addrRandom.textContent = '—';
    addrHook.textContent = '—';
    addrFree.textContent = '—';
    inspectorEmpty.classList.remove('hidden');
    tabAsm.classList.add('hidden');
    tabDiff.classList.add('hidden');
  }

  updateRatePreview();
}

let currentLocale: Locale = detectInitialLocale(safeStorage.get('shinyforge-lang'));

function applyLocale(locale: Locale) {
  currentLocale = locale;
  document.documentElement.lang = locale;
  btnLang.textContent = t(locale, 'lang.switch');
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as I18nKey | undefined;
    if (key) el.textContent = t(locale, key);
  });
  const isDark = document.documentElement.dataset.theme === 'dark';
  btnTheme.textContent = t(locale, isDark ? 'theme.toLight' : 'theme.toDark');
  safeStorage.set('shinyforge-lang', locale);
}

function applyTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  btnTheme.textContent = t(currentLocale, dark ? 'theme.toLight' : 'theme.toDark');
  btnTheme.setAttribute('aria-pressed', String(dark));
  safeStorage.set('shinyforge-theme', dark ? 'dark' : 'light');
}

const savedTheme = safeStorage.get('shinyforge-theme');
const initialDark =
  savedTheme !== null
    ? savedTheme === 'dark'
    : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
applyTheme(initialDark);
applyLocale(currentLocale);

btnLang.addEventListener('click', () => {
  applyLocale(currentLocale === 'fr' ? 'en' : 'fr');
});

btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark');
});

btnCopyDiag.addEventListener('click', async () => {
  if (!currentDiagnostic) return;
  const md = formatDiagnosticMarkdown(currentDiagnostic);
  try {
    await navigator.clipboard.writeText(md);
    btnCopyDiag.textContent = 'Rapport copié ✓';
  } catch {
    btnCopyDiag.textContent = 'Copie bloquée par le navigateur';
  }
});

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  const file = e.dataTransfer?.files[0];
  if (file) void handleFile(file);
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void handleFile(file);
});

document.querySelectorAll<HTMLButtonElement>('.shiny-preset').forEach((btn) => {
  btn.addEventListener('click', () => {
    const rawTag = btn.dataset.denom;
    if (rawTag === 'custom') {
      denomInput.focus();
      denomInput.select();
      return;
    }
    const maxDenom = loadedKind === 'ctr' || loadedKind === 'nx' ? 4096 : 8192;
    denomInput.value = rawTag === 'vanilla' ? String(maxDenom) : (rawTag ?? '100');
    updateRatePreview();
  });
});

document.querySelectorAll<HTMLButtonElement>('.profile-btn').forEach((btn) => {
  const id = btn.dataset.profile as QuickProfileId | undefined;
  const profile = QUICK_PROFILES.find((p) => p.id === id);
  if (!profile) return;
  const preview = () => {
    profileDesc.textContent = `${profile.label} : ${profile.description}`;
  };
  const restore = () => {
    profileDesc.textContent = getDefaultProfileDescription();
  };
  btn.addEventListener('mouseenter', preview);
  btn.addEventListener('focus', preview);
  btn.addEventListener('mouseleave', restore);
  btn.addEventListener('blur', restore);
  btn.addEventListener('click', () => {
    const maxDenom = loadedKind === 'ctr' || loadedKind === 'nx' ? 4096 : 8192;
    denomInput.value = profile.denom === 'vanilla' ? String(maxDenom) : String(profile.denom);
    applyRandomizerPresetToUi(profile.randoPreset);
    updateRatePreview();
  });
});

btnCopyCfg.addEventListener('click', async () => {
  const denom = Math.max(1, Math.min(8192, Math.round(Number(denomInput.value) || 100)));
  const code = encodeSettingsString(denom, readRandomizerConfig());
  const shareUrl = `${window.location.origin}${window.location.pathname}#cfg=${encodeURIComponent(code)}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    btnCopyCfg.textContent = 'Lien config copié ✓';
    setTimeout(() => {
      btnCopyCfg.textContent = 'Copier code config';
    }, 2000);
  } catch {
    profileDesc.textContent = `Code config : ${code}`;
  }
});

function applyImportedSettings(raw: string): { denom: number; seed: string } {
  const trimmed = raw.trim();
  const hashIdx = trimmed.indexOf('#cfg=');
  const code = hashIdx >= 0 ? decodeURIComponent(trimmed.slice(hashIdx + 5)) : trimmed;
  const { denom, config } = decodeSettingsString(code);
  denomInput.value = String(denom);
  randoSeedInput.value = config.seed;
  chkRandoTradeEvo.checked = config.removeTradeEvos;
  numRandoCatch.value = String(config.minCatchRate);
  selRandoStarters.value = config.starters;
  selRandoWilds.value = config.wilds;
  chkRandoNoLeg.checked = config.noLegendariesInWilds;
  selRandoTrainers.value = config.trainers;
  numRandoBoost.value = String(config.trainerLevelBoostPct);
  chkRandoAbilities.checked = config.randomizeAbilities;
  chkRandoStats.checked = config.shuffleBaseStats;
  chkRandoTypes.checked = config.randomizeTypes;
  chkRandoEvos.checked = config.randomizeEvolutions;
  updateRatePreview();
  return { denom, seed: config.seed };
}

btnImportCfg.addEventListener('click', () => {
  const input = window.prompt('Colle un code ou lien ShinyForge (ex. SF4:v1:100:nuzlocke:SHINY-2026) :');
  if (!input) return;
  try {
    const { denom, seed } = applyImportedSettings(input);
    profileDesc.textContent = `Config importée ✓ (seed ${seed}, taux 1/${denom}).`;
  } catch (err) {
    profileDesc.textContent = err instanceof Error ? err.message : String(err);
  }
});

document.querySelectorAll<HTMLButtonElement>('.rando-preset').forEach((btn) => {
  const id = btn.dataset.randoPreset as RandomizerPresetId | undefined;
  if (!id) return;
  const preview = () => {
    randoPresetDesc.textContent = RANDO_PRESET_DESCRIPTIONS[id];
  };
  const restore = () => {
    randoPresetDesc.textContent = RANDO_PRESET_DESCRIPTIONS[matchRandomizerPreset(readRandomizerConfig())];
  };
  btn.addEventListener('mouseenter', preview);
  btn.addEventListener('focus', preview);
  btn.addEventListener('mouseleave', restore);
  btn.addEventListener('blur', restore);
  btn.addEventListener('click', () => {
    if (id === 'custom') {
      (document.getElementById('rando-details') as HTMLDetailsElement | null)?.setAttribute('open', '');
      return;
    }
    applyRandomizerPresetToUi(id);
    updateRatePreview();
  });
});

btnRandoSeed.addEventListener('click', () => {
  randoSeedInput.value = generateRandomSeedString();
  updateRatePreview();
});

for (const el of [
  randoSeedInput,
  chkRandoTradeEvo,
  selRandoStarters,
  selRandoWilds,
  chkRandoNoLeg,
  selRandoTrainers,
  numRandoBoost,
  numRandoCatch,
  chkRandoAbilities,
  chkRandoStats,
  chkRandoTypes,
  chkRandoEvos,
]) {
  el.addEventListener('change', () => updateRatePreview());
}

btnExportSpoiler.addEventListener('click', () => {
  if (!currentPatch?.spoilerLog) return;
  const base = loadedName.replace(/\.(gba|gbc|gb|nds)$/i, '') || 'ShinyForge';
  triggerDownloadBlob(
    new Blob([currentPatch.spoilerLog], { type: 'text/plain;charset=utf-8' }),
    `${base}_spoiler_${readRandomizerConfig().seed}.txt`
  );
});

let denomTimer: ReturnType<typeof setTimeout> | null = null;
denomInput.addEventListener('input', () => {
  if (denomTimer !== null) clearTimeout(denomTimer);
  denomTimer = setTimeout(updateRatePreview, 180);
});

chkUnlockLocks.addEventListener('change', () => updateRatePreview());
chkSrcWild.addEventListener('change', () => updateRatePreview());
chkSrcStatic.addEventListener('change', () => updateRatePreview());
chkSrcEgg.addEventListener('change', () => updateRatePreview());

const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab'));
const activateTab = (tab: HTMLButtonElement) => {
  const next = tab.dataset.tab;
  activeTab =
    next === 'diff'
      ? 'diff'
      : next === 'guide'
        ? 'guide'
        : next === 'guide-nx'
          ? 'guide-nx'
          : 'asm';
  tabButtons.forEach((t) => {
    const isAct = t === tab;
    t.classList.toggle('is-active', isAct);
    t.setAttribute('aria-selected', String(isAct));
  });
  if (currentPatch && activeTab !== 'guide' && activeTab !== 'guide-nx') renderPatchViews(currentPatch);
  else syncSheetPanels();
};

tabButtons.forEach((tab, idx) => {
  tab.addEventListener('click', () => activateTab(tab));
  tab.addEventListener('keydown', (e) => {
    let targetIdx = -1;
    if (e.key === 'ArrowRight') targetIdx = (idx + 1) % tabButtons.length;
    else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
    else if (e.key === 'Home') targetIdx = 0;
    else if (e.key === 'End') targetIdx = tabButtons.length - 1;
    if (targetIdx >= 0) {
      e.preventDefault();
      tabButtons[targetIdx].focus();
      activateTab(tabButtons[targetIdx]);
    }
  });
});

btnExportRom.addEventListener('click', () => {
  if (!currentPatch) return;
  const base = loadedName.replace(/\.(gba|gbc|gb|nds)$/i, '');
  const tag = Math.round(currentPatch.targetDenominator);
  const ext = currentPatch.kind === 'gb1' ? 'gb' : currentPatch.kind;
  const outName =
    currentPatch.kind === 'gb1'
      ? `${base} [Randomizer ${readRandomizerConfig().seed}].gb`
      : `${base} [Shiny 1-${tag} Legal].${ext}`;
  if (currentPatch.kind === 'nx' && currentPatch.ipsPatch && nxAnalysis) {
    triggerDownloadBlob(
      new Blob([currentPatch.ipsPatch.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      `${nxAnalysis.header.buildId}.ips`
    );
  } else if (currentPatch.kind === 'ctr' && currentPatch.ipsPatch) {
    triggerDownloadBlob(
      new Blob([currentPatch.ipsPatch.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      'code.ips'
    );
  } else if (currentPatch.kind === 'nds' && loadedFile) {
    triggerDownloadBlob(buildStreamingNdsBlob(loadedFile, currentPatch.hunks), outName);
  } else if (currentPatch.patchedBytes) {
    triggerDownloadBlob(
      new Blob([currentPatch.patchedBytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      outName
    );
  }
});

btnExportIps.addEventListener('click', () => {
  if (!currentPatch) return;
  if (currentPatch.kind === 'ctr' && currentPatch.ipsPatch) {
    const tid = ctrAnalysis?.info.titleId ? ctrAnalysis.info.titleId.toUpperCase() : 'TITLE_ID';
    const readme = new TextEncoder().encode(
      `ShinyForge — Patch 3DS (1/${Math.round(currentPatch.targetDenominator)})\n` +
        `Luma3DS (carte SD) : extraire luma/titles/${tid}/code.ips à la racine de la SD et activer "Enable game patching".\n` +
        `Azahar / Citra : copier code.ips dans le dossier mods du jeu (load/mods/${tid}/code.ips).\n`
    );
    const zip = buildStoredZip([
      { path: `luma/titles/${tid}/code.ips`, data: currentPatch.ipsPatch },
      { path: `load/mods/${tid}/code.ips`, data: currentPatch.ipsPatch },
      { path: 'README_SHINYFORGE.txt', data: readme },
    ]);
    triggerDownloadBlob(
      new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }),
      `ShinyForge_3DS_${tid}_1-${Math.round(currentPatch.targetDenominator)}.zip`
    );
    return;
  }
  if (currentPatch.kind === 'nx' && currentPatch.pchtxt && nxAnalysis) {
    triggerDownloadBlob(
      new Blob([currentPatch.pchtxt], { type: 'text/plain;charset=utf-8' }),
      `${nxAnalysis.header.buildId}.pchtxt`
    );
    return;
  }
  const base = loadedName.replace(/\.(gba|gbc|gb|nds)$/i, '');
  const tag = Math.round(currentPatch.targetDenominator);
  if (currentPatch.ipsPatch) {
    triggerDownloadBlob(
      new Blob([currentPatch.ipsPatch.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      `${base}_shiny_1-${tag}.ips`
    );
  } else if (currentPatch.supportsBps && loadedBytes && currentPatch.patchedBytes) {
    const bps = encodeBpsPatch(loadedBytes, currentPatch.patchedBytes, currentPatch.hunks);
    triggerDownloadBlob(
      new Blob([bps.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      `${base}_shiny_1-${tag}.bps`
    );
  }
});

const savedDenom = Number(safeStorage.get('shinyforge-denom'));
if (Number.isFinite(savedDenom) && savedDenom >= 1 && savedDenom <= 8192) {
  denomInput.value = String(Math.round(savedDenom));
}

if (window.location.hash.startsWith('#cfg=')) {
  try {
    const { denom, seed } = applyImportedSettings(window.location.hash);
    profileDesc.textContent = `Lien partagé chargé ✓ (seed ${seed}, taux 1/${denom}).`;
  } catch {
    updateRatePreview();
  }
} else {
  updateRatePreview();
}

// Register offline-first PWA service worker over HTTPS (silently ignored if unavailable)
if (window.location.protocol === 'https:' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

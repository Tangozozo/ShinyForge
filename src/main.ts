import './style.css';
import { computeGbcShinyThreshold } from './core/asm/sm83.ts';
import type { AssembledStub } from './core/asm/thumb.ts';
import { encodeBpsPatch } from './core/bps.ts';
import {
  analyzeGbOrGbaBuffer,
  detectRomFileBucket,
  loadAndAnalyzeCtrFile,
  MAX_GB_GBA_BYTES,
  MAX_NDS_ARM9_BYTES,
} from './app/rom-loader.ts';
import { buildCompatMetaRow } from './core/compat-db.ts';
import {
  encodeArmImm12,
  patch3dsCode,
  type CtrAnalysis,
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
import { patchGbaRom, type GbaAnalysis } from './core/gba/patcher.ts';
import { patchGbcRom, type GbcAnalysis } from './core/gbc/patcher.ts';
import { encodeIpsPatch, type PatchHunk } from './core/ips.ts';
import { computeHuntStats, computeRerollPlan } from './core/math.ts';
import {
  buildFangameShinyMod,
  FANGAME_CATALOG,
  FANGAME_SHINY_SPACE,
  type FangameId,
} from './core/fangame.ts';
import { buildStreamingNdsBlob } from './core/nds/streaming.ts';
import { safeStorage } from './core/storage.ts';
import { detectInitialLocale, t, type I18nKey, type Locale } from './i18n/catalog.ts';
import type { AppState, PlatformKind } from './platforms/types.ts';
import {
  applyImportedSettingsToUi,
  applyRandomizerPresetToUi as applyPresetToPanel,
  ConfigHistory,
  readRandomizerConfigFromUi,
  resetConfigPanelToDefaults,
  resolveActiveQuickProfile,
  type ConfigPanelElements,
} from './ui/config-panel.ts';
import { build3dsSdBundleZip, sanitizeFilenamePart } from './ui/export-helpers.ts';
import { renderAsmTable, renderHexDiff, renderMetaList, renderWarningList } from './ui/inspector.ts';
import { loadNdsOverlayTableFromSlices } from './core/nds/overlays.ts';
import {
  analyzeNdsArm9,
  parseNdsHeader,
  patchNdsArm9,
  type NdsAnalysis,
} from './core/nds/patcher.ts';
import { isNsoBuffer, MAX_NSO_FILE_BYTES, verifyNsoBufferTextHash } from './core/nx/nso.ts';
import { analyzeSwitchNso, patchSwitchNso, type NxAnalysis } from './core/nx/patcher.ts';
import {
  applyGbRandomizer,
  type GbGen1Header,
  type GbRandomizerTables,
} from './core/randomizer/gb.ts';
import {
  applyGbaRandomizer,
  type GbaRandomizerTables,
} from './core/randomizer/gba.ts';
import {
  applyNdsRandomizerFromSlices,
  indexNdsRandomizerNarcs,
  type NdsRandomizerIndex,
} from './core/randomizer/nds.ts';
import { generateRandomSeedString } from './core/randomizer/rng.ts';
import {
  encodeSettingsString,
  isRandomizerActive,
  matchRandomizerPreset,
  QUICK_PROFILES,
  type QuickProfileId,
  type RandomizerConfig,
  type RandomizerPresetId,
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
const genNav = document.querySelector<HTMLElement>('.gen-nav');
const modeTablist = $<HTMLDivElement>('mode-tablist');
const panelRoms = $<HTMLDivElement>('panel-roms');
const panelFangame = $<HTMLDivElement>('panel-fangame');
const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'));
const fangameSelector = $<HTMLDivElement>('fangame-selector');
const fangameEngine = $<HTMLSpanElement>('fangame-engine');
const fangameDenomInput = $<HTMLInputElement>('fangame-denom');
const fangamePreview = $<HTMLParagraphElement>('fangame-preview');
const btnFangameDownload = $<HTMLButtonElement>('btn-fangame-download');
const fangameInstallNote = $<HTMLParagraphElement>('fangame-install-note');
const fangameWarnNote = $<HTMLParagraphElement>('fangame-warn-note');
const fangameButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.fangame-btn'));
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
const btnUndoCfg = $<HTMLButtonElement>('btn-undo-cfg');
const btnRedoCfg = $<HTMLButtonElement>('btn-redo-cfg');
const btnResetCfg = $<HTMLButtonElement>('btn-reset-cfg');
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
let loadedSourceSha256: string | null = null;
let loadedInternalHashNote: string | null = null;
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
type AppMode = 'roms' | 'fangame';
let activeMode: AppMode = 'roms';
let activeFangame: FangameId = 'rejuvenation';

// Resilient Web Worker client with adaptive timeout, progress watchdog, AbortSignal & safe error classification
const workerClient = createWorkerClient(
  () => new Worker(new URL('./workers/patch.worker.ts', import.meta.url), { type: 'module' })
);
let currentLocale: Locale = detectInitialLocale(safeStorage.get('shinyforge-lang-manual'));
let fileLoadSeq = 0;
let patchRenderSeq = 0;
let activePatchAbort: AbortController | null = null;

const tr = (key: I18nKey): string => t(currentLocale, key);

const fmtDecimal = (n: number, digits: number): string =>
  currentLocale === 'en' ? n.toFixed(digits) : n.toFixed(digits).replace('.', ',');

const PROFILE_KEYS: Record<QuickProfileId, { label: I18nKey; desc: I18nKey }> = {
  shasse: { label: 'profiles.shasse', desc: 'profiles.shasseDesc' },
  'vanilla-plus': { label: 'profiles.vanillaPlus', desc: 'profiles.vanillaPlusDesc' },
  nuzlocke: { label: 'profiles.nuzlocke', desc: 'profiles.nuzlockeDesc' },
  chaos: { label: 'profiles.chaos', desc: 'profiles.chaosDesc' },
  ironmon: { label: 'profiles.ironmon', desc: 'profiles.ironmonDesc' },
};

const RANDO_DESC_KEYS: Record<RandomizerPresetId, I18nKey> = {
  off: 'rando.descOff',
  qol: 'rando.descQol',
  nuzlocke: 'rando.descNuzlocke',
  chaos: 'rando.descChaos',
  ironmon: 'rando.descIronmon',
  custom: 'rando.descCustom',
};

const THRESHOLD_KEYS: Record<PlatformKind, I18nKey> = {
  gb1: 'shiny.thresholdGb1',
  gbc: 'shiny.thresholdGbc',
  gba: 'shiny.thresholdGba',
  nds: 'shiny.thresholdNds',
  ctr: 'shiny.thresholdCtr',
  nx: 'shiny.thresholdNx',
};

const ASM_TAB_KEYS: Record<PlatformKind, I18nKey> = {
  gb1: 'sheet.tabAsmGb1',
  gbc: 'sheet.tabAsmGbc',
  gba: 'sheet.tabAsmGba',
  nds: 'sheet.tabAsmNds',
  ctr: 'sheet.tabAsmCtr',
  nx: 'sheet.tabAsmNx',
};

function setGuidePaths(cls: 'guide-luma-path' | 'guide-nx-path', text: string) {
  document.querySelectorAll<HTMLElement>(`.${cls}`).forEach((el) => {
    el.textContent = text;
  });
}

function setWorkerProgress(percent: number | null, label = '') {
  if (percent === null) {
    workerProgressWrap.classList.add('hidden');
    workerProgress.value = 0;
    return;
  }
  workerProgress.value = Math.max(0, Math.min(100, percent));
  workerProgressLabel.textContent = label || tr('rom.processing');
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
  return n === null ? tr('meta.notFound') : `0x${n.toString(16).toUpperCase().padStart(pad, '0')}`;
}

function fmtSize(n: number): string {
  const mb = currentLocale === 'en' ? 'MB' : 'Mo';
  const kb = currentLocale === 'en' ? 'KB' : 'Ko';
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} ${mb}` : `${(n / 1024).toFixed(0)} ${kb}`;
}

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
  btnCopyDiag.textContent = tr('rom.copyDiag');
  romDiagnostic.classList.remove('hidden');
}

const configPanelEls: ConfigPanelElements = {
  denomInput,
  randoSeedInput,
  chkRandoTradeEvo,
  numRandoCatch,
  selRandoStarters,
  selRandoWilds,
  chkRandoNoLeg,
  selRandoTrainers,
  numRandoBoost,
  chkRandoAbilities,
  chkRandoStats,
  chkRandoTypes,
  chkRandoEvos,
};

function readRandomizerConfig(): RandomizerConfig {
  return readRandomizerConfigFromUi(configPanelEls);
}

function applyRandomizerPresetToUi(presetId: Exclude<RandomizerPresetId, 'custom'>) {
  applyPresetToPanel(configPanelEls, presetId);
}

const configHistory = new ConfigHistory(30);
let suppressHistoryRecord = false;

function syncHistoryButtons() {
  btnUndoCfg.disabled = !configHistory.canUndo();
  btnRedoCfg.disabled = !configHistory.canRedo();
}

let activeQuickProfile: QuickProfileId | null = null;

function getDefaultProfileDescription(): string {
  if (activeQuickProfile) {
    const keys = PROFILE_KEYS[activeQuickProfile];
    const sep = currentLocale === 'en' ? ': ' : ' : ';
    return `${tr(keys.label)}${sep}${tr(keys.desc)}`;
  }
  return tr('profiles.hint');
}

function syncQuickProfileButtons(clampedDenom: number, maxDenom: number, randoCfg: RandomizerConfig) {
  activeQuickProfile = resolveActiveQuickProfile(clampedDenom, maxDenom, randoCfg);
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
  randoPresetDesc.textContent = tr(RANDO_DESC_KEYS[active]);
}

function updateRatePreview() {
  const maxDenom = loadedKind === 'ctr' || loadedKind === 'nx' ? 4096 : 8192;
  denomInput.max = String(maxDenom);
  const raw = Number(denomInput.value);
  const clamped = Number.isFinite(raw) ? Math.max(1, Math.min(maxDenom, Math.round(raw))) : 100;
  const pctSuffix = currentLocale === 'en' ? '%' : ' %';

  if (loadedKind === 'gbc') {
    const rate = computeGbcShinyThreshold(clamped);
    actualRateEl.textContent = clamped === 1 ? '1 / 1' : `1 / ${fmtDecimal(rate.actualDenominator, 1)}`;
    rollCountEl.textContent =
      clamped === 1
        ? tr('shiny.directDvs')
        : currentLocale === 'en'
          ? `Threshold ${rate.threshold16}/65536`
          : `Seuil ${rate.threshold16}/65536`;
    actualPctEl.textContent =
      clamped === 1 ? `100${pctSuffix}` : `${fmtDecimal(rate.percent, 3)}${pctSuffix}`;
    const hs = computeHuntStats(clamped === 1 ? 1 : rate.actualProbability);
    huntStatsEl.textContent =
      clamped === 1 ? tr('shiny.oneEncounter') : `~${hs.p50} · ~${hs.p90} ${tr('shiny.encounters')}`;
  } else {
    const plan = computeRerollPlan(clamped, maxDenom);
    // For 3DS ARM11, reflect the exact rotated imm12 roll count written into code.ips
    const rolls = loadedKind === 'ctr' && clamped > 1 ? encodeArmImm12(plan.totalRolls).value : plan.totalRolls;
    const prob = clamped === 1 ? 1 : 1 - Math.pow(1 - 1 / maxDenom, rolls);
    actualRateEl.textContent = clamped === 1 ? '1 / 1' : `1 / ${fmtDecimal(1 / prob, 1)}`;
    rollCountEl.textContent = clamped === 1 ? tr('shiny.guaranteed') : `${rolls}`;
    actualPctEl.textContent =
      clamped === 1 ? `100${pctSuffix}` : `${fmtDecimal(prob * 100, 3)}${pctSuffix}`;
    const hs = computeHuntStats(prob);
    huntStatsEl.textContent =
      clamped === 1 ? tr('shiny.oneEncounter') : `~${hs.p50} · ~${hs.p90} ${tr('shiny.encounters')}`;
  }

  safeStorage.set('shinyforge-denom', String(clamped));

  // Keep threshold hint accurate for the currently loaded generation
  shinyThresholdHint.textContent = loadedFile
    ? tr(THRESHOLD_KEYS[loadedKind as PlatformKind])
    : tr('shiny.thresholdDefault');

  const notes: string[] = [];
  if (clamped === 1) {
    notes.push(
      loadedKind === 'ctr' || loadedKind === 'nx' ? tr('shiny.note1of1Modern') : tr('shiny.note1of1Retro')
    );
  }
  if (loadedKind === 'gba' && gbaAnalysis?.readyToPatch) {
    notes.push(tr('shiny.noteGba'));
  }
  if (loadedKind === 'ctr' && ctrAnalysis) {
    notes.push(tr('shiny.noteCtr'));
  }
  if (loadedKind === 'nx' && nxAnalysis) {
    notes.push(tr('shiny.noteNx'));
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
        ? tr('rando.scopeGb1')
        : loadedKind === 'gbc'
          ? tr('rando.scopeGbc')
          : loadedKind === 'nds'
            ? tr('rando.scopeNds')
            : tr('rando.scopeGba');
  }
  const randoCfg = readRandomizerConfig();
  if (!suppressHistoryRecord) {
    configHistory.record(encodeSettingsString(clamped, randoCfg));
  }
  syncHistoryButtons();
  syncRandoPresetButtons(randoCfg);
  syncQuickProfileButtons(clamped, maxDenom, randoCfg);
  randoSummary.classList.add('hidden');
  btnExportSpoiler.classList.add('hidden');

  const showSources =
    (loadedKind === 'gbc' && Boolean(gbcAnalysis?.readyToPatch)) ||
    (loadedKind === 'ctr' && Boolean(ctrAnalysis?.readyToPatch));
  sourceToggles.classList.toggle('hidden', !showSources);
  if (showSources) {
    srcWildLabel.textContent = loadedKind === 'gbc' ? tr('shiny.srcWild') : tr('shiny.srcEncountersStatic');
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
        const en = currentLocale === 'en';
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} ${en ? 'trade evo(s)' : 'évo(s) échange'}`);
        if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} ${en ? 'catch rates' : 'taux capture'}`);
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} ${en ? 'wilds' : 'sauvages'}`);
        randoSummary.textContent =
          parts.length > 0
            ? `${en ? 'Gen 1 active' : 'G1 actif'} (seed ${randoCfg.seed})${en ? ': ' : ' : '}${parts.join(' · ')}.`
            : tr('rando.gb1None');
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
        randoSummary.textContent = tr('rando.gb1Prompt');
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
        const en = currentLocale === 'en';
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} ${en ? 'trade evo(s)' : 'évo(s) échange'}`);
        if (rRes.summary.evosRandomized > 0) parts.push(`${rRes.summary.evosRandomized} ${en ? 'random evos' : 'évos aléatoires'}`);
        if (rRes.summary.statsShuffled > 0) parts.push(`${rRes.summary.statsShuffled} stats`);
        if (rRes.summary.typesRandomized > 0) parts.push(`${rRes.summary.typesRandomized} types`);
        if (rRes.summary.starters.length > 0) parts.push(`${rRes.summary.starters.length} starters`);
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} ${en ? 'wilds' : 'sauvages'}`);
        if (rRes.summary.trainerMonsChanged > 0) parts.push(`${rRes.summary.trainerMonsChanged} ${en ? 'trainers' : 'dresseurs'}`);
        if (rRes.summary.abilitiesChanged > 0) parts.push(`${rRes.summary.abilitiesChanged} ${en ? 'abilities' : 'talents'}`);
        randoSummary.textContent =
          parts.length > 0
            ? en
              ? `Randomizer active (seed ${randoCfg.seed}): ${parts.join(' · ')}. Not PKHeX legal.`
              : `Randomiseur actif (seed ${randoCfg.seed}) : ${parts.join(' · ')}. Hors légalité PKHeX.`
            : tr('rando.gbaNone');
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
        const en = currentLocale === 'en';
        if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} ${en ? 'wilds' : 'sauvages'}`);
        if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} ${en ? 'trade evo(s)' : 'évo(s) échange'}`);
        if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} ${en ? 'catch rates' : 'taux capture'}`);
        if (rRes.summary.statsShuffled > 0) parts.push(`${rRes.summary.statsShuffled} stats`);
        if (rRes.summary.typesRandomized > 0) parts.push(`${rRes.summary.typesRandomized} types`);
        if (parts.length > 0) {
          randoSummary.textContent = en
            ? `Gen 2 Randomizer (seed ${randoCfg.seed}): ${parts.join(' · ')}.`
            : `Randomiseur G2 (seed ${randoCfg.seed}) : ${parts.join(' · ')}.`;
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
        const busyLabel = wantNdsRando ? tr('worker.ndsRando') : tr('worker.ndsBlz');
        btnExportRom.disabled = true;
        btnExportRom.textContent = busyLabel;
        const hdrSnap = loadedNdsHeader;
        const arm9Snap = loadedBytes;
        const anSnap = ndsAnalysis;
        const fileSnap = loadedFile;
        const randoIdxSnap = ndsRandoIndex;
        activePatchAbort?.abort();
        activePatchAbort = new AbortController();
        const patchSignal = activePatchAbort.signal;
        setWorkerProgress(10, busyLabel);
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
              const en = currentLocale === 'en';
              if (rRes.summary.wildSlotsChanged > 0) parts.push(`${rRes.summary.wildSlotsChanged} ${en ? 'wilds' : 'sauvages'}`);
              if (rRes.summary.tradeEvosFixed > 0) parts.push(`${rRes.summary.tradeEvosFixed} ${en ? 'trade evo(s)' : 'évo(s) échange'}`);
              if (rRes.summary.catchRatesRaised > 0) parts.push(`${rRes.summary.catchRatesRaised} ${en ? 'catch rates' : 'taux capture'}`);
              if (rRes.summary.abilitiesChanged > 0) parts.push(`${rRes.summary.abilitiesChanged} ${en ? 'abilities' : 'talents'}`);
              if (rRes.summary.trainerMonsChanged > 0) parts.push(`${rRes.summary.trainerMonsChanged} ${en ? 'trainers' : 'dresseurs'}`);
              randoSummary.textContent =
                parts.length > 0
                  ? en
                    ? `NDS Randomizer (seed ${randoCfg.seed}): ${parts.join(' · ')}.`
                    : `NDS Randomiseur (seed ${randoCfg.seed}) : ${parts.join(' · ')}.`
                  : tr('rando.ndsNone');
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
    const en = currentLocale === 'en';
    if (patch.kind === 'nx') {
      const bid = nxAnalysis?.header.buildId ?? 'BUILD_ID';
      btnExportRom.textContent = `${en ? 'Download' : 'Télécharger'} ${bid.slice(0, 16)}….ips (IPS32 · Switch)`;
      btnExportRom.disabled = false;
      btnExportIps.textContent = tr('export.nxPchtxt');
      btnExportIps.disabled = !patch.pchtxt;
      installGuideBody.textContent = en
        ? `Atmosphère: copy to /atmosphere/exefs_patches/ShinyForge/${bid}.ips. Ryujinx / Eden: right-click → Open Mods Directory → ShinyForge/exefs/${bid}.ips (or .pchtxt). See the Switch Guide tab.`
        : `Atmosphère : copier dans /atmosphere/exefs_patches/ShinyForge/${bid}.ips. Ryujinx / Eden : clic droit → Dossier des mods → ShinyForge/exefs/${bid}.ips (ou .pchtxt). Voir l'onglet Guide Switch.`;
    } else if (patch.kind === 'ctr') {
      const tid = ctrAnalysis?.info.titleId ? ctrAnalysis.info.titleId.toUpperCase() : 'TITLE_ID';
      btnExportRom.textContent = tr('export.ctrIps');
      btnExportRom.disabled = false;
      btnExportIps.textContent = tr('export.ctrZip');
      btnExportIps.disabled = !patch.ipsPatch;
      installGuideBody.textContent = en
        ? `Azahar / Citra: right-click the game → Open Mods Location → place code.ips in load/mods/${tid}/code.ips. On 3DS (Luma3DS): copy to /luma/titles/${tid}/code.ips with "Enable game patching" enabled (or extract the ZIP at the SD card root).`
        : `Azahar / Citra : clic droit sur le jeu → Ouvrir le dossier des mods → placer code.ips dans load/mods/${tid}/code.ips. Sur 3DS (Luma3DS) : copier dans /luma/titles/${tid}/code.ips avec "Enable game patching" activé (ou décompresser le ZIP à la racine de la carte SD).`;
    } else if (patch.kind === 'nds') {
      btnExportRom.textContent = en ? 'Download patched ROM (.nds)' : 'Télécharger la ROM patchée (.nds)';
      btnExportRom.disabled = false;
      btnExportIps.textContent = tr('export.ipsDefault');
      btnExportIps.disabled = true;
      installGuideBody.textContent = tr('export.guideNds');
    } else {
      const ext = patch.kind === 'gb1' ? 'gb' : patch.kind;
      btnExportRom.textContent = en
        ? `Download patched ROM (.${ext})`
        : `Télécharger la ROM patchée (.${ext})`;
      btnExportRom.disabled = false;
      if (patch.ipsPatch) {
        btnExportIps.textContent = tr('export.ipsDefault');
        btnExportIps.disabled = false;
      } else if (patch.supportsBps) {
        btnExportIps.textContent = tr('export.bps');
        btnExportIps.disabled = false;
      } else {
        btnExportIps.textContent = tr('export.ipsDefault');
        btnExportIps.disabled = true;
      }
      installGuideBody.textContent =
        patch.kind === 'gb1' || patch.kind === 'gbc' ? tr('export.guideGb') : tr('export.guideGba');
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
  const byteUnit = currentLocale === 'en' ? 'B' : 'o';
  const mbLimit = currentLocale === 'en' ? '>16 MB' : '>16 Mo';
  ipsSize.textContent = patch.ipsPatch
    ? `${patch.ipsPatch.length} ${byteUnit}`
    : patch.supportsBps
      ? `BPS (${mbLimit})`
      : `N/A (${mbLimit})`;
  tabBtnAsm.textContent = tr(ASM_TAB_KEYS[patch.kind]);
  syncSheetPanels();
  renderAsmTable(asmBody, patch.stub.lines);
  renderHexDiff(diffBody, patch.hunks, 30, currentLocale);

  // Optional async SHA-256 source/target verification block in the Hex Diff inspector
  const seq = patchRenderSeq;
  const en = currentLocale === 'en';
  const sourceLabel =
    patch.kind === 'nds'
      ? 'SHA-256 source (ARM9)'
      : patch.kind === 'ctr'
        ? 'SHA-256 source (code.bin)'
        : patch.kind === 'nx'
          ? en ? 'SHA-256 source (NSO 16 KB header)' : 'SHA-256 source (en-tête NSO 16 Ko)'
          : 'SHA-256 source (ROM)';
  const targetBytes = patch.patchedBytes ?? patch.ipsPatch ?? null;
  const targetLabel = patch.patchedBytes
    ? en ? 'SHA-256 target (patched ROM)' : 'SHA-256 cible (ROM patchée)'
    : patch.kind === 'nx'
      ? 'SHA-256 cible (IPS32)'
      : 'SHA-256 cible (IPS)';
  void (async () => {
    const srcHash = loadedSourceSha256 ?? (loadedBytes ? await computeSha256Hex(loadedBytes) : null);
    if (srcHash && !loadedSourceSha256) loadedSourceSha256 = srcHash;
    const dstHash = targetBytes ? await computeSha256Hex(targetBytes) : null;
    if (seq !== patchRenderSeq || currentPatch !== patch) return;
    renderHexDiff(diffBody, patch.hunks, 30, currentLocale, {
      sourceLabel,
      sourceSha256: srcHash,
      targetLabel,
      targetSha256: dstHash,
      internalCheck: loadedInternalHashNote,
    });
  })();
}

async function handleFile(file: File) {
  const seq = ++fileLoadSeq;
  setAppState({ phase: 'analyzing', fileName: file.name });
  loadedFile = file;
  loadedName = file.name;
  loadedBytes = null;
  loadedSourceSha256 = null;
  loadedInternalHashNote = null;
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
    // Peek first 4 bytes to detect Switch NSO0 (`exefs/main` without extension or `.nso`)
    const magicPeek = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (seq !== fileLoadSeq) return;
    const bucketRes = detectRomFileBucket(file.name, magicPeek);
    if (!bucketRes.ok) {
      throw new Error(tr(bucketRes.error.message as I18nKey));
    }
    const bucket = bucketRes.value;

    if (bucket === 'nx') {
      loadedKind = 'nx';
      if (file.size > MAX_NSO_FILE_BYTES) {
        throw new Error(tr('err.nsoTooBig'));
      }
      const nsoBytes = new Uint8Array(await file.arrayBuffer());
      if (seq !== fileLoadSeq) return;
      if (!isNsoBuffer(nsoBytes)) {
        throw new Error(tr('err.nsoInvalid'));
      }
      // Compute SHA-256 only if needed later; transfer buffer zero-copy to Worker (-50% peak RAM)
      const diagHashPromise = computeSha256Hex(nsoBytes.subarray(0, Math.min(nsoBytes.length, 0x4000)));
      try {
        setWorkerProgress(10, tr('worker.nx'));
        nxAnalysis = await runInWorker(
          { op: 'analyze-nx', nsoBytes },
          { transfer: [nsoBytes.buffer], byteSize: nsoBytes.length }
        );
      } catch (err) {
        if (!shouldFallbackToMainThread(err)) throw err;
        // Re-read only when Worker API is unavailable since transferred buffer is detached
        const fallbackBytes = new Uint8Array(await file.arrayBuffer());
        nxAnalysis = analyzeSwitchNso(fallbackBytes);
        if (nxAnalysis.header.textSha256) {
          nxAnalysis.textHashCheck = await verifyNsoBufferTextHash(fallbackBytes);
          if (nxAnalysis.textHashCheck.status === 'mismatch') {
            nxAnalysis.warnings.push(
              `Alerte intégrité NSO0 : SHA-256 .text divergent (attendu ${nxAnalysis.textHashCheck.expected?.slice(0, 12)}…, calculé ${nxAnalysis.textHashCheck.actual?.slice(0, 12)}…). Dump potentiellement corrompu.`
            );
          }
        }
      } finally {
        setWorkerProgress(null);
      }
      if (seq !== fileLoadSeq) return;
      loadedBytes = null;
      loadedSourceSha256 = await diagHashPromise;
      if (nxAnalysis.textHashCheck?.status === 'verified') {
        loadedInternalHashNote = `NSO0 .text SHA-256 ✓ (${nxAnalysis.textHashCheck.actual?.slice(0, 16)}…)`;
      } else if (nxAnalysis.textHashCheck?.status === 'mismatch') {
        loadedInternalHashNote = `⚠ NSO0 .text SHA-256 divergent`;
      }
      const { header, isRareColorOffset, sites, textSize, warnings } = nxAnalysis;
      const nxPath = `/atmosphere/exefs_patches/ShinyForge/${header.buildId}.ips`;
      guideNxPath.textContent = nxPath;
      setGuidePaths('guide-nx-path', nxPath);
      renderMetaRows([
        { label: tr('meta.console'), value: 'G8–G9 · Nintendo Switch 1' },
        { label: tr('meta.binary'), value: `NSO0 .text (${fmtSize(textSize)} · ${header.textCompressed ? 'LZ4' : tr('meta.raw')})` },
        { label: 'Build ID', value: header.buildId, isCode: true },
        { label: 'Patch IPS32', value: `${header.buildId}.ips`, isCode: true },
        buildCompatMetaRow(header.buildId, 'experimental', currentLocale),
      ]);
      addrRandom.textContent = isRareColorOffset !== null ? `IsRare ${fmtHexAddr(isRareColorOffset)}` : '—';
      addrHook.textContent =
        sites.length > 0
          ? `${sites.length} ${currentLocale === 'en' ? 'loop(s)' : 'boucle(s)'}`
          : tr('meta.notFound');
      addrFree.textContent = `${tr('meta.inPlace')} (IPS32)`;
      renderWarnings(warnings);
      if (!nxAnalysis.readyToPatch) {
        renderDiagnostic(buildNxDiagnostic(nxAnalysis, await diagHashPromise));
      }
    } else if (bucket === 'ctr') {
      loadedKind = 'ctr';
      const ctrRes = await loadAndAnalyzeCtrFile(
        file.name,
        file.size,
        async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
        async () => new Uint8Array(await file.arrayBuffer())
      );
      if (seq !== fileLoadSeq) return;
      if (!ctrRes.ok) {
        const msg = ctrRes.error.message;
        throw new Error(msg.startsWith('err.') ? tr(msg as I18nKey) : msg);
      }
      const { info, codeDec, analysis, internalHashNote } = ctrRes.value;
      loadedBytes = codeDec;
      loadedInternalHashNote = internalHashNote;
      ctrAnalysis = analysis;

      const { isRareColorOffset, sites, warnings } = ctrAnalysis;
      const tid = info.titleId ? info.titleId.toUpperCase() : 'TITLE_ID';
      const lumaPath = `/luma/titles/${tid}/code.ips`;
      guideLumaPath.textContent = lumaPath;
      setGuidePaths('guide-luma-path', lumaPath);
      renderMetaRows([
        { label: tr('meta.console'), value: `G${info.gen ?? '6/7'} · Nintendo 3DS` },
        { label: tr('meta.game'), value: info.gameName ?? info.productCode ?? 'code.bin' },
        { label: 'Title ID', value: tid, isCode: true },
        { label: tr('meta.modFolder'), value: `load/mods/${tid}/code.ips`, isCode: true },
        buildCompatMetaRow(info.titleId, 'experimental', currentLocale),
      ]);
      addrRandom.textContent = isRareColorOffset !== null ? `IsRare ${fmtHexAddr(isRareColorOffset)}` : '—';
      addrHook.textContent =
        sites.length > 0
          ? `${sites.length} ${currentLocale === 'en' ? 'loop(s)' : 'boucle(s)'}`
          : tr('meta.notFound');
      addrFree.textContent = `${tr('meta.inPlace')} (code.ips)`;
      renderWarnings(warnings);
      if (!ctrAnalysis.readyToPatch) {
        renderDiagnostic(buildCtrDiagnostic(ctrAnalysis, await computeSha256Hex(codeDec)));
      }
    } else if (bucket === 'nds') {
      loadedKind = 'nds';
      const hdrBuf = new Uint8Array(await file.slice(0, 0x200).arrayBuffer());
      const header = parseNdsHeader(hdrBuf, file.size);
      if (header.arm9Size > MAX_NDS_ARM9_BYTES) {
        throw new Error(tr('err.ndsArm9TooBig'));
      }
      const arm9Buf = new Uint8Array(
        await file.slice(header.arm9Offset, header.arm9Offset + header.arm9Size).arrayBuffer()
      );
      loadedNdsHeader = hdrBuf;
      loadedBytes = arm9Buf;
      try {
        setWorkerProgress(10, tr('worker.ndsAnalyze'));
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
        { label: tr('meta.console'), value: `G${header.gen ?? '4/5'} · Nintendo DS` },
        { label: tr('meta.game'), value: header.gameName ?? header.title },
        {
          label: 'ARM9',
          value: `${arm9Compressed ? tr('meta.compressed') : tr('meta.uncompressed')} (${fmtSize(header.arm9Size)})`,
        },
        { label: tr('meta.romSize'), value: fmtSize(header.sizeBytes) },
      ];
      if (pluginMatch) metaRows.push({ label: 'Plugin', value: pluginMatch.pluginName });
      if (overlayCount > 0) {
        metaRows.push({
          label: 'Overlays Y9',
          value: `${overlayCount} ${currentLocale === 'en' ? 'indexed' : 'indexé(s)'}`,
        });
      }
      metaRows.push(buildCompatMetaRow(header.gameCode, 'tested-vm', currentLocale));
      renderMetaRows(metaRows);
      addrRandom.textContent = officialHook
        ? fmtHexAddr(officialHook.rngAddr, 8)
        : isShinyOffset !== null
          ? `isShiny ${fmtHexAddr(isShinyOffset)}`
          : '—';
      addrHook.textContent = officialHook
        ? fmtHexAddr(officialHook.hookDecompOffset)
        : rerollSites.length > 0
          ? `${rerollSites.length} ${currentLocale === 'en' ? 'counters' : 'compteurs'}`
          : tr('meta.notFound');
      addrFree.textContent = officialHook
        ? `${fmtHexAddr(officialHook.caveDecompOffset)} (${officialHook.caveSize} ${currentLocale === 'en' ? 'B' : 'o'})`
        : `${tr('meta.inPlace')} (BLZ)`;

      renderWarnings(warnings);
      if (!ndsAnalysis.readyToPatch) {
        renderDiagnostic(buildNdsDiagnostic(ndsAnalysis, overlayCount, await computeSha256Hex(arm9Buf)));
      }
    } else {
      if (file.size > MAX_GB_GBA_BYTES) {
        throw new Error(tr('err.gbTooBig'));
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (seq !== fileLoadSeq) return;
      const loadedRes = analyzeGbOrGbaBuffer(file.name, bytes);
      if (!loadedRes.ok) {
        const msg = loadedRes.error.message;
        throw new Error(msg.startsWith('err.') ? tr(msg as I18nKey) : msg);
      }
      const loaded = loadedRes.value;
      loadedBytes = loaded.bytes;
      loadedKind = loaded.kind;

      if (loaded.kind === 'gb1') {
        gb1Header = loaded.header;
        gbRandoTables = loaded.randoTables;
        if (matchRandomizerPreset(readRandomizerConfig()) === 'off') {
          applyRandomizerPresetToUi('qol');
        }
        renderMetaRows([
          { label: tr('meta.console'), value: tr('rando.scopeGb1') },
          { label: tr('meta.game'), value: loaded.header.gameName },
          {
            label: currentLocale === 'en' ? 'Gen 1 Tables' : 'Tables G1',
            value: `${gbRandoTables.tradeEvoOffsets.length} ${currentLocale === 'en' ? 'evo(s)' : 'évo(s)'} · ${gbRandoTables.wildBlockOffsets.length} ${currentLocale === 'en' ? 'area(s)' : 'zone(s)'}`,
          },
          { label: tr('meta.size'), value: fmtSize(loaded.header.sizeBytes) },
        ]);
        addrRandom.textContent = 'N/A (G1)';
        addrHook.textContent = `${gbRandoTables.wildBlockOffsets.length} ${currentLocale === 'en' ? 'areas' : 'zones'}`;
        addrFree.textContent = tr('meta.inPlace');
        renderWarnings([]);
      } else if (loaded.kind === 'gbc') {
        gbcAnalysis = loaded.analysis;
        gbRandoTables = loaded.randoTables;
        const { header, randomCpuAddr, sites, warnings } = gbcAnalysis;
        renderMetaRows([
          { label: tr('meta.console'), value: 'G2 · Game Boy Color' },
          { label: tr('meta.game'), value: header.gameName ?? header.title },
          { label: tr('meta.dvSites'), value: `${sites.length} hook(s)` },
          { label: tr('meta.size'), value: fmtSize(header.sizeBytes) },
          buildCompatMetaRow(header.title, 'tested-vm', currentLocale),
        ]);
        addrRandom.textContent =
          randomCpuAddr !== null ? `$${randomCpuAddr.toString(16).toUpperCase().padStart(4, '0')}` : tr('meta.notFound');
        addrHook.textContent = sites.length > 0 ? fmtHexAddr(sites[0].offset) : tr('meta.notFound');
        addrFree.textContent = sites.length > 0 ? fmtHexAddr(sites[0].freeSpaceOffset) : tr('meta.notFound');
        renderWarnings(warnings);
        if (!gbcAnalysis.readyToPatch) {
          renderDiagnostic(buildGbcDiagnostic(gbcAnalysis, await computeSha256Hex(bytes)));
        }
      } else {
        gbaAnalysis = loaded.analysis;
        gbaRandoTables = loaded.randoTables;
        const { header, randomOffset, hookOffset, freeSpaceOffset, pluginMatch, warnings } = gbaAnalysis;
        const metaRows = [
          { label: tr('meta.console'), value: 'G3 · Game Boy Advance' },
          { label: tr('meta.game'), value: header.gameName ?? header.title },
          { label: 'Game Code', value: `${header.gameCode} · ${header.region} (v1.${header.version})` },
          { label: tr('meta.size'), value: fmtSize(header.sizeBytes) },
        ];
        if (pluginMatch) metaRows.push({ label: 'Plugin', value: pluginMatch.pluginName });
        metaRows.push(buildCompatMetaRow(header.gameCode, pluginMatch ? 'experimental' : 'tested-vm', currentLocale));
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

function setAppMode(mode: AppMode): void {
  activeMode = mode;
  modeButtons.forEach((btn) => {
    const isAct = btn.dataset.mode === mode;
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  });
  panelRoms.classList.toggle('hidden', mode !== 'roms');
  panelFangame.classList.toggle('hidden', mode !== 'fangame');
  genNav?.classList.toggle('hidden', mode !== 'roms');
}

modeButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => {
    const mode: AppMode = btn.dataset.mode === 'fangame' ? 'fangame' : 'roms';
    setAppMode(mode);
  });
  btn.addEventListener('keydown', (e) => {
    let targetIdx = -1;
    if (e.key === 'ArrowRight') targetIdx = (idx + 1) % modeButtons.length;
    else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + modeButtons.length) % modeButtons.length;
    else if (e.key === 'Home') targetIdx = 0;
    else if (e.key === 'End') targetIdx = modeButtons.length - 1;
    if (targetIdx >= 0) {
      e.preventDefault();
      modeButtons[targetIdx].focus();
      const mode: AppMode = modeButtons[targetIdx].dataset.mode === 'fangame' ? 'fangame' : 'roms';
      setAppMode(mode);
    }
  });
});

const FANGAME_I18N: Record<FangameId, { engine: I18nKey; install: I18nKey; warn: I18nKey | null }> = {
  rejuvenation: { engine: 'fangame.engineRejuv', install: 'fangame.installRejuv', warn: null },
  reborn: { engine: 'fangame.engineReborn', install: 'fangame.installReborn', warn: 'fangame.warnReborn' },
  'infinite-fusion': {
    engine: 'fangame.engineInfFusion',
    install: 'fangame.installInfFusion',
    warn: 'fangame.warnInfFusion',
  },
};

function updateFangameView(): void {
  const keys = FANGAME_I18N[activeFangame];
  fangameButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.fangame === activeFangame);
  });
  fangameEngine.textContent = tr(keys.engine);
  fangameInstallNote.textContent = tr(keys.install);
  if (keys.warn) {
    fangameWarnNote.textContent = tr(keys.warn);
    fangameWarnNote.classList.remove('hidden');
  } else {
    fangameWarnNote.textContent = '';
    fangameWarnNote.classList.add('hidden');
  }
  const spec = buildFangameShinyMod(activeFangame, Number(fangameDenomInput.value));
  const denomText = Number.isInteger(spec.actualDenom)
    ? `1 / ${spec.actualDenom}`
    : `~1 / ${fmtDecimal(spec.actualDenom, 2)}`;
  fangamePreview.textContent = `${spec.constantName} = ${spec.threshold} / ${FANGAME_SHINY_SPACE} (${denomText})`;
}

function applyLocale(locale: Locale, persist = false) {
  currentLocale = locale;
  document.documentElement.lang = locale;
  document.title = t(locale, 'page.title');
  dropzone.setAttribute('aria-label', t(locale, 'rom.dropAria'));
  modeTablist.setAttribute('aria-label', t(locale, 'mode.ariaLabel'));
  fangameSelector.setAttribute('aria-label', t(locale, 'fangame.selectorAria'));
  updateFangameView();
  btnLang.textContent = t(locale, 'lang.switch');
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as I18nKey | undefined;
    if (key) el.textContent = t(locale, key);
  });
  document.querySelectorAll<HTMLElement>('[data-lang]').forEach((el) => {
    el.classList.toggle('hidden', el.dataset.lang !== locale);
  });
  const isDark = document.documentElement.dataset.theme === 'dark';
  btnTheme.textContent = t(locale, isDark ? 'theme.toLight' : 'theme.toDark');
  if (persist) safeStorage.set('shinyforge-lang-manual', locale);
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
// Auto-detect from browser settings without locking localStorage until user clicks manually
applyLocale(currentLocale, false);

window.addEventListener('languagechange', () => {
  if (safeStorage.get('shinyforge-lang-manual') !== null) return;
  applyLocale(detectInitialLocale(null), false);
  updateRatePreview();
});

btnLang.addEventListener('click', () => {
  applyLocale(currentLocale === 'fr' ? 'en' : 'fr', true);
  updateRatePreview();
});

btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark');
});

btnCopyDiag.addEventListener('click', async () => {
  if (!currentDiagnostic) return;
  const md = formatDiagnosticMarkdown(currentDiagnostic);
  try {
    await navigator.clipboard.writeText(md);
    btnCopyDiag.textContent = tr('rom.diagCopied');
  } catch {
    btnCopyDiag.textContent = tr('rom.diagBlocked');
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
  fileInput.value = '';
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
    const keys = PROFILE_KEYS[profile.id];
    const sep = currentLocale === 'en' ? ': ' : ' : ';
    profileDesc.textContent = `${tr(keys.label)}${sep}${tr(keys.desc)}`;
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

btnUndoCfg.addEventListener('click', () => {
  const prev = configHistory.undo();
  if (!prev) return;
  suppressHistoryRecord = true;
  try {
    applyImportedSettingsToUi(configPanelEls, prev);
    updateRatePreview();
  } finally {
    suppressHistoryRecord = false;
  }
});

btnRedoCfg.addEventListener('click', () => {
  const next = configHistory.redo();
  if (!next) return;
  suppressHistoryRecord = true;
  try {
    applyImportedSettingsToUi(configPanelEls, next);
    updateRatePreview();
  } finally {
    suppressHistoryRecord = false;
  }
});

btnResetCfg.addEventListener('click', () => {
  resetConfigPanelToDefaults(configPanelEls, 100);
  updateRatePreview();
});

// Safe global Ctrl+Z / Ctrl+Y (Cmd+Z / Cmd+Shift+Z) shortcuts — skipped when typing inside form fields
window.addEventListener('keydown', (e) => {
  if (activeMode !== 'roms') return;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    return;
  }
  const key = e.key.toLowerCase();
  if (key === 'z' && !e.shiftKey && !btnUndoCfg.disabled) {
    e.preventDefault();
    btnUndoCfg.click();
  } else if ((key === 'y' || (key === 'z' && e.shiftKey)) && !btnRedoCfg.disabled) {
    e.preventDefault();
    btnRedoCfg.click();
  }
});

btnCopyCfg.addEventListener('click', async () => {
  const denom = Math.max(1, Math.min(8192, Math.round(Number(denomInput.value) || 100)));
  const code = encodeSettingsString(denom, readRandomizerConfig());
  const shareUrl = `${window.location.origin}${window.location.pathname}#cfg=${encodeURIComponent(code)}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    btnCopyCfg.textContent = tr('profiles.cfgCopied');
    setTimeout(() => {
      btnCopyCfg.textContent = tr('profiles.copyCfg');
    }, 2000);
  } catch {
    profileDesc.textContent = `${currentLocale === 'en' ? 'Config code: ' : 'Code config : '}${code}`;
  }
});

function applyImportedSettings(raw: string): { denom: number; seed: string } {
  const res = applyImportedSettingsToUi(configPanelEls, raw);
  updateRatePreview();
  return res;
}

btnImportCfg.addEventListener('click', () => {
  const input = window.prompt(tr('profiles.importPrompt'));
  if (!input) return;
  try {
    const { denom, seed } = applyImportedSettings(input);
    profileDesc.textContent =
      currentLocale === 'en'
        ? `Config imported ✓ (seed ${seed}, odds 1/${denom}).`
        : `Config importée ✓ (seed ${seed}, taux 1/${denom}).`;
  } catch (err) {
    profileDesc.textContent = err instanceof Error ? err.message : String(err);
  }
});

document.querySelectorAll<HTMLButtonElement>('.rando-preset').forEach((btn) => {
  const id = btn.dataset.randoPreset as RandomizerPresetId | undefined;
  if (!id) return;
  const preview = () => {
    randoPresetDesc.textContent = tr(RANDO_DESC_KEYS[id]);
  };
  const restore = () => {
    randoPresetDesc.textContent = tr(RANDO_DESC_KEYS[matchRandomizerPreset(readRandomizerConfig())]);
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
  const safeSeed = sanitizeFilenamePart(readRandomizerConfig().seed);
  triggerDownloadBlob(
    new Blob([currentPatch.spoilerLog], { type: 'text/plain;charset=utf-8' }),
    `${base}_spoiler_${safeSeed}.txt`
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
      ? `${base} [Randomizer ${sanitizeFilenamePart(readRandomizerConfig().seed)}].gb`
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
    const { zip, filename } = build3dsSdBundleZip(
      ctrAnalysis?.info.titleId ?? null,
      currentPatch.ipsPatch,
      currentPatch.targetDenominator,
      currentLocale
    );
    triggerDownloadBlob(new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }), filename);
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

fangameButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const raw = btn.dataset.fangame;
    const next: FangameId =
      raw === 'reborn' || raw === 'infinite-fusion' ? raw : 'rejuvenation';
    if (next === activeFangame) return;
    const prevDefault = FANGAME_CATALOG[activeFangame].defaultDenom;
    if (Number(fangameDenomInput.value) === prevDefault) {
      fangameDenomInput.value = String(FANGAME_CATALOG[next].defaultDenom);
    }
    activeFangame = next;
    updateFangameView();
  });
});

fangameDenomInput.addEventListener('input', updateFangameView);
btnFangameDownload.addEventListener('click', () => {
  const spec = buildFangameShinyMod(activeFangame, Number(fangameDenomInput.value));
  triggerDownloadBlob(
    new Blob([spec.content], { type: 'text/plain;charset=utf-8' }),
    spec.filename
  );
});

const savedDenom = Number(safeStorage.get('shinyforge-denom'));
if (Number.isFinite(savedDenom) && savedDenom >= 1 && savedDenom <= 8192) {
  denomInput.value = String(Math.round(savedDenom));
}

if (window.location.hash.startsWith('#cfg=')) {
  try {
    const { denom, seed } = applyImportedSettings(window.location.hash);
    profileDesc.textContent =
      currentLocale === 'en'
        ? `Shared link loaded ✓ (seed ${seed}, odds 1/${denom}).`
        : `Lien partagé chargé ✓ (seed ${seed}, taux 1/${denom}).`;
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

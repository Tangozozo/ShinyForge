import './style.css';
import { computeGbcShinyThreshold } from './core/asm/sm83.ts';
import type { AssembledStub } from './core/asm/thumb.ts';
import {
  analyze3dsCode,
  decompress3dsCodeIfNeeded,
  parse3dsHeader,
  patch3dsCode,
  type CtrAnalysis,
  type CtrContainerInfo,
} from './core/ctr/patcher.ts';
import { analyzeGbaRom, patchGbaRom, type GbaAnalysis } from './core/gba/patcher.ts';
import { analyzeGbcRom, patchGbcRom, type GbcAnalysis } from './core/gbc/patcher.ts';
import type { PatchHunk } from './core/ips.ts';
import { computeRerollPlan } from './core/math.ts';
import {
  analyzeNdsArm9,
  parseNdsHeader,
  patchNdsArm9,
  type NdsAnalysis,
} from './core/nds/patcher.ts';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} manquant`);
  return el as T;
};

const dropzone = $<HTMLDivElement>('dropzone');
const fileInput = $<HTMLInputElement>('file-input');
const btnTheme = $<HTMLButtonElement>('btn-theme');
const romMeta = $<HTMLDListElement>('rom-meta');
const romWarnings = $<HTMLDivElement>('rom-warnings');

const actualRateEl = $<HTMLElement>('actual-rate');
const rollCountEl = $<HTMLElement>('roll-count');
const actualPctEl = $<HTMLElement>('actual-pct');
const denomInput = $<HTMLInputElement>('denom-input');
const readyBanner = $<HTMLParagraphElement>('ready-banner');
const btnExportRom = $<HTMLButtonElement>('btn-export-rom');
const btnExportIps = $<HTMLButtonElement>('btn-export-ips');

const addrRandom = $<HTMLElement>('addr-random');
const addrHook = $<HTMLElement>('addr-hook');
const addrFree = $<HTMLElement>('addr-free');
const ipsSize = $<HTMLElement>('ips-size');

const inspectorEmpty = $<HTMLDivElement>('inspector-empty');
const tabBtnAsm = $<HTMLButtonElement>('tab-btn-asm');
const tabAsm = $<HTMLDivElement>('tab-asm');
const tabDiff = $<HTMLDivElement>('tab-diff');
const asmBody = $<HTMLTableSectionElement>('asm-body');
const diffBody = $<HTMLDivElement>('diff-body');

type RomKind = 'gba' | 'gbc' | 'nds' | 'ctr';

interface ActivePatch {
  kind: RomKind;
  patchedBytes?: Uint8Array;
  ipsPatch: Uint8Array | null;
  hunks: PatchHunk[];
  stub: AssembledStub;
  targetDenominator: number;
}

let loadedName = '';
let loadedKind: RomKind = 'gba';
let loadedFile: File | null = null;
let loadedBytes: Uint8Array | null = null; // GBC/GBA full buffer or NDS arm9.bin only
let loadedNdsHeader: Uint8Array | null = null;
let gbaAnalysis: GbaAnalysis | null = null;
let gbcAnalysis: GbcAnalysis | null = null;
let ndsAnalysis: NdsAnalysis | null = null;
let ctrAnalysis: CtrAnalysis | null = null;
let currentPatch: ActivePatch | null = null;
let activeTab: 'asm' | 'diff' = 'asm';

function fmtHexAddr(n: number | null, pad = 6): string {
  return n === null ? 'Non trouvé' : `0x${n.toString(16).toUpperCase().padStart(pad, '0')}`;
}

function fmtBytes(bytes: Uint8Array): string {
  const maxShow = 64;
  const shown = bytes.length > maxShow ? bytes.subarray(0, maxShow) : bytes;
  const hex = Array.from(shown, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  return bytes.length > maxShow ? `${hex} … (${bytes.length} o)` : hex;
}

function fmtSize(n: number): string {
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} Mo` : `${(n / 1024).toFixed(0)} Ko`;
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Assemble a patched NDS Blob via File.slice() without copying 512 MB into RAM
function buildStreamingNdsBlob(file: File, hunks: PatchHunk[]): Blob {
  const sorted = [...hunks].sort((a, b) => a.offset - b.offset);
  const parts: BlobPart[] = [];
  let cursor = 0;
  for (const h of sorted) {
    if (h.offset > cursor) parts.push(file.slice(cursor, h.offset));
    parts.push(h.after.buffer.slice(h.after.byteOffset, h.after.byteOffset + h.after.byteLength) as ArrayBuffer);
    cursor = h.offset + h.after.length;
  }
  if (cursor < file.size) parts.push(file.slice(cursor));
  return new Blob(parts, { type: 'application/octet-stream' });
}

function updateRatePreview() {
  const maxDenom = loadedKind === 'ctr' ? 4096 : 8192;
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
  } else {
    const plan = computeRerollPlan(clamped, maxDenom);
    actualRateEl.textContent =
      clamped === 1 ? '1 / 1' : `1 / ${plan.actualDenominator.toFixed(1).replace('.', ',')}`;
    rollCountEl.textContent = clamped === 1 ? '∞ (garanti)' : `${plan.totalRolls}`;
    actualPctEl.textContent =
      clamped === 1 ? '100 %' : `${plan.percent.toFixed(3).replace('.', ',')} %`;
  }

  let matchedPreset = false;
  document.querySelectorAll<HTMLButtonElement>('.preset').forEach((btn) => {
    const isMatch = btn.dataset.denom !== 'custom' && Number(btn.dataset.denom) === clamped;
    if (isMatch) matchedPreset = true;
    btn.classList.toggle('is-active', isMatch);
  });
  document.getElementById('btn-custom-preset')?.classList.toggle('is-active', !matchedPreset);

  currentPatch = null;
  try {
    if (loadedBytes && loadedKind === 'gba' && gbaAnalysis?.readyToPatch) {
      const res = patchGbaRom(loadedBytes, gbaAnalysis, clamped);
      currentPatch = {
        kind: 'gba',
        patchedBytes: res.patched,
        ipsPatch: res.ipsPatch,
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
    } else if (loadedBytes && loadedKind === 'gbc' && gbcAnalysis?.readyToPatch) {
      const res = patchGbcRom(loadedBytes, gbcAnalysis, clamped);
      currentPatch = {
        kind: 'gbc',
        patchedBytes: res.patched,
        ipsPatch: res.ipsPatch,
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
    } else if (loadedBytes && loadedNdsHeader && loadedKind === 'nds' && ndsAnalysis?.readyToPatch) {
      const res = patchNdsArm9(loadedNdsHeader, loadedBytes, ndsAnalysis, clamped);
      currentPatch = {
        kind: 'nds',
        ipsPatch: null, // NDS ROMs exceed the 16 MB IPS offset limit
        hunks: res.hunks,
        stub: res.stub,
        targetDenominator: clamped,
      };
      romWarnings.classList.add('hidden');
    } else if (loadedBytes && loadedKind === 'ctr' && ctrAnalysis?.readyToPatch) {
      const res = patch3dsCode(loadedBytes, ctrAnalysis, clamped);
      currentPatch = {
        kind: 'ctr',
        ipsPatch: res.ipsPatch,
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

  if (currentPatch) {
    renderPatchViews(currentPatch);
    readyBanner.classList.remove('hidden');
    if (currentPatch.kind === 'ctr') {
      btnExportRom.textContent = 'Télécharger code.ips (Azahar / Citra / Luma3DS)';
      btnExportRom.disabled = false;
      btnExportIps.disabled = true;
    } else {
      btnExportRom.textContent = `Télécharger la ROM patchée (.${currentPatch.kind})`;
      btnExportRom.disabled = false;
      btnExportIps.disabled = currentPatch.ipsPatch === null;
    }
  } else {
    ipsSize.textContent = '—';
    readyBanner.classList.add('hidden');
    btnExportRom.disabled = true;
    btnExportIps.disabled = true;
  }
}

function renderPatchViews(patch: ActivePatch) {
  ipsSize.textContent = patch.ipsPatch ? `${patch.ipsPatch.length} o` : 'N/A (>16 Mo)';
  tabBtnAsm.textContent =
    patch.kind === 'gbc'
      ? 'Routine SM83 (GBC)'
      : patch.kind === 'nds'
        ? 'Patch ARM9 Thumb (NDS)'
        : patch.kind === 'ctr'
          ? 'Patch ARM11 (3DS code.ips)'
          : 'Routine Thumb ARMv4T (GBA)';
  inspectorEmpty.classList.add('hidden');
  tabAsm.classList.toggle('hidden', activeTab !== 'asm');
  tabDiff.classList.toggle('hidden', activeTab !== 'diff');

  asmBody.innerHTML = patch.stub.lines
    .map(
      (line) => `
      <tr>
        <td class="col-off">0x${line.offset.toString(16).toUpperCase().padStart(6, '0')}</td>
        <td class="col-hex">${line.hex}</td>
        <td class="col-mnem">${line.mnemonic}</td>
        <td class="col-cmt">${line.comment ? `; ${line.comment}` : ''}</td>
      </tr>`
    )
    .join('');

  diffBody.innerHTML = patch.hunks
    .map(
      (hunk) => `
      <div class="diff-section">
        <div class="diff-header">
          <span>${hunk.label}</span>
          <code>0x${hunk.offset.toString(16).toUpperCase().padStart(6, '0')} · ${hunk.after.length} octets</code>
        </div>
        <div class="diff-line diff-del">- ${fmtBytes(hunk.before)}</div>
        <div class="diff-line diff-add">+ ${fmtBytes(hunk.after)}</div>
      </div>`
    )
    .join('');
}

async function handleFile(file: File) {
  loadedFile = file;
  loadedName = file.name;
  loadedBytes = null;
  loadedNdsHeader = null;
  gbaAnalysis = null;
  gbcAnalysis = null;
  ndsAnalysis = null;
  ctrAnalysis = null;
  romWarnings.classList.add('hidden');
  romWarnings.textContent = '';

  try {
    if (/\.(3ds|bin)$/i.test(file.name)) {
      loadedKind = 'ctr';
      let info: CtrContainerInfo;
      let codeDec: Uint8Array;
      if (/\.3ds$/i.test(file.name)) {
        const headBuf = new Uint8Array(await file.slice(0, Math.min(file.size, 0x10000)).arrayBuffer());
        info = parse3dsHeader(headBuf, file.size);
        if (info.encrypted) {
          codeDec = new Uint8Array(0);
        } else {
          const codeRaw = new Uint8Array(
            await file.slice(info.codeOffsetInFile, info.codeOffsetInFile + info.codeSizeInFile).arrayBuffer()
          );
          codeDec = decompress3dsCodeIfNeeded(codeRaw, info.codeCompressed);
        }
      } else {
        const raw = new Uint8Array(await file.arrayBuffer());
        info = {
          sourceKind: 'code.bin',
          titleId: null,
          productCode: null,
          gameName: null,
          gen: null,
          encrypted: false,
          codeCompressed: false,
          codeOffsetInFile: 0,
          codeSizeInFile: raw.length,
          fileSize: file.size,
        };
        codeDec = raw;
      }
      loadedBytes = codeDec;
      ctrAnalysis = analyze3dsCode(info, codeDec);

      const { isRareColorOffset, sites, warnings } = ctrAnalysis;
      const tid = info.titleId ? info.titleId.toUpperCase() : 'TITLE_ID';
      romMeta.innerHTML = `
        <div class="meta-row"><dt>Console</dt><dd>G${info.gen ?? '6/7'} · Nintendo 3DS</dd></div>
        <div class="meta-row"><dt>Jeu détecté</dt><dd>${info.gameName ?? info.productCode ?? 'code.bin'}</dd></div>
        <div class="meta-row"><dt>Title ID</dt><dd><code>${tid}</code></dd></div>
        <div class="meta-row"><dt>Dossier mod</dt><dd><code>load/mods/${tid}/code.ips</code></dd></div>
      `;
      romMeta.classList.remove('hidden');
      addrRandom.textContent = isRareColorOffset !== null ? `IsRare ${fmtHexAddr(isRareColorOffset)}` : '—';
      addrHook.textContent = sites.length > 0 ? `${sites.length} boucle(s)` : 'Non trouvé';
      addrFree.textContent = 'En place (code.ips)';
      if (warnings.length > 0) {
        romWarnings.innerHTML = warnings.map((w) => `<div>${w}</div>`).join('');
        romWarnings.classList.remove('hidden');
      }
    } else if (/\.nds$/i.test(file.name)) {
      loadedKind = 'nds';
      const hdrBuf = new Uint8Array(await file.slice(0, 0x200).arrayBuffer());
      const header = parseNdsHeader(hdrBuf, file.size);
      const arm9Buf = new Uint8Array(
        await file.slice(header.arm9Offset, header.arm9Offset + header.arm9Size).arrayBuffer()
      );
      loadedNdsHeader = hdrBuf;
      loadedBytes = arm9Buf;
      ndsAnalysis = analyzeNdsArm9(header, arm9Buf);

      const { arm9Compressed, isShinyOffset, officialHook, rerollSites, warnings } = ndsAnalysis;
      romMeta.innerHTML = `
        <div class="meta-row"><dt>Console</dt><dd>G${header.gen ?? '4/5'} · Nintendo DS</dd></div>
        <div class="meta-row"><dt>Jeu détecté</dt><dd>${header.gameName ?? header.title}</dd></div>
        <div class="meta-row"><dt>ARM9</dt><dd>${arm9Compressed ? 'BLZ compressé' : 'Non compressé'} (${fmtSize(header.arm9Size)})</dd></div>
        <div class="meta-row"><dt>Taille ROM</dt><dd>${fmtSize(header.sizeBytes)}</dd></div>
      `;
      romMeta.classList.remove('hidden');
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

      if (warnings.length > 0) {
        romWarnings.innerHTML = warnings.map((w) => `<div>${w}</div>`).join('');
        romWarnings.classList.remove('hidden');
      }
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      loadedBytes = bytes;
      const isGbc =
        (bytes.length >= 0x150 && bytes[0x0104] === 0xce && bytes[0x0105] === 0xed) ||
        /\.gbc?$|\.gb$/i.test(file.name);
      loadedKind = isGbc ? 'gbc' : 'gba';

      if (loadedKind === 'gbc') {
        gbcAnalysis = analyzeGbcRom(bytes);
        const { header, randomCpuAddr, sites, warnings } = gbcAnalysis;
        romMeta.innerHTML = `
          <div class="meta-row"><dt>Console</dt><dd>G2 · Game Boy Color</dd></div>
          <div class="meta-row"><dt>Jeu détecté</dt><dd>${header.gameName ?? header.title}</dd></div>
          <div class="meta-row"><dt>Sites DVs</dt><dd>${sites.length} hook(s)</dd></div>
          <div class="meta-row"><dt>Taille</dt><dd>${fmtSize(header.sizeBytes)}</dd></div>
        `;
        romMeta.classList.remove('hidden');
        addrRandom.textContent =
          randomCpuAddr !== null ? `$${randomCpuAddr.toString(16).toUpperCase().padStart(4, '0')}` : 'Non trouvé';
        addrHook.textContent = sites.length > 0 ? fmtHexAddr(sites[0].offset) : 'Non trouvé';
        addrFree.textContent = sites.length > 0 ? fmtHexAddr(sites[0].freeSpaceOffset) : 'Non trouvé';
        if (warnings.length > 0) {
          romWarnings.innerHTML = warnings.map((w) => `<div>${w}</div>`).join('');
          romWarnings.classList.remove('hidden');
        }
      } else {
        gbaAnalysis = analyzeGbaRom(bytes);
        const { header, randomOffset, hookOffset, freeSpaceOffset, warnings } = gbaAnalysis;
        romMeta.innerHTML = `
          <div class="meta-row"><dt>Console</dt><dd>G3 · Game Boy Advance</dd></div>
          <div class="meta-row"><dt>Jeu détecté</dt><dd>${header.gameName ?? header.title}</dd></div>
          <div class="meta-row"><dt>Game Code</dt><dd>${header.gameCode} · ${header.region} (v1.${header.version})</dd></div>
          <div class="meta-row"><dt>Taille</dt><dd>${fmtSize(header.sizeBytes)}</dd></div>
        `;
        romMeta.classList.remove('hidden');
        addrRandom.textContent = fmtHexAddr(randomOffset);
        addrHook.textContent = fmtHexAddr(hookOffset);
        addrFree.textContent = fmtHexAddr(freeSpaceOffset);
        if (warnings.length > 0) {
          romWarnings.innerHTML = warnings.map((w) => `<div>${w}</div>`).join('');
          romWarnings.classList.remove('hidden');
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

function applyTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  btnTheme.textContent = dark ? 'Fond clair' : 'Fond noir';
  btnTheme.setAttribute('aria-pressed', String(dark));
  localStorage.setItem('shinyforge-theme', dark ? 'dark' : 'light');
}

applyTheme(localStorage.getItem('shinyforge-theme') === 'dark');

btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark');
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

document.querySelectorAll<HTMLButtonElement>('.preset').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.denom === 'custom') {
      denomInput.focus();
      denomInput.select();
      return;
    }
    denomInput.value = btn.dataset.denom ?? '100';
    updateRatePreview();
  });
});

denomInput.addEventListener('input', updateRatePreview);

document.querySelectorAll<HTMLButtonElement>('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    activeTab = tab.dataset.tab === 'diff' ? 'diff' : 'asm';
    document.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => {
      const isAct = t === tab;
      t.classList.toggle('is-active', isAct);
      t.setAttribute('aria-selected', String(isAct));
    });
    if (currentPatch) renderPatchViews(currentPatch);
  });
});

btnExportRom.addEventListener('click', () => {
  if (!currentPatch) return;
  const base = loadedName.replace(/\.(gba|gbc|gb|nds)$/i, '');
  const tag = Math.round(currentPatch.targetDenominator);
  const outName = `${base} [Shiny 1-${tag} Legal].${currentPatch.kind}`;
  if (currentPatch.kind === 'ctr' && currentPatch.ipsPatch) {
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
  if (!currentPatch?.ipsPatch) return;
  const base = loadedName.replace(/\.(gba|gbc|gb|nds)$/i, '');
  const tag = Math.round(currentPatch.targetDenominator);
  triggerDownloadBlob(
    new Blob([currentPatch.ipsPatch.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
    `${base}_shiny_1-${tag}.ips`
  );
});

updateRatePreview();

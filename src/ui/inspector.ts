// Pure DOM renderers for ROM metadata, warnings, ASM disassembly, and Hex Diff (zero innerHTML).

import type { AsmLine } from '../core/asm/thumb.ts';
import type { PatchHunk } from '../core/ips.ts';
import type { Locale } from '../i18n/catalog.ts';

function fmtBytes(bytes: Uint8Array, locale: Locale): string {
  const max = 24;
  const shown = Array.from(bytes.subarray(0, max), (b) => b.toString(16).padStart(2, '0')).join(' ');
  const unit = locale === 'en' ? 'B' : 'o';
  return bytes.length > max ? `${shown} … (+${bytes.length - max} ${unit})` : shown;
}

export function renderMetaList(
  container: HTMLElement,
  rows: { label: string; value: string; isCode?: boolean }[]
): void {
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const div = document.createElement('div');
    div.className = 'meta-row';
    const dt = document.createElement('dt');
    dt.textContent = row.label;
    const dd = document.createElement('dd');
    if (row.isCode) {
      const code = document.createElement('code');
      code.textContent = row.value;
      dd.appendChild(code);
    } else {
      dd.textContent = row.value;
    }
    div.append(dt, dd);
    frag.appendChild(div);
  }
  container.replaceChildren(frag);
  container.classList.remove('hidden');
}

export function renderWarningList(container: HTMLElement, warnings: string[]): void {
  if (warnings.length === 0) {
    container.replaceChildren();
    container.classList.add('hidden');
    return;
  }
  const frag = document.createDocumentFragment();
  for (const w of warnings) {
    const div = document.createElement('div');
    div.textContent = w;
    frag.appendChild(div);
  }
  container.replaceChildren(frag);
  container.classList.remove('hidden');
}

export function renderAsmTable(tbody: HTMLElement, lines: readonly AsmLine[]): void {
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const tr = document.createElement('tr');
    const tdOff = document.createElement('td');
    tdOff.className = 'col-off';
    tdOff.textContent = `0x${line.offset.toString(16).toUpperCase().padStart(6, '0')}`;
    const tdHex = document.createElement('td');
    tdHex.className = 'col-hex';
    tdHex.textContent = line.hex;
    const tdMnem = document.createElement('td');
    tdMnem.className = 'col-mnem';
    tdMnem.textContent = line.mnemonic;
    const tdCmt = document.createElement('td');
    tdCmt.className = 'col-cmt';
    tdCmt.textContent = line.comment ? `; ${line.comment}` : '';
    tr.append(tdOff, tdHex, tdMnem, tdCmt);
    frag.appendChild(tr);
  }
  tbody.replaceChildren(frag);
}

export interface InspectorIntegrityHashes {
  sourceLabel: string;
  sourceSha256: string | null;
  targetLabel: string;
  targetSha256: string | null;
  internalCheck?: string | null;
}

export function renderHexDiff(
  container: HTMLElement,
  hunks: readonly PatchHunk[],
  maxShow = 30,
  locale: Locale = 'fr',
  integrity?: InspectorIntegrityHashes | null
): void {
  const frag = document.createDocumentFragment();
  if (integrity && (integrity.sourceSha256 || integrity.targetSha256 || integrity.internalCheck)) {
    const details = document.createElement('details');
    details.className = 'diff-section';
    const summary = document.createElement('summary');
    summary.className = 'diff-header';
    summary.textContent =
      locale === 'en'
        ? 'SHA-256 — Independent integrity verification (optional)'
        : 'SHA-256 — Vérification indépendante d’intégrité (facultatif)';
    details.appendChild(summary);
    if (integrity.internalCheck) {
      const chk = document.createElement('div');
      chk.className = 'diff-line';
      chk.textContent = integrity.internalCheck;
      details.appendChild(chk);
    }
    if (integrity.sourceSha256) {
      const srcLine = document.createElement('div');
      srcLine.className = 'diff-line diff-del';
      srcLine.textContent = `${integrity.sourceLabel} : ${integrity.sourceSha256}`;
      details.appendChild(srcLine);
    }
    if (integrity.targetSha256) {
      const dstLine = document.createElement('div');
      dstLine.className = 'diff-line diff-add';
      dstLine.textContent = `${integrity.targetLabel} : ${integrity.targetSha256}`;
      details.appendChild(dstLine);
    }
    frag.appendChild(details);
  }
  const shown = hunks.slice(0, maxShow);
  const bytesWord = locale === 'en' ? 'bytes' : 'octets';
  for (const hunk of shown) {
    const sec = document.createElement('div');
    sec.className = 'diff-section';
    const hdr = document.createElement('div');
    hdr.className = 'diff-header';
    const span = document.createElement('span');
    span.textContent = hunk.label;
    const code = document.createElement('code');
    code.textContent = `0x${hunk.offset.toString(16).toUpperCase().padStart(6, '0')} · ${hunk.after.length} ${bytesWord}`;
    hdr.append(span, code);
    const del = document.createElement('div');
    del.className = 'diff-line diff-del';
    del.textContent = `- ${fmtBytes(hunk.before, locale)}`;
    const add = document.createElement('div');
    add.className = 'diff-line diff-add';
    add.textContent = `+ ${fmtBytes(hunk.after, locale)}`;
    sec.append(hdr, del, add);
    frag.appendChild(sec);
  }
  if (hunks.length > maxShow) {
    const more = document.createElement('p');
    more.className = 'rate-note';
    more.textContent =
      locale === 'en'
        ? `… and ${hunks.length - maxShow} more modified blocks (Randomizer).`
        : `… et ${hunks.length - maxShow} autres blocs modifiés (Randomiseur).`;
    frag.appendChild(more);
  }
  container.replaceChildren(frag);
}

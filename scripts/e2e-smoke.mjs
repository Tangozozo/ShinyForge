// Real-browser E2E smoke test for ShinyForge (serves production `dist/` via `vite preview`).
// Verifies: zero console/page errors, real Web Worker (Switch NSO0 + internal SHA-256),
// real file downloads (IPS32 & IPS), and optional SHA-256 inspector block on GBC.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/`;

function buildSyntheticGbcFixture() {
  const rom = new Uint8Array(64 * 1024);
  rom.fill(0x55, 0x4000, 0x7e00);
  rom.fill(0x55, 0x8000, 0xbe00);
  rom.fill(0x55, 0xc000, 0xfe00);
  rom.set([0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b], 0x0104);
  const title = 'PM_CRYSTAL';
  for (let i = 0; i < title.length; i++) rom[0x0134 + i] = title.charCodeAt(i);
  rom[0x0143] = 0xc0;
  rom.set(
    [0xc5, 0xf0, 0x04, 0x47, 0xf0, 0xe1, 0x88, 0xe0, 0xe1, 0xf0, 0x04, 0x47, 0xf0, 0xe2, 0x98, 0xe0, 0xe2, 0xc1, 0xc9],
    0x2f79
  );
  rom.set([0xcd, 0x79, 0x2f, 0x47, 0xcd, 0x79, 0x2f, 0x4f], 0x4920);
  rom.set([0xcd, 0x8c, 0x2f, 0x47, 0xcd, 0x8c, 0x2f, 0x4f], 0x8410);
  let sum = 0;
  for (let i = 0; i < rom.length; i++) {
    if (i === 0x014e || i === 0x014f) continue;
    sum = (sum + rom[i]) & 0xffff;
  }
  rom[0x014e] = (sum >> 8) & 0xff;
  rom[0x014f] = sum & 0xff;
  return rom;
}

function buildSyntheticSwitchNsoFixture() {
  const text = new Uint8Array(0x3000);
  const tv = new DataView(text.buffer);
  const fnOff = 0x2000;
  // SwSh-style IsRareColor (< 16)
  [0x4a010008, 0x4a484108, 0x7100411f, 0x1a9f27e0, 0xd65f03c0].forEach((w, i) =>
    tv.setUint32(fnOff + i * 4, w, true)
  );
  // BL from 0x10a4 -> 0x2000
  const blWord = (0x94000000 | (((fnOff - 0x10a4) >> 2) & 0x03ffffff)) >>> 0;
  tv.setUint32(0x10a4, blWord, true);
  [0x37000b40, 0x3940d668, 0x110006b5, 0x6b0802bf, 0x54fffde3].forEach((w, i) =>
    tv.setUint32(0x10a8 + i * 4, w, true)
  );
  const nso = new Uint8Array(0x100 + text.length);
  const nv = new DataView(nso.buffer);
  for (let i = 0; i < 4; i++) nso[i] = 'NSO0'.charCodeAt(i);
  nv.setUint32(0x0c, 0x08, true); // textHashCheck flag, uncompressed
  nv.setUint32(0x10, 0x100, true);
  nv.setUint32(0x14, 0, true);
  nv.setUint32(0x18, text.length, true);
  nv.setUint32(0x60, text.length, true);
  for (let i = 0; i < 20; i++) nso[0x40 + i] = 0xc0 + i;
  nso.set(createHash('sha256').update(text).digest(), 0xa0);
  nso.set(text, 0x100);
  return nso;
}

function writeThumbBl(buf, fromOff, targetOff) {
  const rel = (targetOff - (fromOff + 4)) >> 1;
  const hi = 0xf000 | ((rel >> 11) & 0x7ff);
  const lo = 0xf800 | (rel & 0x7ff);
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  v.setUint16(fromOff, hi, true);
  v.setUint16(fromOff + 2, lo, true);
}

function buildSyntheticNdsG4Fixture() {
  const rom = new Uint8Array(0xc000); // 0x4000 header/pad + 0x8000 arm9
  const arm9 = rom.subarray(0x4000, 0xc000);
  arm9.set([0x21, 0x06, 0xc0, 0xde, 0xde, 0xc0, 0x06, 0x21], 0xbbc);
  const sdkStr =
    '[SDK+NINTENDO:DWC2.2.30008.080630.1906_DWC_2_2_PLUS8]\0[SDK+NINTENDO:BACKUP]\0[SDK+UBIQUITOUS:CPS]\0[SDK+UBIQUITOUS:SSL]\0[SDK+Abiosso:libVCT]\0';
  for (let i = 0; i < sdkStr.length; i++) arm9[0xbc4 + i] = sdkStr.charCodeAt(i);
  arm9.set([0x08, 0xb5, 0x04, 0x48, 0x00, 0x68], 0x4600);
  new DataView(arm9.buffer, arm9.byteOffset, arm9.byteLength).setUint32(0x4614, 0x021c0974, true);
  arm9.set([0x08, 0xb5, 0x01, 0x21], 0x4700);
  writeThumbBl(arm9, 0x4704, 0x4618);
  arm9.set([0x00, 0x1d, 0x08, 0xbd], 0x4708);
  const base = 0x5000;
  arm9.set([0x0c, 0x98, 0x00, 0x28, 0x07, 0xd1], base);
  writeThumbBl(arm9, base + 6, 0x4200);
  arm9.set([0x04, 0x1c], base + 10);
  writeThumbBl(arm9, base + 12, 0x4200);
  arm9.set([0x00, 0x04, 0x20, 0x43, 0x0d, 0x90, 0x28, 0x1c, 0x00, 0x21, 0x0d, 0xaa], base + 16);
  writeThumbBl(arm9, base + 28, 0x5800);

  const hv = new DataView(rom.buffer);
  for (const [off, s] of [[0x00, 'POKEMON PL'], [0x0c, 'CPUF'], [0x10, '01']]) {
    for (let i = 0; i < s.length; i++) rom[off + i] = s.charCodeAt(i);
  }
  hv.setUint32(0x20, 0x4000, true);
  hv.setUint32(0x24, 0x02000800, true);
  hv.setUint32(0x28, 0x02000000, true);
  hv.setUint32(0x2c, 0x8000, true);
  return rom;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until preview server is listening
    }
    await delay(200);
  }
  throw new Error(`Preview server did not respond on ${url} within ${timeoutMs}ms.`);
}

async function main() {
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium');
    process.exit(1);
  }

  const tmpDir = mkdtempSync(join(tmpdir(), 'shinyforge-e2e-'));
  const gbcPath = join(tmpDir, 'crystal_fixture.gbc');
  const nsoPath = join(tmpDir, 'main');
  const ndsPath = join(tmpDir, 'platine_fixture.nds');
  const ndsFixture = buildSyntheticNdsG4Fixture();
  writeFileSync(gbcPath, buildSyntheticGbcFixture());
  writeFileSync(nsoPath, buildSyntheticSwitchNsoFixture());
  writeFileSync(ndsPath, ndsFixture);

  const server = spawn(
    process.execPath,
    ['./node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { stdio: 'pipe' }
  );

  let browser;
  try {
    await waitForServer(URL);
    browser = await playwright.chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
    });
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();

    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(URL, { waitUntil: 'networkidle' });

    // 0. Config Undo / Redo / Reset (BL-12)
    assert.equal(await page.locator('#btn-undo-cfg').isDisabled(), true, 'Undo must start disabled');
    assert.equal(await page.locator('#btn-redo-cfg').isDisabled(), true, 'Redo must start disabled');
    await page.click('[data-profile="shasse"]'); // sets denom=512
    assert.equal(await page.locator('#denom-input').inputValue(), '512');
    assert.equal(await page.locator('#btn-undo-cfg').isDisabled(), false, 'Undo must enable after change');
    await page.click('#btn-undo-cfg');
    assert.equal(await page.locator('#denom-input').inputValue(), '100');
    assert.equal(await page.locator('#btn-redo-cfg').isDisabled(), false, 'Redo must enable after undo');
    await page.click('#btn-redo-cfg');
    assert.equal(await page.locator('#denom-input').inputValue(), '512');
    // Keyboard shortcuts Ctrl+Z / Ctrl+Y (outside input fields)
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#denom-input').inputValue(), '100');
    await page.keyboard.press('Control+y');
    assert.equal(await page.locator('#denom-input').inputValue(), '512');
    await page.click('#btn-reset-cfg');
    assert.equal(await page.locator('#denom-input').inputValue(), '100');

    // 1. Switch NSO0 -> real Web Worker (`patch.worker.ts`) + internal SHA-256 + IPS32 download
    await page.setInputFiles('#file-input', nsoPath);
    await page.waitForFunction(() => {
      const btn = document.getElementById('btn-export-rom');
      return btn && !btn.disabled && (btn.textContent || '').includes('.ips');
    });

    const [nxDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-rom'),
    ]);
    const nxFile = await nxDownload.path();
    assert.ok(nxFile, 'Switch IPS32 download path missing');
    const nxBytes = readFileSync(nxFile);
    assert.equal(new TextDecoder().decode(nxBytes.subarray(0, 5)), 'IPS32');
    assert.equal(new TextDecoder().decode(nxBytes.subarray(nxBytes.length - 4)), 'EEOF');

    // 2. GBC fixture -> Compat badge + Hex Diff SHA-256 inspector + real IPS download
    await page.setInputFiles('#file-input', gbcPath);
    await page.waitForFunction(() => {
      const meta = document.getElementById('rom-meta')?.textContent || '';
      const btn = document.getElementById('btn-export-ips');
      return meta.includes('Game Boy Color') && btn && !btn.disabled;
    });
    const gbcMetaText = (await page.locator('#rom-meta').textContent()) || '';
    assert.match(gbcMetaText, /Validé émulateur|Emulator validated/, 'GBC Cristal compat validation badge missing');

    await page.click('.sheet-drawer-summary');
    await page.click('[data-tab="diff"]');
    await page.waitForSelector('#diff-body details.diff-section');

    // Verify real Chromium CSS collapsed -> expanded behavior & 64-char SHA-256 hex lines
    const detailsEl = page.locator('#diff-body details.diff-section');
    assert.equal(await detailsEl.evaluate((el) => el.open), false, '<details> must start collapsed');
    await page.click('#diff-body details.diff-section summary');
    assert.equal(await detailsEl.evaluate((el) => el.open), true, '<details> must open on click');
    const srcLine = detailsEl.locator('.diff-line.diff-del');
    const dstLine = detailsEl.locator('.diff-line.diff-add');
    assert.equal(await srcLine.isVisible(), true, 'Source SHA-256 line must be visibly rendered');
    assert.equal(await dstLine.isVisible(), true, 'Target SHA-256 line must be visibly rendered');
    const srcBox = await srcLine.boundingBox();
    const dstBox = await dstLine.boundingBox();
    assert.ok(srcBox && srcBox.width > 50 && srcBox.height > 8, 'Source SHA-256 box must have real CSS dimensions');
    assert.ok(dstBox && dstBox.width > 50 && dstBox.height > 8, 'Target SHA-256 box must have real CSS dimensions');
    assert.match((await srcLine.textContent()) || '', /[0-9a-f]{64}/i);
    assert.match((await dstLine.textContent()) || '', /[0-9a-f]{64}/i);

    const [ipsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-ips'),
    ]);
    const ipsFile = await ipsDownload.path();
    assert.ok(ipsFile, 'GBC IPS download path missing');
    const ipsBytes = readFileSync(ipsFile);
    assert.equal(new TextDecoder().decode(ipsBytes.subarray(0, 5)), 'PATCH');
    assert.equal(new TextDecoder().decode(ipsBytes.subarray(ipsBytes.length - 3)), 'EOF');

    // 3. NDS G4 fixture -> real NDS Web Worker + streaming .nds download (exact size preserved)
    await page.setInputFiles('#file-input', ndsPath);
    await page.waitForFunction(() => {
      const btn = document.getElementById('btn-export-rom');
      return btn && !btn.disabled && (btn.textContent || '').includes('.nds');
    });
    const [ndsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-rom'),
    ]);
    const ndsOutPath = await ndsDownload.path();
    assert.ok(ndsOutPath, 'NDS patched ROM download path missing');
    const ndsOutBytes = readFileSync(ndsOutPath);
    assert.equal(ndsOutBytes.length, ndsFixture.length, 'Streamed NDS ROM must preserve exact byte size');

    assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join(' | ')}`);
    console.log('E2E smoke passed: Switch Worker (NSO0+SHA-256/IPS32), GBC (CSS <details> SHA-256/IPS), NDS Worker (streaming .nds).');
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

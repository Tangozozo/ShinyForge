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
  writeFileSync(gbcPath, buildSyntheticGbcFixture());
  writeFileSync(nsoPath, buildSyntheticSwitchNsoFixture());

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

    // 2. GBC fixture -> Hex Diff SHA-256 inspector + real IPS download
    await page.setInputFiles('#file-input', gbcPath);
    await page.waitForFunction(() => {
      const btn = document.getElementById('btn-export-ips');
      return btn && !btn.disabled;
    });

    await page.click('.sheet-drawer-summary');
    await page.click('[data-tab="diff"]');
    await page.waitForSelector('#diff-body details.diff-section');
    await page.click('#diff-body details.diff-section summary');
    const shaText = await page.locator('#diff-body details.diff-section').textContent();
    assert.ok(shaText && shaText.includes('SHA-256'), 'Optional SHA-256 inspector block missing');

    const [ipsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-export-ips'),
    ]);
    const ipsFile = await ipsDownload.path();
    assert.ok(ipsFile, 'GBC IPS download path missing');
    const ipsBytes = readFileSync(ipsFile);
    assert.equal(new TextDecoder().decode(ipsBytes.subarray(0, 5)), 'PATCH');
    assert.equal(new TextDecoder().decode(ipsBytes.subarray(ipsBytes.length - 3)), 'EOF');

    assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join(' | ')}`);
    console.log('E2E smoke passed: real Web Worker (NSO0 + SHA-256), IPS32 download, GBC IPS download & SHA-256 inspector.');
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

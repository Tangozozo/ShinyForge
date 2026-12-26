// Zero-dependency UI, Accessibility (WCAG 2.2), and Security (P0) smoke tests.
// Runs automatically in `npm test` and CI before every GitHub Pages deployment.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTsFiles(full));
    else if (ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('Smoke Security P0: strict CSP, zero external origins, and zero innerHTML across src/', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /worker-src 'self'/);
  assert.doesNotMatch(html, /https?:\/\/fonts\.googleapis\.com/i);

  for (const file of walkTsFiles(path.join(ROOT, 'src'))) {
    const code = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(code, /\.innerHTML\s*=/, `innerHTML interdit dans ${file}`);
    assert.doesNotMatch(code, /outerHTML\s*=/, `outerHTML interdit dans ${file}`);
    assert.doesNotMatch(code, /insertAdjacentHTML/, `insertAdjacentHTML interdit dans ${file}`);
  }
});

test('Smoke UI Contract: every DOM ID queried in src/main.ts exists in index.html', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mainTs = fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf8');

  const htmlIds = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]));
  const queriedIds = new Set([
    ...Array.from(mainTs.matchAll(/\$<[^>]+>\('([^']+)'\)/g), (m) => m[1]),
    ...Array.from(mainTs.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]),
  ]);

  assert.ok(queriedIds.size >= 25, `Attendu >= 25 IDs DOM dans main.ts, trouvé ${queriedIds.size}`);
  for (const id of queriedIds) {
    assert.ok(htmlIds.has(id), `ID DOM "#${id}" référencé par src/main.ts mais absent de index.html`);
  }
});

test('Smoke WCAG 2.2 & Tabs: tablist, panels, live regions, and safe default checkbox states', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  // Every data-mode button has a matching panel (#panel-<name>)
  const modeNames = Array.from(html.matchAll(/data-mode="([^"]+)"/g), (m) => m[1]);
  assert.deepEqual(modeNames, ['roms', 'fangame']);
  for (const m of modeNames) {
    assert.match(html, new RegExp(`id="panel-${m}"`), `Panneau #panel-${m} manquant`);
  }

  // Fangame selector covers Rejuvenation, Reborn & Infinite Fusion
  const fangameIds = Array.from(html.matchAll(/data-fangame="([^"]+)"/g), (m) => m[1]);
  assert.deepEqual(fangameIds, ['rejuvenation', 'reborn', 'infinite-fusion']);

  // Every data-tab button has a matching panel (#tab-<name>)
  const tabNames = Array.from(html.matchAll(/data-tab="([^"]+)"/g), (m) => m[1]);
  assert.deepEqual(tabNames, ['guide', 'guide-nx', 'asm', 'diff']);
  for (const t of tabNames) {
    assert.match(html, new RegExp(`id="tab-${t}"`), `Panneau #tab-${t} manquant`);
  }

  // WCAG 2.2 live regions present
  assert.match(html, /class="rate-summary"[^>]*aria-live="polite"/);
  assert.match(html, /id="ready-banner"[^>]*aria-live="polite"/);
  assert.match(html, /id="rom-warnings"[^>]*role="alert"/);

  // Shiny-lock bypass checkbox MUST be unchecked by default (legality invariant)
  const lockCheckbox = html.match(/<input[^>]*id="chk-unlock-locks"[^>]*>/);
  assert.ok(lockCheckbox, 'Case #chk-unlock-locks introuvable');
  assert.doesNotMatch(lockCheckbox[0], /\bchecked\b/, 'chk-unlock-locks doit être décochée par défaut');
});

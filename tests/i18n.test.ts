// Phase 8 i18n & accessibility tests: strict FR/EN key parity, index.html data-i18n contract,
// locale detection, and prefers-reduced-motion CSS presence.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { detectInitialLocale, I18N, t, type I18nKey } from '../src/i18n/catalog.ts';

const ROOT = process.cwd();

test('Phase 8 i18n: FR and EN dictionaries have exact key parity and every index.html data-i18n key exists', () => {
  const frKeys = Object.keys(I18N.fr).sort();
  const enKeys = Object.keys(I18N.en).sort();
  assert.deepEqual(frKeys, enKeys);

  for (const k of frKeys as I18nKey[]) {
    assert.ok(t('fr', k).trim().length > 0, `Empty FR string for ${k}`);
    assert.ok(t('en', k).trim().length > 0, `Empty EN string for ${k}`);
  }

  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const htmlKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(htmlKeys.length >= 15, 'Expected data-i18n attributes in index.html');
  for (const key of htmlKeys) {
    assert.ok(key in I18N.fr, `data-i18n="${key}" missing from I18N.fr`);
    assert.ok(key in I18N.en, `data-i18n="${key}" missing from I18N.en`);
  }
});

test('Phase 8 UX & Motion: detectInitialLocale (single + navigator.languages), bilingual guides & prefers-reduced-motion', () => {
  assert.equal(detectInitialLocale('en', 'fr-FR'), 'en');
  assert.equal(detectInitialLocale('fr', 'en-US'), 'fr');
  assert.equal(detectInitialLocale(null, 'fr-CA'), 'fr');
  assert.equal(detectInitialLocale(null, 'en-US'), 'en');
  assert.equal(detectInitialLocale(null, 'ja-JP'), 'en');
  assert.equal(detectInitialLocale(null, ['en-GB', 'fr-FR']), 'en');
  assert.equal(detectInitialLocale(null, ['de-DE', 'fr-CH', 'en-US']), 'fr');
  assert.equal(detectInitialLocale(null, ['es-ES', 'ja-JP']), 'en');

  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.equal((html.match(/data-lang="fr"/g) ?? []).length, 2, 'Expected FR 3DS & Switch guides');
  assert.equal((html.match(/data-lang="en"/g) ?? []).length, 2, 'Expected EN 3DS & Switch guides');

  const css = readFileSync(join(ROOT, 'src', 'style.css'), 'utf8');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

# ShinyForge — Audit de Sécurité & Modèle de Plugins (`SECURITY_AUDIT.md`)

_Date : 2026-12-23 · Périmètre : cœur binaire, plugins, UI/DOM, Web Worker, CSP/Headers, Service Worker, CI/CD._

## 1. Surface d'attaque & posture générale
- **Exécution 100 % locale** : zéro backend, zéro télémétrie, zéro dépendance runtime (`package.json` ne contient que `typescript` et `vite` en `devDependencies`).
- **DOM / XSS** : **zéro** `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` dans tout `src/` (vérifié automatiquement par `tests/smoke.test.ts`).
- **CSP `<meta>` (`index.html:7-10`)** : `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; manifest-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`.

## 2. Modèle de sécurité des plugins (`src/core/plugins/`)

### Fonctionnement réel
- **Plugins statiques compilés uniquement** : aucun chargement dynamique de plugins tiers (`import()`, scripts utilisateur, manifestes distants). Les 4 plugins (`gba-cfru`, `gba-pokeemerald`, `nds-boundless-bw2`, `nds-drayano`) sont importés statiquement dans `src/core/plugins/registry.ts` et audités avec le code principal.
- **Pas de sandbox JS dynamique nécessaire aujourd'hui**, mais si un système de plugins externes devait être ajouté un jour, il **ne pourrait pas** s'exécuter dans le même contexte JS (risque XSS/exfiltration total) et devrait être déclaratif (signatures/offsets JSON sans code arbitraire) ou isolé dans un Web Worker dédié sans accès DOM.

### Durcissement appliqué à la frontière des plugins
| Risque identifié en audit | Correction appliquée | Preuve |
|---|---|---|
| `analyzeGbaRom` faisait confiance aux offsets retournés par un plugin GBA sans contrôle de bornes/alignement/chevauchement ni check `findRomPointerIntoRange`. | Ajout de `validateGbaPluginData()` dans `src/core/gba/patcher.ts` : vérifie alignement pair/4 octets, bornes `bytes.length`, fenêtre `>= 8 o`, non-chevauchement et pointeurs ROM. | `src/core/gba/patcher.ts:285-315` |
| `analyzeNdsArm9` acceptait `det.data.isShinyOffset` du plugin Drayano sans bornage. | Vérification `Number.isInteger` et `0 <= offset < arm9Dec.length` avant utilisation. | `src/core/nds/patcher.ts:601-615` |
| `patchNdsArm9` passait les buffers originaux mutables au plugin Boundless B2 et ne validait pas ses `hunks` avant retour. | Copie défensive `headerBytes.slice()`, `arm9Raw.slice()`, `arm9Dec` + validation `normalizeHunks(pluginResult.hunks, analysis.header.sizeBytes)`. | `src/core/nds/patcher.ts:680-690` |

## 3. Durcissements sécurité binaire, entrées & navigateur
- **Anti-bombes de décompression & OOM** :
  - BLZ (`src/core/nds/blz.ts`) : plafonds stricts (16 Mo NDS, 32 Mo 3DS, 8 Mo overlays) + correction du remplissage systématique de `literalMap` sans `trackOffsets` (évite l'allocation de millions d'entrées `Map` sur un `code.bin` 3DS).
  - LZ4 (`src/core/nx/lz4.ts`) : plafond adaptatif 128 Mo / 64 Mo mobile + rejet des tailles non entières/`NaN`.
  - `.3ds` (`src/main.ts`) : contrôle `info.codeSizeInFile <= MAX_3DS_CODE_BYTES` ajouté avant `file.slice()`.
- **Anti-DoS pile (Stack Overflow)** : parcours NitroFS FNT (`src/core/nds/narc.ts`) converti en pile itérative (testé sur chaîne de 3 000 répertoires).
- **Anti-Zip Slip / Path Traversal** : `buildStoredZip` (`src/core/zip.ts`) normalise `\` et rejette `..`, `.`, chemins vides et dépassements ZIP32. `sanitizeFilenamePart` (`src/ui/export-helpers.ts`) assainit les seeds dans les noms de fichiers téléchargés.
- **Service Worker (`public/sw.js`)** : promesses `cache.put()` encadrées par `event.waitUntil(...).catch(() => {})` et version de cache incrémentée (`shinyforge-v5.1.4`).

## 4. Risques résiduels documentés (limites connues)
1. **GitHub Pages ignore `public/_headers`** : les en-têtes HTTP `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `COOP`, `COEP` et `Permissions-Policy` ne sont actifs que sur un hébergeur compatible (Cloudflare Pages / Netlify), pas sur GitHub Pages. La `<meta>` CSP et `<meta name="referrer">` restent actives partout.
2. **H hashes non vérifiés sur 3DS / Switch** : les SHA-256 internes ExeFS (3DS) et NSO0 `.text` (Switch) ne sont pas encore contrôlés avant analyse.
3. **CI/CD** : actions épinglées par SHA complet, `permissions` minimales, `npm audit --audit-level=high` et CodeQL actifs.

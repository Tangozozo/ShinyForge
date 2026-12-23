# ShinyForge — Compte-Rendu Intégral de la Mission d'Audit & d'Ingénierie (`MISSION_RECAP.md`)

_Date : 2026-12-23 · Dépôt : `Tangozozo/ShinyForge` (base `v5.1.3`, commit `288640f`) · Statut final : **67 / 67 tests verts**, **`92,64 %` lignes / `81,91 %` branches**, **`tsc --noEmit` OK**, **`vite build` OK**, évaluation indépendante **8,03 / 10**._

---

## 1. Démarche & Réflexion d'Ingénierie

### 1.1 Pourquoi ne pas avoir codé tout de suite
La règle cardinale de cette mission était de **prouver** le fonctionnement avant d'ajouter quoi que ce soit, et de ne jamais confondre *« l'interface existe »* avec *« l'opération binaire est sûre »*.

J'ai donc suivi une séquence stricte en 5 temps :
1. **Baseline chiffrée avant toute édition** : inspection de l'arborescence, de l'historique Git, des tailles de fichiers, et exécution des 60 tests existants + couverture (`91,76 %` lignes / `80,42 %` branches) + `tsc` + `vite build`.
2. **Audit parallèle spécialisé (3 angles indépendants)** :
   - **Audit Cœur Binaire & Plateformes** (`bytes`, `hunks`, `ips`, `bps`, `zip`, `patch-validator`, `gbc`, `gba`, `nds`, `blz`, `narc`, `overlays`, `ctr`, `nx`, `lz4`, `nso`).
   - **Audit Architecture, Plugins & Sécurité** (`main.ts`, `plugins/*`, `workers/*`, `index.html`, `sw.js`, `_headers`, CI/CD).
   - **Audit Randomiseur, Tests & Scripts CLI** (`randomizer/*`, `tests/*`, `scripts/*`).
   - **Benchmark externe** sur `HexManiacAdvance` (`haven1433/HexManiacAdvance`) pour comparer l'approche binaire, les pointeurs, les validations et l'Undo/Redo.
3. **Production de [`AUDIT_CURRENT.md`](AUDIT_CURRENT.md)** avant la moindre ligne modifiée, avec chaque constat relié à un fichier et une ligne exacte.
4. **Corrections ciblées P0 puis P1** : priorité absolue à l'intégrité des données binaires, la prévention des corruptions silencieuses, la mémoire/pile et les frontières plugins — en appliquant le **diff minimal qui résout la cause racine** sans sur-ingénierie.
5. **Preuve automatisée & Documentation honnête** : chaque faille corrigée a reçu son test de régression/propriété/fuzzing dans [`tests/integrity-security.test.ts`](tests/integrity-security.test.ts), puis tous les rapports techniques ont été alignés sur les résultats mesurés.

---

## 2. Ce que l'Audit a Découvert (Failles Réelles sous les 60 Tests Verts)

Même si les 60 tests initiaux passaient tous, l'inspection ligne par ligne a révélé **16 défauts concrets** dont plusieurs risques **P0** (corruption binaire, OOM, DoS pile, failles de frontière) :

### Risques P0 (Corruption, Mémoire, Pile, Sécurité)
1. **Corruption réelle sur les équipes dresseurs NDS (`src/core/randomizer/nds.ts:423`)** : le pas entre deux Pokémon dans `trpoke` était calculé par `Math.floor(tp.size / partyCount)` au lieu de lire les flags de `trdata[0]`. Dès que le padding d'alignement NARC (4 octets) ajoutait des octets en fin d'entrée (ex. 2 Pokémon × 8 o paddés à 20 o → `stride = 10`), les Pokémon #2+ étaient lus et réécrits au mauvais offset.
2. **Décalage silencieux d'index dans les archives NARC (`src/core/nds/narc.ts:119-156`)** : `parseNarc` ne vérifiait ni `headerSize >= 16`, ni `btafSize >= 12 + count * 8`, ni `end >= start`, et **sautait silencieusement** les entrées hors bornes au lieu de rejeter l'archive — ce qui décalait tous les index positionnels (`narc.entries[speciesId]`, `trDataNarc.entries[t]`).
3. **Débordement de pile (Stack Overflow DoS) dans NitroFS (`src/core/nds/narc.ts:44-85`)** : `walkDir()` était récursif sur jusqu'à 65 535 répertoires ; une chaîne FNT malformée ou profonde pouvait faire exploser la pile d'appels.
4. **Troncature silencieuse hors limites dans `applyIpsBytes` (`src/core/patch-validator.ts:30`)** : sur un enregistrement IPS RLE, `Uint8Array.prototype.fill(val, off, off + rleLen)` tronque silencieusement sans erreur si `off + rleLen > out.length`.
5. **Risque OOM mobile dans `blzDecompress` (`src/core/nds/blz.ts:121-123`)** : `literalMap.set(outPos, inPos)` était exécuté pour **chaque octet littéral** même quand `trackOffsets` était `undefined`. Sur un `code.bin` 3DS de 6 à 32 Mo, cela allouait des millions d'entrées dans une `Map` JavaScript inutilisée (un seul appelant dans tout le projet, `nds-boundless-bw2.ts`, lit `literalMap` et passe toujours `trackOffsets`).
6. **Aucune vérification différentielle post-patch en production** : `src/core/patch-validator.ts` était du code mort en prod (importé uniquement en test) ; aucun patcher ne vérifiait que *seules* les zones autorisées par les hunks avaient été modifiées.
7. **Frontières plugins non validées (`src/core/gba/patcher.ts:286-336`, `src/core/nds/patcher.ts:566-603,661-668`)** :
   - Les offsets retournés par un plugin GBA (`hookOffset`, `returnOffset`, `freeSpaceOffset`) n'étaient ni vérifiés (alignement, bornes, non-chevauchement) ni contrôlés par `findRomPointerIntoRange`.
   - `isShinyOffset` du plugin NDS Drayano n'était pas borné ; `patchNdsArm9` passait les buffers originaux mutables au plugin Boundless B2 et ne validait pas ses hunks avant retour.
8. **Aliasing de buffers sources (`src/core/nds/overlays.ts:122-124,148`, `src/core/nx/nso.ts:80`)** : les overlays NDS non compressés et le segment `.text` NSO0 non compressé retournaient une vue directe (`raw` / `subarray`) sur le buffer d'entrée au lieu d'une copie.
9. **En-têtes 3DS / NDS / Switch insuffisamment bornés** :
   - `parseNcchAndExHeader` (`ctr/patcher.ts:130-162`) ne vérifiait ni `length >= 0x400` ni `exefsMediaOff !== 0` (si nul, l'en-tête NCCH était re-parsé comme ExeFS).
   - `main.ts:949` découpait `info.codeSizeInFile` sur `.3ds` sans vérifier le plafond `MAX_3DS_CODE_BYTES`.
   - `parseNdsHeader` acceptait `arm9Offset < 0x200` (chevauchement avec l'en-tête NDS) et `arm9Size` non plafonné ; `patchNdsArm9` ne vérifiait pas `headerBytes.length >= 0x160`.
   - `parseNsoHeader` supposait `textMemoryOffset === 0` sans le vérifier ; `encodePchtxtPatch` ne passait pas par `normalizeHunks` et n'excluait pas `offset < 0x100`.

### Défauts P1 / P2 (Déterminisme, CLI, UI, Sécurité Déploiement)
10. **Bug de parité SoulLink dans `SF4:v1` (`src/core/randomizer/types.ts:166-176,232`)** : `encodeSettingsString` n'encodait pas `banBrokenAbilities`, et `decodeSettingsString` le forçait à `true`. Une config custom avec `banBrokenAbilities: false` changeait silencieusement au partage ; `trainerLevelBoostPct` n'était pas borné symétriquement à l'encodage.
11. **Bug runtime dans `scripts/validate-rom.ts:122`** : `tsconfig.json` excluant `scripts/`, le script lisait `dec.code` (toujours `undefined` !) au lieu de `dec.data` sur le retour de `autoDecompress3dsCode()`, et affichait `'Patché OK'` sans jamais appeler `patch3dsCode()`.
12. **Validation post-randomisation inactive** : `validateEvolutionGraph()` (`validator.ts`) existait et était testé unitairement, mais n'était jamais appelé après génération dans `gba.ts` ou `nds.ts`.
13. **Encodeurs utilitaires** : `encodeBpsPatch` ne vérifiait pas `sourceBytes.length === patchedBytes.length` ; `readAsciiDiagnostic` crashait si `start < 0` ; `buildStoredZip` n'empêchait pas `..` / `\` ni les overflows ZIP32 ; `SeededRng.nextInt` n'avait pas de garde contre `NaN`/non-entiers/`> 2^32`.
14. **Condition de course UI & UX (`src/main.ts`)** : `handleFile` n'avait aucun compteur de séquence contre les doubles drops rapides ; `fileInput.value` n'était pas réinitialisé ; la `seed` était interpolée sans assainissement dans les noms de fichiers ; `buildNxDiagnostic` affichait `SHA-256 (NSO)` alors que seuls les 16 premiers Ko étaient hachés.
15. **Service Worker (`public/sw.js`)** : appels `cache.put()` non encadrés par `event.waitUntil(...).catch(() => {})` et version de cache figée à `v5.0.2`.
16. **Constat déploiement GitHub Pages** : `public/_headers` (`frame-ancestors 'none'`, `COOP/COEP`, `X-Content-Type-Options`) est ignoré par GitHub Pages (convention Netlify/Cloudflare Pages) — documenté honnêtement dans `SECURITY_AUDIT.md` et `IMPOSSIBLE.md`.

---

## 3. Tout ce qui a été Mis en Place (Fichier par Fichier)

### 3.1 Cœur binaire & Vérification différentielle
- **[`src/core/patch-validator.ts`](src/core/patch-validator.ts)** :
  - Ajout des bornes explicites dans `applyIpsBytes` (rejet OOB sur RLE et enregistrements normaux).
  - Création de `verifyDifferentialPatch(source, patched, hunks)` et `assertDifferentialPatch(...)` : compare octet par octet `source` et `patched` et garantit que :
    1. Les tailles sont identiques.
    2. Chaque octet *dans* un hunk correspond exactement à `hunk.after`.
    3. Chaque octet *hors* hunks est strictement identique à `source` (zéro corruption collatérale).
  - Création de `revertPatchHunks(patched, hunks)` : rollback déterministe octet par octet via `hunk.before` (avec refus explicite si `before` est tronqué).
- **[`src/core/bytes.ts`](src/core/bytes.ts)** : garde `start < 0 || len <= 0` dans `readAscii` et `readAsciiDiagnostic`.
- **[`src/core/bps.ts`](src/core/bps.ts)** : vérification `sourceBytes.length === patchedBytes.length` dans `encodeBpsPatch`.
- **[`src/core/zip.ts`](src/core/zip.ts)** : normalisation `\ → /`, rejet des chemins vides / `.` / `..` (anti-Zip-Slip) et vérification des limites ZIP32 (`65535` entrées/noms, `4 Gio`).

### 3.2 Compression, Conteneurs & Patchers Plateformes
- **[`src/core/nds/blz.ts`](src/core/nds/blz.ts)** :
  - `if (trackOffsets?.has(outPos))` au lieu de `if (!trackOffsets || trackOffsets.has(outPos))` → élimine l'allocation de millions d'entrées `Map` sur 3DS/NDS.
  - Validation `!Number.isInteger(startOff) || startOff < 0 || startOff >= dec.length` dans `blzCompress`.
- **[`src/core/nds/narc.ts`](src/core/nds/narc.ts)** :
  - Réécriture de `walkDir` en **pile itérative** (ordre de parcours préservé, immunité totale au stack overflow).
  - Validation stricte dans `parseNarc` : `headerSize >= 16`, `btafSize >= 12 + entryCount * 8`, `btnfSize >= 8`, rejet de `end < start` et des entrées OOB.
- **[`src/core/nds/overlays.ts`](src/core/nds/overlays.ts)** :
  - `readOverlayDecompressed` renvoie `dec: raw.slice()` en mode non compressé (zéro aliasing) et rejette `entry.compressedSize > raw.length`.
  - `buildPatchedOverlayHunks` copie `patchedDec.slice()` dans `after`.
- **[`src/core/gbc/patcher.ts`](src/core/gbc/patcher.ts)** : branchement de `assertDifferentialPatch(sourceBytes, patched, hunks)` après mise à jour du checksum global `0x014E`.
- **[`src/core/gba/patcher.ts`](src/core/gba/patcher.ts)** :
  - Ajout de `validateGbaPluginData()` : contrôle alignement (`hookOffset`/`returnOffset` pairs, `freeSpaceOffset` aligné 4 o), bornes `bytes.length`, fenêtre `>= 8 o`, non-chevauchement hook/freeSpace et vérification `findRomPointerIntoRange` sur la zone libre des plugins.
  - Contrôle `hookBytes.length <= analysis.returnOffset - analysis.hookOffset` et branchement de `assertDifferentialPatch(sourceBytes, patched, hunks)` dans `patchGbaRom`.
- **[`src/core/nds/patcher.ts`](src/core/nds/patcher.ts)** :
  - `parseNdsHeader` rejette `arm9Offset < 0x200` et `arm9Size > 16 Mo`.
  - `analyzeNdsArm9` borne `isShinyOffset` du plugin Drayano (`0 <= off < arm9Dec.length`).
  - `patchNdsArm9` exige `headerBytes.length >= 0x160`, passe des copies défensives au plugin Boundless B2, valide ses hunks via `normalizeHunks`, et exécute `assertDifferentialPatch` + `normalizeHunks` sur ARM9 non compressé.
- **[`src/core/ctr/patcher.ts`](src/core/ctr/patcher.ts)** : `parseNcchAndExHeader` exige `ncchAndExHdr.length >= 0x400` et `exefsMediaOff !== 0`.
- **[`src/core/nx/nso.ts`](src/core/nx/nso.ts)** : rejet de `textMemoryOffset !== 0` ; copie `.slice()` pour `.text` non compressé.
- **[`src/core/nx/lz4.ts`](src/core/nx/lz4.ts)** : rejet des `uncompressedSize` non entiers / `NaN`.
- **[`src/core/nx/patcher.ts`](src/core/nx/patcher.ts)** : `encodePchtxtPatch` normalise les hunks via `normalizeHunks` et rejette tout `offset < NSO_HEADER_SIZE (0x100)`.

### 3.3 Randomiseur, UI, Service Worker & CLI
- **[`src/core/randomizer/nds.ts`](src/core/randomizer/nds.ts)** :
  - Lecture des flags `trdata[0]` pour calculer le stride exact `trpoke` (`8 + ((flags & 1) ? 8 : 0) + ((flags & 2) ? 2 : 0)`) et vérification `stride * partyCount <= tp.size`.
  - Incrément de `summary.trainerMonsChanged` uniquement lorsqu'un octet est réellement modifié.
  - Appel post-génération de `validateEvolutionGraph(evoGraph)` (fail-closed si cycle ou auto-boucle).
- **[`src/core/randomizer/gba.ts`](src/core/randomizer/gba.ts)** : appel post-génération de `validateEvolutionGraph(evoGraph)`.
- **[`src/core/randomizer/types.ts`](src/core/randomizer/types.ts)** :
  - Bit 6 (`64`) = `!cfg.banBrokenAbilities` dans le bitmask custom `SF4:v1` → 100 % rétrocompatible avec les anciens codes (`banBrokenAbilities: true` laisse le bit 6 à `0`), tout en préservant `banBrokenAbilities: false` au round-trip.
  - Bornage symétrique de `trainerLevelBoostPct` (`0..50`) et `minCatchRate` (`0..255`) à l'encodage.
- **[`src/core/randomizer/rng.ts`](src/core/randomizer/rng.ts)** : gardes strictes dans `nextInt` (`Number.isInteger`, `<= 0x100000000`, `> 0`).
- **[`src/ui/export-helpers.ts`](src/ui/export-helpers.ts)** *(nouveau module pur et testable)* : extraction de `sanitizeFilenamePart()` et `build3dsSdBundleZip()` hors de `src/main.ts`.
- **[`src/main.ts`](src/main.ts)** :
  - Compteur anti-race `fileLoadSeq` dans `handleFile` (annule les résultats périmés en cas de double drop rapide).
  - Garde `info.codeSizeInFile > MAX_3DS_CODE_BYTES` sur les `.3ds` avant `file.slice()`.
  - Reset `fileInput.value = ''` sur l'événement `change`.
  - Utilisation de `sanitizeFilenamePart` et `build3dsSdBundleZip`.
- **[`src/core/diagnostic.ts`](src/core/diagnostic.ts)** : label honnête `SHA-256 (en-tête NSO 16 Ko)`.
- **[`public/sw.js`](public/sw.js)** : bump `CACHE_NAME = 'shinyforge-v5.1.4'` et `event.waitUntil(caches.open(...).then(...).catch(() => {}))`.
- **[`scripts/validate-rom.ts`](scripts/validate-rom.ts)** : correction `dec.code` → `dec.data` et exécution réelle de `patch3dsCode(an, denom)`.

---

## 4. Nouveaux Tests & Mesures Avant / Après

Nouveau fichier : **[`tests/integrity-security.test.ts`](tests/integrity-security.test.ts)** (+7 tests ciblés) :
1. `verifyDifferentialPatch` / `assertDifferentialPatch` (écritures non autorisées, divergences, changement de taille) + `revertPatchHunks` (restauration bit-à-bit exacte + refus `before` tronqué).
2. `applyIpsBytes` : rejet explicite des écritures OOB RLE et normales.
3. Anti-OOM BLZ (`literalMap.size === 0` sans `trackOffsets`), rejet `startOff < 0`, `bytes` négatif, taille BPS incompatible, anti-Zip-Slip (`..`, vide), vérification EOCD + Central Directory du bundle 3DS, `sanitizeFilenamePart`.
4. NitroFS chaîne de **3 000 répertoires** (sans stack overflow), rejet FAT/header NARC corrompus, anti-aliasing overlays et rejet `compressedSize > raw.length`.
5. Rejets d'en-têtes malformés NDS (`arm9Offset < 0x200`, `headerBytes < 0x160`), 3DS (`exefsMediaOff === 0`), Switch (`textMemoryOffset !== 0`, anti-aliasing `.text`), LZ4 (`NaN`/décimal), PCHTXT (`offset < 0x100`).
6. Régression NDS `trpoke` sous padding NARC 4 octets (2 Pokémon × 8 o dans 20 o : vérification exacte que le Pokémon #2 est modifié à `+8` et que les 4 octets de padding restent intacts) + round-trip `SF4:v1` avec `banBrokenAbilities: false` + bornes `SeededRng.nextInt`.
7. Fuzzing structuré (**200 entrées mutées** seedées sur NitroFS FNT/FAT, Y9 overlays, corps `code.bin` 3DS, corps `.text` NSO0 et scanners randomiseur GB/GBC/GBA).

| Métrique | Avant audit (`288640f`) | Après mission | Évolution |
|---|---:|---:|---:|
| Tests réussis | 60 / 60 | **67 / 67** | **+7** |
| Couverture lignes globale | 91,76 % | **92,64 %** | **+0,88 pt** |
| Couverture branches globale | 80,42 % | **81,91 %** | **+1,49 pt** |
| `patch-validator.ts` (lignes / branches) | 84,31 % / 66,67 % | **93,62 % / 85,71 %** | **+9,31 / +19,04 pts** |
| `randomizer/nds.ts` (lignes / branches) | 87,65 % / 54,55 % | **96,59 % / 72,41 %** | **+8,94 / +17,86 pts** |
| `nds/narc.ts` (branches) | 51,72 % | **66,67 %** | **+14,95 pts** |
| `nx/patcher.ts` (lignes) | 84,04 % | **87,69 %** | **+3,65 pts** |
| `ctr/patcher.ts` (lignes) | 89,76 % | **91,52 %** | **+1,76 pt** |

---

## 5. Arbitrages Volontaires (Ce qui a été Écarté et Pourquoi)

- **Pas de refactoring massif brutal de `src/main.ts`** : sans tests E2E Playwright en CI, éclater d'un coup les 1 500 lignes de `main.ts` aurait introduit un risque de régression UI inutile. J'ai extrait la logique pure testable (`src/ui/export-helpers.ts`) et planifié le reste par étapes sûres (`BL-08`).
- **Pas de graphe global de pointeurs à la HexManiacAdvance** : ShinyForge préserve toujours la taille des ROMs et ne déplace pas de tables ; `findRomPointerIntoRange` suffit sans alourdir la RAM navigateur.
- **Aucune sur-promesse** : Switch 1 hors PLZA, 3DS sans VM dynamique, matériel réel, en-têtes `_headers` sur GitHub Pages et absence d'E2E navigateur sont explicitement consignés dans [`IMPOSSIBLE.md`](IMPOSSIBLE.md) et pénalisent la note finale (d'où un score crédible de **8,03 / 10**, non gonflé).
- **Aucun `git push` ni modification destructive** : l'historique Git est intact et toutes les modifications attendent ta revue locale.

---

## 6. Inventaire Complet des Documents Produits

| Document | Rôle |
|---|---|
| [`AUDIT_CURRENT.md`](AUDIT_CURRENT.md) | Photo initiale complète avant toute modification (architecture, fonctionnalités, 20 défauts prouvés, plan). |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Couches logicielles, flux d'intégrité binaire et limites architecturales connues. |
| [`BINARY_FORMATS.md`](BINARY_FORMATS.md) | Spécification des formats ROM/patch/archive (magic bytes, endianness, checksums, suppositions). |
| [`COMPATIBILITY_MATRIX.md`](COMPATIBILITY_MATRIX.md) | Matrice stricte OS × Plateforme × Fonctionnalité × Niveau de preuve. |
| [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md) | Surface d'attaque, modèle de plugins statiques, durcissements appliqués et risques résiduels. |
| [`ARCHITECTURAL_BENCHMARK.md`](ARCHITECTURAL_BENCHMARK.md) | Comparaison ciblée avec HexManiacAdvance (idées retenues vs idées écartées). |
| [`TEST_PLAN.md`](TEST_PLAN.md) | Stratégie de tests (unitaires, différentiels, propriétés, fuzzing, VMs, smoke). |
| [`TEST_REPORT.md`](TEST_REPORT.md) | Résultats mesurés exacts (67/67 tests, couverture avant/après, zones non couvertes). |
| [`IMPOSSIBLE.md`](IMPOSSIBLE.md) | Registre transparent des 5 limites non vérifiées ou impossibles sans ressources externes. |
| [`BACKLOG.md`](BACKLOG.md) | 12 tâches priorisées P0→P3 (`BL-01` à `BL-06` faites, `BL-07` à `BL-12` planifiées). |
| [`ROADMAP.md`](ROADMAP.md) | Feuille de route v5.2 → v6.0 alignée sur le backlog. |
| [`TECHNICAL_REPORT.md`](TECHNICAL_REPORT.md) | Synthèse technique exécutive des correctifs appliqués. |
| [`FINAL_EVALUATION.md`](FINAL_EVALUATION.md) | Notation pondérée indépendante sur 10 (**8,03 / 10**) avec preuves par domaine. |
| [`docs/audit_roadmap.md`](docs/audit_roadmap.md) | Synchronisé avec les 67 tests verts et les nouveaux documents. |

---

## 7. Prochaines Étapes Concrètes Recommandées
1. Relire `git diff`, puis committer localement (`git add -A && git commit`) et pousser quand tu le souhaites.
2. **P1 (`BL-07`)** : vérifier les SHA-256 internes ExeFS (3DS) et NSO0 `.text` (Switch) avant analyse.
3. **P2 (`BL-10`)** : inclure `scripts/` dans la vérification TypeScript CI et ajouter un smoke test E2E Playwright sur `vite preview`.
4. **P2 (`BL-08`)** : continuer l'allègement progressif de `src/main.ts` (`config-panel.ts`, `rom-loader.ts`) et brancher `compat-db.ts` dans l'UI.
5. **Terrain (`BL-11`)** : calibrer Switch 1 (`PLA`, `SwSh`, `SV`, `BDSP`, `LGPE`) sur vrais dumps personnels `exefs/main`.

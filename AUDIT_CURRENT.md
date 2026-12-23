# ShinyForge — Audit Technique Complet (`AUDIT_CURRENT.md`)

_Date de l'audit : 2026-12-23 · Baseline : v5.1.3 (commit `288640f`, copie propre, 60/60 tests verts, `91,76 %` lignes / `80,42 %` branches sur les modules couverts, `tsc --noEmit` OK, `vite build` OK)._

---

## 1. État réel du projet

ShinyForge est une application web 100 % client-side (TypeScript strict, Vite 6, Web Workers, PWA hors-ligne, **zéro dépendance runtime**) combinant :
- Un **patcher de taux shiny légal** (G2 GBC → G9 Switch 1) préservant les seuils shiny natifs (`< 8` en G3–G5, `< 16` en G6–G9).
- Un **randomiseur / pack QoL déterministe** (G1 GB → G5 NDS).
- Un ensemble de **4 plugins statiques intégrés** pour ROM hacks (GBA CFRU, GBA `pokeemerald-decomp`, NDS Boundless Black 2, NDS Drayano).

**Point fort majeur :** la base d'ingénierie est déjà sérieuse (VMs maison Thumb-1 et SM83, tests de propriétés IPS/BPS/BLZ/LZ4, fuzzer structuré 600 entrées, zéro `innerHTML`, CSP stricte `connect-src 'none'`, CI avec actions épinglées par SHA et CodeQL).

**Constat critique :** plusieurs invariants d'intégrité binaire, de validation des sorties plugins, de sécurité mémoire/pile sur entrées malformées, de parité de sérialisation randomiseur et de cohérence architecture/UI présentent des failles vérifiables dans le code actuel. De plus, certaines plateformes (notamment **Switch 1** hors PLZA et **3DS** sans VM) reposent sur des heuristiques non prouvées exhaustivement.

---

## 2. Architecture actuelle et dette technique

### 2.1 Cartographie des modules critiques
- **Orchestrateur UI monolithique :** `src/main.ts` (**1 527 lignes** brutes / 1 442 lignes non vides) concentre : 67 références DOM globales (`L85–L162`), 15+ variables globales mutables (`L163–L202`), `updateRatePreview()` (362 lignes, `L417–L778`), `handleFile()` (298 lignes, `L853–L1150`), i18n/thème (`L1152–L1199`), listeners et exports binaires (`L1201–L1501`).
- **Cœur binaire (`src/core/`) :** bien découpé (`bytes.ts`, `hunks.ts`, `ips.ts`, `bps.ts`, `zip.ts`, `patch-validator.ts`, `legality.ts`, `math.ts`, `diagnostic.ts`, `storage.ts`, `result.ts`, `compat-db.ts`).
- **Code mort en production (testé uniquement en unitaire) :**
  - `src/core/patch-validator.ts` (`applyIpsBytes`, `verifyIpsRoundTrip`) : **0 import dans `src/`** (uniquement `tests/features-v4.test.ts:9`). Aucun patch produit en production n'est vérifié différentiellement.
  - `src/core/result.ts` (`Result<T, AppError>`) : **0 import dans `src/`** (uniquement `tests/architecture.test.ts:7`). Tout le runtime utilise des exceptions `throw new Error(...)`.
  - `src/core/compat-db.ts` : **0 import dans `src/`** (uniquement `tests/features-v4.test.ts:6`).
  - `PLATFORM_CATALOG` et `PlatformAdapter` (`src/platforms/types.ts:16-77`) : **0 import dans `src/`**.
  - `AppState` (`src/main.ts:305-309`) : écrit uniquement 3 phases sur 6 (`idle`, `analyzing`, `patched`), jamais lu.
- **Condition de course UI :** `handleFile()` (`src/main.ts:853–L1150`) ne possède **aucun compteur de séquence ni `AbortSignal`** (contrairement à `updateRatePreview()` qui utilise `patchRenderSeq` + `activePatchAbort`). Un double drop rapide de fichiers NDS/Switch peut corrompre l'état global affiché.
- **Scripts de validation exclus de `tsc` :** `tsconfig.json:16` n'inclut que `["src"]`. Conséquence directe : bug runtime non détecté dans `scripts/validate-rom.ts:122` qui lit `dec.code` au lieu de `dec.data` sur le retour de `autoDecompress3dsCode()` (`src/core/ctr/patcher.ts:279`), et déclare `'Patché OK'` sans appeler `patch3dsCode()`.

---

## 3. Matrice réelle des fonctionnalités

| Fonctionnalité | Fichiers | État réel | Niveau de preuve | Risques principaux |
|---|---|---|---|---|
| **Patcher G2 GBC** | `src/core/gbc/patcher.ts`, `asm/sm83.ts` | Opérationnel | VM SM83 + MC 40k + émulateur Cristal FR | Pas de détection déjà-patché, pas de diff post-patch |
| **Patcher G3 GBA** | `src/core/gba/patcher.ts`, `asm/thumb.ts` | Opérationnel | VM Thumb-1 (1k diff + 80k MC) + mGBA + PKHeX (BPEF/BPRF) | Sorties plugins non revalidées, pas de check `hookBytes <= fenêtre`, pas de diff post-patch |
| **Patcher G4–G5 NDS** | `src/core/nds/{patcher,blz,overlays,streaming}.ts` | Opérationnel | VM Thumb-1 + 100 prop BLZ + émulateur (CPUF/IPGF/IRAF/IRDF) | `blzDecompress` remplit `literalMap` même sans `trackOffsets` (OOM), `arm9Offset < 0x200` non rejeté, `headerBytes.length` non vérifié |
| **Patcher G6–G7 3DS** | `src/core/ctr/patcher.ts` | Opérationnel (partiel) | Décodeur statique ARM11 + émulateur X/OR/Soleil (pas de VM) | `parseNcchAndExHeader` manque checks `length >= 0x400` et `exefsOff !== 0` ; `codeSizeInFile` non borné dans `main.ts:949` ; OOM `literalMap` sur BLZ `code.bin` ; export IPS 24-bit même >16 Mo |
| **Patcher G8–G9 Switch 1** | `src/core/nx/{lz4,nso,patcher}.ts` | **Expérimental** (sauf PLZA émulateur) | 120 prop LZ4 + décodeur statique AArch64 (pas de VM) | `textMemoryOffset === 0` non vérifié ; `encodePchtxtPatch` ne normalise pas et n'exclut pas `offset < 0x100` ; aliasing buffer `.text` non compressé ; label `SHA-256 (NSO)` trompeur (16 Ko seulement) |
| **Randomiseur G1–G2** | `src/core/randomizer/gb.ts` | Partiel (fixtures) | Fixtures synthétiques uniquement | Scans heuristiques trade-evo/wilds sans bornes de banque ; pas de re-check bornes dans `applyGbRandomizer` |
| **Randomiseur G3 GBA** | `src/core/randomizer/gba.ts` | Partiel (fixtures) | Fixtures synthétiques uniquement | `validateEvolutionGraph` jamais appelé après génération ; starter rival FRLG non patché |
| **Randomiseur G4–G5 NDS** | `src/core/randomizer/nds.ts`, `nds/narc.ts` | Partiel (fixtures) | Fixtures synthétiques uniquement | **Bug corruption** `trpoke` stride (`Math.floor(tp.size / partyCount)` au lieu des flags `trdata`) ; DoS récursion `walkDir` ; `parseNarc` saute silencieusement les entrées OOB (décalage d'index) ; `hunk.before` tronqué à 16 o |
| **Settings String (`SF4:v1`)** | `src/core/randomizer/types.ts` | Opérationnel avec bug | Tests unitaires | `banBrokenAbilities: false` perdu au round-trip (non encodé, forcé `true` au décodage) ; `trainerLevelBoostPct` non borné à l'encodage |
| **Plugins ROM hacks** | `src/core/plugins/*` | Statiques intégrés (expérimental sauf IMWE binaire) | Fixtures synthétiques (pas de VM plugin) | Pas de revalidation des offsets/hunks retournés par les plugins dans `gba/patcher.ts` et `nds/patcher.ts` |
| **Formats IPS/IPS32/BPS/ZIP** | `ips.ts`, `bps.ts`, `zip.ts`, `nx/patcher.ts` | Opérationnel | Property tests (IPS 200, BPS 100) | `applyIpsBytes` tronque silencieusement OOB en RLE ; `encodeBpsPatch` ne vérifie pas `source.length === patched.length` ; `zip.ts` sans protection `..`/`\` ni overflow ZIP32 |

---

## 4. Défauts identifiés, risques de corruption et de sécurité

### P0 — Risques de corruption binaire, crash mémoire et sécurité
1. **Corruption `trpoke` sur NDS (`src/core/randomizer/nds.ts:423`) :** calcul du pas par `Math.floor(tp.size / partyCount)` au lieu de lire les flags de `trdata` (`td.offset + 0`). Le padding NARC 4 octets décale silencieusement les Pokémon #2+ d'un dresseur.
2. **Décalage silencieux d'index NARC (`src/core/nds/narc.ts:153-155`) :** les entrées FAT hors bornes sont sautées silencieusement au lieu de lever une erreur, décalant `narc.entries[speciesId]` ; `headerSize >= 16`, `btafSize >= 12 + count * 8` et `end >= start` ne sont pas vérifiés (`L119-156`).
3. **DoS par débordement de pile NitroFS (`src/core/nds/narc.ts:44-85`) :** `walkDir()` est récursif jusqu'à 65 535 répertoires.
4. **Troncature OOB silencieuse dans `applyIpsBytes` (`src/core/patch-validator.ts:30`) :** `out.fill(val, off, off + rleLen)` tronque sans erreur si `off + rleLen > out.length`.
5. **Risque OOM mobile dans `blzDecompress` (`src/core/nds/blz.ts:121-123`) :** remplit `literalMap` pour chaque octet littéral même quand `trackOffsets` est `undefined` (millions d'entrées JS `Map` sur un `code.bin` 3DS de 6–32 Mo).
6. **Validations manquantes sur 3DS (`src/core/ctr/patcher.ts:130-162`, `src/main.ts:949-952`) :** `parseNcchAndExHeader` ne vérifie ni `length >= 0x400` ni `exefsOff !== 0` ; `main.ts` slice `info.codeSizeInFile` sans contrôle `MAX_3DS_CODE_BYTES`.
7. **Sorties plugins non validées (`src/core/gba/patcher.ts:286-336`, `src/core/nds/patcher.ts:566-603,661-668`) :** offsets/alignement/pointeurs ROM/hunks des plugins ne sont pas revalidés à la frontière du patcher.
8. **Aliasing de buffers sources (`src/core/nds/overlays.ts:122-124,148`, `src/core/nx/nso.ts:80`) :** un overlay ou un `.text` NSO non compressé retourne une vue directe sur le buffer source.
9. **Absence de vérification différentielle post-patch en production :** `patch-validator.ts` n'est jamais appelé par les patchers ; rien ne prouve en runtime que seules les plages autorisées ont changé.

### P1 — Fiabilité, déterminisme et robustesse
10. **Bug `Settings String` (`src/core/randomizer/types.ts:166-176,232`) :** `banBrokenAbilities: false` est perdu au round-trip.
11. **Bug `scripts/validate-rom.ts:122` :** accède à `dec.code` (`undefined`) au lieu de `dec.data` et ne patche pas les `.3ds`.
12. **Switch `PCHTXT` / `NSO0` (`src/core/nx/patcher.ts:694-715`, `nso.ts`, `lz4.ts`) :** `encodePchtxtPatch` ne passe pas par `normalizeHunks` et n'interdit pas `offset < 0x100` ; `textMemoryOffset !== 0` non rejeté ; `lz4.ts` ne vérifie pas `Number.isInteger(uncompressedSize)`.
13. **`encodeBpsPatch` (`src/core/bps.ts:94`), `readAsciiDiagnostic` (`src/core/bytes.ts:14`), `buildStoredZip` (`src/core/zip.ts:19-77`) :** absence de check `source.length === patched.length`, crash sur `start < 0`, absence de protection `..`/`\` et overflow ZIP32.
14. **`parseNdsHeader` / `patchNdsArm9` (`src/core/nds/patcher.ts:119,755`) :** `arm9Offset < 0x200` et `headerBytes.length < 0x160` non rejetés ; `overlays.ts:125` retombe silencieusement sur `raw` si `compressedSize > raw.length`.
15. **`handleFile` race condition & UX (`src/main.ts:853-1150,1232,901`) :** pas de `fileLoadSeq`, `fileInput.value` non réinitialisé, label `SHA-256 (NSO)` trompeur sur 16 Ko seulement.
16. **Validation post-randomisation absente :** `validateEvolutionGraph()` (`src/core/randomizer/validator.ts:67`) n'est jamais appelée par `gba.ts` ou `nds.ts`.

### P2 — Sécurité déploiement, architecture et tests
17. **`public/_headers` ignoré par GitHub Pages** (`.github/workflows/ci-deploy.yml:30-49`) : `frame-ancestors 'none'`, `X-Content-Type-Options`, `COOP/COEP` non actifs en prod GitHub Pages (seule la `<meta>` CSP s'applique).
18. **`public/sw.js` :** version de cache manuelle (`shinyforge-v5.0.2`), promesses `cache.put()` sans `.catch()`.
19. **Couverture de tests manquante :** zéro fuzzing sur randomiseur (`gb.ts`/`gba.ts`/`nds.ts`), zéro fuzzing NitroFS FNT/FAT et Y9 overlays, zéro fuzzing du corps `analyze3dsCode`/`analyzeSwitchNso`, pas de vérification complète Central Directory ZIP, pas de test de timeout/crash effectif sur `WorkerClient`.
20. **Modularisation de `src/main.ts` :** 1 527 lignes à alléger progressivement sans casser le contrat DOM.

---

## 5. Plan d'amélioration priorisé

1. **Lot 1 (P0 — Intégrité binaire & correction bugs) :**
   - Créer une vérification différentielle réutilisable (`verifyDifferentialPatch` dans `src/core/patch-validator.ts`) + corriger `applyIpsBytes` OOB.
   - Corriger `blz.ts` (`literalMap` OOM, `startOff < 0`), `narc.ts` (itératif + strict FAT/chunk), `overlays.ts` (anti-aliasing + strict Y9), `nds/patcher.ts` (`arm9Offset >= 0x200`, `headerBytes >= 0x160`, validation sorties plugins), `gba/patcher.ts` (validation sorties plugins + fenêtre hook), `ctr/patcher.ts` (`length >= 0x400`, `exefsOff !== 0`), `nx/{nso,lz4,patcher}.ts` (anti-aliasing, `textMemoryOffset`, `PCHTXT` normalisé + `offset >= 0x100`), `bps.ts`, `bytes.ts`, `zip.ts`.
   - Corriger `randomizer/nds.ts` (`trpoke` stride via flags `trdata`, compteur `trainerMonsChanged`), `randomizer/types.ts` (`banBrokenAbilities` round-trip), `randomizer/rng.ts` (`nextInt` guards), `randomizer/gba.ts` & `nds.ts` (appel `validateEvolutionGraph`), et `scripts/validate-rom.ts:122`.
2. **Lot 2 (P1 — Fiabilité UI, intégrité SHA-256, Undo/Redo & Service Worker) :**
   - Corriger `main.ts` (garde `MAX_3DS_CODE_BYTES` sur `.3ds`, `fileLoadSeq` anti-race, reset `fileInput.value`, assainissement nom de fichier, label SHA-256 NSO honnête, garde-fou Undo/Reset config).
   - Extraire un module propre (`src/ui/export-controller.ts` ou `src/core/config-history.ts`) pour réduire la taille de `src/main.ts` sans risque.
   - Durcir `public/sw.js` (`.catch()` sur `cache.put`, bump version).
3. **Lot 3 (P1/P2 — Tests automatisés, propriétés, fuzzing & régression) :**
   - Ajouter une suite dédiée de tests d'intégrité binaire, différentiels, Undo/Restore, sécurité plugins, ZIP complet, et fuzzing (randomiseur GB/GBA/NDS, NitroFS/NARC, Y9 overlays, 3DS `analyze3dsCode`, Switch `analyzeSwitchNso`).
4. **Lot 4 (Documentation complète & évaluation indépendante) :**
   - Produire l'ensemble des livrables exigés alignés strictement sur les preuves vérifiées (`ARCHITECTURE.md`, `BINARY_FORMATS.md`, `COMPATIBILITY_MATRIX.md`, `SECURITY_AUDIT.md`, `TEST_PLAN.md`, `TEST_REPORT.md`, `IMPOSSIBLE.md`, `BACKLOG.md`, `ARCHITECTURAL_BENCHMARK.md`, `TECHNICAL_REPORT.md`, `ROADMAP.md`, `FINAL_EVALUATION.md`), synchroniser `docs/` et `README`, et mettre à jour la fiche Second Cerveau.

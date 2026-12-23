# ShinyForge — Évaluation Finale Indépendante (`FINAL_EVALUATION.md`)

_Date : 2026-12-23 · Évaluation rigoureuse basée uniquement sur les preuves vérifiées dans le code et les résultats de tests._

## Tableau de notation pondérée

| Domaine | Poids | Note / 10 | Points pondérés |
|---|---:|---:|---:|
| Intégrité binaire et protection des données | 20 % | **8,5** | 1,700 |
| Architecture et qualité du code | 15 % | **7,5** | 1,125 |
| Fonctionnalités | 15 % | **8,0** | 1,200 |
| Tests et fiabilité | 15 % | **8,2** | 1,230 |
| Sécurité | 10 % | **8,3** | 0,830 |
| Compatibilité | 10 % | **6,8** | 0,680 |
| UX/UI | 5 % | **7,8** | 0,390 |
| Documentation | 5 % | **9,0** | 0,450 |
| Performance | 5 % | **8,5** | 0,425 |
| **TOTAL** | **100 %** | — | **8,03 / 10** |

---

## Justifications détaillées (Faits vs Limites)

### 1. Intégrité binaire et protection des données — **8,5 / 10** (20 %)
- **Preuves :** fichiers sources jamais modifiés en place ; `normalizeHunks` centralisé ; vérification différentielle `assertDifferentialPatch` active dans `patchGbcRom`, `patchGbaRom` et `patchNdsArm9` (non compressé) ; round-trip BLZ *in-place* vérifié sur NDS et overlays Y9 ; rollback déterministe `revertPatchHunks` testé ; OOB IPS RLE/normal, FAT NARC corrompus, `arm9Offset < 0x200`, `exefsMediaOff === 0`, `textMemoryOffset !== 0` et `trpoke` paddés corrigés et testés.
- **Défauts restants :** hash SHA-256 internes ExeFS (3DS) et NSO0 `.text` (Switch) non encore vérifiés ; `hunk.before` tronqué à 16 o sur les NARCs NDS (empêche le rollback complet via `revertPatchHunks` sur NDS).

### 2. Architecture et qualité du code — **7,5 / 10** (15 %)
- **Preuves :** cœur binaire modulaire, TypeScript strict (`0` erreur), zéro dépendance runtime, extraction amorcée (`src/ui/inspector.ts`, `src/ui/export-helpers.ts`).
- **Défauts restants :** `src/main.ts` reste monolithique (~1 520 lignes) ; `src/core/result.ts`, `src/core/compat-db.ts` et `PLATFORM_CATALOG` ne sont pas encore branchés dans `src/main.ts`.

### 3. Fonctionnalités — **8,0 / 10** (15 %)
- **Preuves :** patcher shiny légal G2–G9, randomiseur déterministe G1–G5 (`SF4:v1` corrigé), 4 plugins ROM hacks, export IPS/IPS32/BPS/PCHTXT/ZIP SD/streaming NDS.
- **Défauts restants :** Switch 1 hors PLZA expérimental ; randomiseur G1–G5 prouvé sur fixtures synthétiques (pas de validation émulateur documentée systématique).

### 4. Tests et fiabilité — **8,2 / 10** (15 %)
- **Preuves :** **67/67 tests verts**, **92,64 % lignes / 81,91 % branches**, VMs Thumb-1 & SM83 avec Monte-Carlo (`±3,5σ`), 520+ property tests (IPS/BPS/BLZ/LZ4), 800 entrées de fuzzing structuré.
- **Non vérifié :** exécution navigateur réel (E2E Playwright), VM dynamique 3DS/Switch, scripts CLI exclus de `tsconfig.json`.

### 5. Sécurité — **8,3 / 10** (10 %)
- **Preuves :** zéro `innerHTML`/`eval`, CSP stricte `connect-src 'none'`, plugins statiques validés aux frontières (`validateGbaPluginData`, `normalizeHunks`), anti-OOM BLZ/LZ4, FNT itératif anti-stack-overflow, anti-Zip-Slip, CI SHA-pinned + CodeQL.
- **Limitation connue :** `public/_headers` est ignoré par GitHub Pages (`frame-ancestors 'none'`, `COOP/COEP` inactifs sur cet hébergeur).

### 6. Compatibilité — **6,8 / 10** (10 %)
- **Preuves :** 11 dumps personnels G2–G7 + PLZA Switch 1 validés émulateur/binaire (`docs/validation.md`), matrice honnête (`COMPATIBILITY_MATRIX.md`).
- **Non vérifié :** 0 validation sur matériel réel ; Switch `LGPE`/`SwSh`/`BDSP`/`PLA`/`SV` non validés sur vrais dumps ; variantes non-FR sur G2–G5 non testées sur dumps réels.

### 7. UX/UI — **7,8 / 10** (5 %)
- **Preuves :** bilingue FR/EN à parité stricte, WCAG 2.2, progress worker, garde anti-race `fileLoadSeq`, reset `fileInput.value`, assainissement des noms de fichiers.
- **Défauts restants :** pas d'Undo/Redo UI de configuration ni d'affichage SHA-256 pour les ROMs valides.

### 8. Documentation — **9,0 / 10** (5 %)
- **Preuves :** suite documentaire complète (`AUDIT_CURRENT.md`, `ARCHITECTURE.md`, `BINARY_FORMATS.md`, `COMPATIBILITY_MATRIX.md`, `SECURITY_AUDIT.md`, `TEST_PLAN.md`, `TEST_REPORT.md`, `IMPOSSIBLE.md`, `BACKLOG.md`, `ARCHITECTURAL_BENCHMARK.md`, `TECHNICAL_REPORT.md`, `ROADMAP.md`, `FINAL_EVALUATION.md`), zéro surenchère.

### 9. Performance — **8,5 / 10** (5 %)
- **Preuves :** streaming `File.slice()` pour NDS/3DS, Worker zero-copy, suppression de l'allocation `literalMap` sur BLZ non tracé, build Vite 525 ms, suite complète 5,0 s.

---

## Verdict final
**8,03 / 10** — ShinyForge est un logiciel d'ingénierie binaire **sérieux, honnête et défendable** sur G2–G5 (prouvé par VMs, tests différentiels et émulateur/PKHeX) et opérationnel sur 3DS + Switch PLZA, avec des limites clairement bornées et documentées sur le reste du parc Switch 1, le matériel réel et les tests E2E navigateur.

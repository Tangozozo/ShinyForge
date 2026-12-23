# ShinyForge — Évaluation Finale Indépendante (`FINAL_EVALUATION.md`)

_Date : 2026-12-23 (`v6.0.0`, post-`ce16ed8`, CI `#78` & CodeQL `#61` verts) · Évaluation rigoureuse basée uniquement sur les preuves vérifiées._

## Tableau de notation pondérée

| Domaine | Poids | Baseline post-audit | Note finale `v6.0.0` / 10 | Points pondérés |
|---|---:|---:|---:|---:|
| Intégrité binaire et protection des données | 20 % | 8,5 | **9,2** | 1,840 |
| Architecture et qualité du code | 15 % | 7,5 | **8,4** | 1,260 |
| Fonctionnalités | 15 % | 8,0 | **8,3** | 1,245 |
| Tests et fiabilité | 15 % | 8,2 | **8,9** | 1,335 |
| Sécurité | 10 % | 8,3 | **8,5** | 0,850 |
| Compatibilité | 10 % | 6,8 | **6,8** | 0,680 |
| UX/UI | 5 % | 7,8 | **8,6** | 0,430 |
| Documentation | 5 % | 9,0 | **9,2** | 0,460 |
| Performance | 5 % | 8,5 | **8,5** | 0,425 |
| **TOTAL** | **100 %** | **8,03 / 10** | — | **8,53 / 10** |

---

## Justifications détaillées (Faits vs Limites)

### 1. Intégrité binaire et protection des données — **9,2 / 10** (20 %)
- **Preuves :** fichiers sources jamais modifiés en place ; `assertDifferentialPatch` actif sur GBC/GBA/NDS ; round-trip BLZ *in-place* vérifié ; rollback déterministe `revertPatchHunks` avec `hunk.before` complet sur **toutes les plateformes y compris NDS (ARM9, overlays Y9, 4 NARCs)** ; contrôle SHA-256 interne **3DS ExeFS `.code`** et **Switch NSO0 `.text`** ; bloc SHA-256 source/cible dans l'inspecteur vérifié en Chromium réel.
- **Limites restantes :** 0 validation sur matériel physique.

### 2. Architecture et qualité du code — **8,4 / 10** (15 %)
- **Preuves :** zéro dépendance runtime, TypeScript strict sur `src/` **et** `scripts/` (`tsconfig.scripts.json`), extraction de `src/ui/export-helpers.ts`, `src/ui/config-panel.ts` et `src/app/rom-loader.ts`, branchement effectif de `compat-db.ts` et `Result<T, AppError>` en production (suppression du code mort architectural).
- **Limites restantes :** `src/main.ts` conserve encore ~1 520 lignes de câblage DOM/événements.

### 3. Fonctionnalités — **8,3 / 10** (15 %)
- **Preuves :** patcher shiny légal G2–G9, randomiseur G1–G5 (`SF4:v1` corrigé), 4 plugins ROM hacks, badges de validation par jeu, SHA-256 inspecteur, Undo/Redo/Reset + `Ctrl+Z`/`Ctrl+Y`.
- **Limites restantes :** Switch 1 hors PLZA expérimental ; randomiseur G1–G5 prouvé sur fixtures synthétiques.

### 4. Tests et fiabilité — **8,9 / 10** (15 %)
- **Preuves :** **71/71 tests verts** (`91,87 %` lignes / `81,58 %` branches incluant `app/` et `ui/`), VMs Thumb-1 & SM83 + Monte-Carlo (`±3,5σ`), 520+ property tests, 800 entrées de fuzzing structuré, **E2E Chromium réel vert en local et sur GitHub Actions (`#78`)** (Workers Switch/NDS, téléchargements réels, CSS `<details>`, Undo/Redo `Ctrl+Z`/`Ctrl+Y`), CLI scripts vérifiés par `tsc` en CI.
- **Non vérifié :** pas de VM dynamique 3DS ARM11 / Switch AArch64.

### 5. Sécurité — **8,5 / 10** (10 %)
- **Preuves :** zéro `innerHTML`/`eval`, CSP stricte `connect-src 'none'`, plugins statiques validés aux frontières, anti-OOM BLZ/LZ4, FNT itératif, anti-Zip-Slip, SHA-256 internes ExeFS/NSO0, CI SHA-pinned + CodeQL `#61` vert.
- **Limitation connue :** `public/_headers` est ignoré par GitHub Pages.

### 6. Compatibilité — **6,8 / 10** (10 %)
- **Preuves :** 11 dumps personnels G2–G7 + PLZA Switch 1 validés émulateur/binaire (`docs/validation.md`), matrice honnête (`COMPATIBILITY_MATRIX.md`).
- **Non vérifié :** 0 validation sur matériel réel ; Switch `LGPE`/`SwSh`/`BDSP`/`PLA`/`SV` non validés sur vrais dumps (`BL-11`).

### 7. UX/UI — **8,6 / 10** (5 %)
- **Preuves :** bilingue FR/EN à parité stricte, WCAG 2.2, progress worker, anti-race `fileLoadSeq`, badges de validation `compat-db`, bloc `<details>` SHA-256 facultatif, Undo/Redo/Reset + `Ctrl+Z`/`Ctrl+Y` sans conflit de saisie.

### 8. Documentation — **9,2 / 10** (5 %)
- **Preuves :** suite documentaire complète et synchronisée `v6.0.0` (`AUDIT_CURRENT.md` → `FINAL_EVALUATION.md`, `MISSION_RECAP.md`, `CHANGELOG.md`), zéro surenchère.

### 9. Performance — **8,5 / 10** (5 %)
- **Preuves :** streaming `File.slice()`, Worker zero-copy, BLZ anti-OOM, build Vite 538 ms, suite unitaire 5,2 s.

---

## Verdict final (`v6.0.0`)
**8,53 / 10** *(+0,50 pt depuis la première évaluation post-audit)* — ShinyForge atteint un niveau d'ingénierie logicielle **solide, reproductible et vérifié de bout en bout** (unitaires + VMs + fuzzing + E2E Chromium CI + SHA-256 ExeFS/NSO0 + CodeQL). Le plafond restant tient exclusivement aux preuves matérielles externes (Switch 1 hors PLZA et matériel d'origine).

# ShinyForge — Rapport de Tests (`TEST_REPORT.md`)

_Exécution vérifiée le 2026-12-23 (`v6.0.0`, commit `ce16ed8`, CI GitHub Actions #78 & CodeQL #61 verts)._

## 1. Résultats globaux
| Vérification | Commande | Résultat | Durée |
|---|---|---|---|
| **Suite unitaire / VM / propriété / fuzzing** | `node --test tests/*.test.ts` | **71 / 71 réussis** (0 échec, 0 ignoré) | 5,18 s |
| **Couverture native** | `node --test --experimental-test-coverage tests/*.test.ts` | **91,87 % lignes · 81,58 % branches · 92,94 % fonctions** *(inclut désormais `app/` et `ui/`)* | 57 s |
| **TypeScript strict (app)** | `node ./node_modules/typescript/bin/tsc --noEmit` | **0 erreur** (`EXIT=0`) | < 2 s |
| **TypeScript strict (scripts CLI)** | `node ./node_modules/typescript/bin/tsc -p tsconfig.scripts.json --noEmit` | **0 erreur** (`EXIT=0`) | < 2 s |
| **Build production** | `node ./node_modules/vite/bin/vite.js build` | **OK** (`47 modules`, `dist/index.html` + worker) | 538 ms |
| **E2E Chromium réel (local + CI)** | `node scripts/e2e-smoke.mjs` | **OK (`EXIT=0`)** — Workers Switch/NDS, CSS `<details>` SHA-256, badges `compat-db`, téléchargements IPS/IPS32/`.nds`, Undo/Redo `Ctrl+Z`/`Ctrl+Y` | ~6 s |

## 2. Progression avant / après mission (`v5.1.3` → `v6.0.0`)
| Indicateur | Baseline (`288640f`) | `v6.0.0` (`ce16ed8`) | Delta |
|---|---:|---:|---:|
| Tests automatisés | 60 / 60 | **71 / 71** | +11 tests (intégrité P0, SHA-256 ExeFS/NSO0, DOM, `config-panel`, `rom-loader`, fuzzing) |
| Scripts CLI sous `tsc` strict | Non (bug runtime caché) | **Oui (`tsconfig.scripts.json`)** | Bug `validate-rom.ts` corrigé et protégé en CI |
| E2E navigateur réel en CI | Non | **Oui (Playwright Chromium)** | Vérifié local + GitHub Actions `#78` |
| `src/core/patch-validator.ts` | 84,31 % / 66,67 % | **93,62 % / 85,71 %** | +9,31 / +19,04 pts |
| `src/core/nx/nso.ts` | 97,59 % / 93,75 % | **98,13 % / 95,65 %** | +0,54 / +1,90 pts |
| `src/core/randomizer/nds.ts` | 87,65 % / 54,55 % | **96,59 % / 72,41 %** | +8,94 / +17,86 pts |
| `src/ui/config-panel.ts` | N/A | **99,32 % lignes** | Nouveau module extrait & couvert |

## 3. Ce qui reste hors preuve automatisée (transparence)
- Aucune VM d'exécution dynamique pour 3DS ARM11 ou Switch AArch64 (décodage statique uniquement).
- Les tests E2E s'exécutent sur fixtures synthétiques (aucune ROM commerciale ni test sur matériel physique en CI).

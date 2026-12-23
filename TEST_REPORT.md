# ShinyForge — Rapport de Tests (`TEST_REPORT.md`)

_Exécution vérifiée le 2026-12-23 sous Node.js v24.22.0 (Windows PowerShell 5.1)._

## 1. Résultats globaux
| Vérification | Commande | Résultat | Durée |
|---|---|---|---|
| **Suite de tests** | `node --test tests/*.test.ts` | **67 / 67 réussis** (0 échec, 0 ignoré) | 5,01 s |
| **Couverture native** | `node --test --experimental-test-coverage tests/*.test.ts` | **92,64 % lignes · 81,91 % branches · 93,25 % fonctions** | 34 s |
| **TypeScript strict** | `node ./node_modules/typescript/bin/tsc --noEmit` | **0 erreur** (`EXIT=0`) | < 2 s |
| **Build production** | `node ./node_modules/vite/bin/vite.js build` | **OK** (`43 modules`, `dist/index.html` + worker) | 525 ms |

## 2. Progression avant / après durcissement
| Indicateur | Baseline (`288640f`) | Après mission | Delta |
|---|---:|---:|---:|
| Tests automatisés | 60 / 60 | **67 / 67** | +7 tests (intégrité P0, sécurité, fuzzing) |
| Couverture lignes globale | 91,76 % | **92,64 %** | +0,88 pt |
| Couverture branches globale | 80,42 % | **81,91 %** | +1,49 pt |
| `src/core/patch-validator.ts` | 84,31 % / 66,67 % | **93,62 % / 85,71 %** | +9,31 / +19,04 pts |
| `src/core/randomizer/nds.ts` | 87,65 % / 54,55 % | **96,59 % / 72,41 %** | +8,94 / +17,86 pts |
| `src/core/nds/narc.ts` (branches) | 51,72 % | **66,67 %** | +14,95 pts |
| `src/core/nx/patcher.ts` (lignes) | 84,04 % | **87,69 %** | +3,65 pts |
| `src/core/ctr/patcher.ts` (lignes) | 89,76 % | **91,52 %** | +1,76 pt |

## 3. Ce qui n'est PAS couvert par la suite unitaire (transparence)
- `src/main.ts`, `src/ui/inspector.ts` et `src/workers/patch.worker.ts` ne sont pas exécutés dans un navigateur réel en CI (vérifiés par `tsc --noEmit`, `vite build` et le contrat DOM `tests/smoke.test.ts`).
- `scripts/validate-rom.ts` et `scripts/validate-all.ts` sont exclus de `tsconfig.json` (`include: ["src"]`).
- Aucune VM dynamique pour 3DS ARM11 ou Switch AArch64 (décodage statique uniquement).

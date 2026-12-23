# ShinyForge — Matrice de Compatibilité (`COMPATIBILITY_MATRIX.md`)

_Distinction stricte entre : système d'exploitation, plateforme de jeu, génération, format, variante régionale, fonctionnalité et méthode de validation. Aucune compatibilité n'est déclarée sans preuve._

## Légende des états
- **Validé sur plusieurs variantes** : validé en émulateur + vérification binaire/VM sur >= 2 variantes ou jeux.
- **Testé sur fixture réelle autorisée** : validé sur dump personnel en lecture seule et/ou émulateur (sans matériel réel).
- **Testé sur fixture synthétique** : prouvé uniquement sur fixtures synthétiques / VMs en CI.
- **Implémenté non testé** : présent dans le code sans preuve dédiée.
- **Non implémenté** : hors périmètre actuel.
- **Non déterminé** : heuristiques présentes mais couverture réelle insuffisante.

## 1. Environnement d'exécution (OS / Navigateur)
| Dimension | État | Méthode de validation |
|---|---|---|
| **Node.js 22.18+ / 24.x (Windows PowerShell 5.1)** | Validé | 67/67 tests `node --test`, `tsc --noEmit`, `vite build` |
| **Linux CI (GitHub Actions `ubuntu-latest`)** | Validé | Workflow `.github/workflows/ci-deploy.yml` |
| **Navigateurs modernes (Chromium/Firefox/Safari)** | Testé manuellement (déploiement GitHub Pages) | PWA + Web Worker + `File.slice()` (pas de suite E2E Playwright en CI) |

## 2. Matrice Fonctionnalités × Plateformes

| Fonctionnalité | GB (G1 `.gb`) | GBC (G2 `.gbc`) | GBA (G3 `.gba`) | NDS (G4–G5 `.nds`) | 3DS (G6–G7 `.3ds`/`code.bin`) | Switch 1 (G8–G9 `exefs/main`) |
|---|---|---|---|---|---|---|
| **Analyse binaire & en-tête** | Testé sur fixture synthétique | Testé sur fixture réelle autorisée (Cristal FR) | Validé sur plusieurs variantes (Émeraude FR, Rouge Feu FR) | Validé sur plusieurs variantes (Platine, SoulSilver, Blanc, Blanc 2 FR) | Validé sur plusieurs variantes (X, OR, Soleil, Ultra-Lune USA) | Testé sur fixture réelle autorisée (PLZA) ; **Non déterminé** (LGPE/SwSh/BDSP/PLA/SV) |
| **Patcher Shiny légal** | Non implémenté (pas de shiny en G1) | Testé sur fixture réelle autorisée (Cristal FR émulateur + VM SM83 MC 40k) ; G/S : Testé sur fixture synthétique | Validé sur plusieurs variantes (BPEF/BPRF mGBA + PKHeX + VM Thumb-1 MC 80k) ; autres langues : Testé sur fixture synthétique | Validé sur plusieurs variantes (CPUF/IPGF/IRAF/IRDF émulateur + PKHeX IRDF + VM Thumb-1) | Validé sur plusieurs variantes (X/OR/Soleil émulateur, UM binaire ; **pas de VM ARM11**) | Testé sur fixture réelle autorisée (**PLZA** émulateur) ; PLA/SwSh/LGPE/BDSP/SV : **Testé sur fixture synthétique** |
| **Export Patch (IPS/IPS32/BPS/PCHTXT)** | Testé sur fixture synthétique (IPS) | Testé sur fixture réelle autorisée (IPS) | Validé sur plusieurs variantes (IPS + BPS >16 Mo) | Testé sur fixture réelle autorisée (streaming `.nds`) | Validé sur plusieurs variantes (`code.ips` + ZIP SD) | Testé sur fixture réelle autorisée (`<BUILD_ID>.ips` PLZA) ; `.pchtxt` : Testé sur fixture synthétique |
| **Randomizer & QoL** | Testé sur fixture synthétique | Testé sur fixture synthétique (herbes 47 o, eau 9 o) | Testé sur fixture synthétique (FRLG/E/RS) | Testé sur fixture synthétique (DPPl/HGSS/BW/BW2 NARC) | Non implémenté | Non implémenté |
| **Plugins ROM Hacks** | Non implémenté | Non implémenté | Testé sur fixture synthétique (`gba-cfru`, `gba-pokeemerald`, fail-closed) | Testé sur fixture réelle autorisée (`nds-boundless-bw2` `IMWE` binaire seul) ; `nds-drayano` : Testé sur fixture synthétique | Non implémenté | Non implémenté |
| **Matériel réel (console / flashcart / CFW)** | Non déterminé | Non déterminé | Non déterminé | Non déterminé | Non déterminé | Non déterminé |

## 3. Variantes régionales & révisions
- **Validées sur dumps personnels (lecture seule + émulateur)** : Cristal FR (`PM_CRYSTAL`), Émeraude FR (`BPEF`), Rouge Feu FR (`BPRF`), Platine FR (`CPUF`), SoulSilver FR (`IPGF`), Blanc FR (`IRAF`), Blanc 2 FR (`IRDF`), X USA, Rubis Oméga USA Rev 2, Soleil USA, PLZA Switch 1.
- **Vérifiées binaire uniquement** : Ultra-Lune USA, Boundless Black 2 v1.0.9 FR (`IMWE`).
- **Non validées sur dumps réels** : G1 R/B/J, G2 Or/Argent, G3 R/S/VF et versions EN/DE/ES/IT/JP, G4 Diamant/Perle/HeartGold, G5 Noir/Noir 2, G6 Y/SA, G7 Lune/US, Switch 1 LGPE/SwSh/BDSP/PLA/SV. Pour les SHA-1 vérifiés, voir [`docs/validation.md`](docs/validation.md).

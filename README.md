<p align="center">
  <img src="assets/logo.svg" alt="ShinyForge" width="840" />
</p>

<p align="center">
  <strong>🇫🇷 Français</strong> · <a href="README.en.md">🇬🇧 English</a> · <a href="https://tangozozo.github.io/ShinyForge/">🚀 Ouvrir l'application</a> · <a href="docs/validation.md">✅ Matrice de validation</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-5.1.3-E09132?style=flat-square" alt="Version 5.1.3" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/100%25_Client--Side-Zero_Backend-16181D?style=flat-square" alt="100% Client-Side" />
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml/badge.svg" alt="CI & Deploy" /></a>
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <img src="https://img.shields.io/badge/Tests-60%2F60_Passing-2EA043?style=flat-square" alt="60/60 Tests Passing" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-555555?style=flat-square" alt="License MIT" /></a>
</p>

**ShinyForge** est une application web **100 % client-side** (TypeScript + Vite, **zéro dépendance runtime**, CSP stricte `connect-src 'none'`, **PWA hors-ligne**, interface **FR / EN**) qui réunit :

1. **Un patcher de taux shiny légal (`G2 → G9`)** — GBC, GBA, NDS, 3DS et Switch 1 (*expérimental*), par injection d'assembleur et patch binaire en mémoire locale **sans jamais altérer les seuils shiny natifs** (DVs G2, `< 8` en G3–G5, `< 16` en G6–G9).
2. **Un randomiseur & pack QoL déterministe (`G1 → G5`)** — profils 1-clic (*Shasse Légale · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON*), liens de config partageables (`#cfg=SF4:v1:...`), Spoiler Log `.txt`, suppression des évolutions par échange, sauvages, starters, dresseurs, talents, stats (BST conservé), types et évolutions acycliques.

> **Garantie exacte :** ShinyForge modifie uniquement les relances shiny selon les paramètres et versions listés (aucun patch visuel ni seuil abaissé). Les résultats respectent les seuils shiny natifs de chaque génération ; la légalité complète d'une rencontre dépend du jeu et de la méthode (ex. Synchro / Joli Sourire en G3 pouvant être écrasés lors d'une relance `CreateBoxMon`) et n'est revendiquée que pour les builds documentés dans [`docs/validation.md`](docs/validation.md). Évite d'utiliser des ROMs ou patchs en jeu en ligne compétitif, GTS ou Pokémon HOME sans vérification préalable.

---

## Générations supportées & validations

| Gén. | Console & Jeux | Fichier à déposer | Mécanisme (seuils natifs intacts) | Sortie | Statut |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **G1** | **GB** — Rouge, Bleu, Jaune | `.gb` | Randomiseur & QoL (151 IDs sans MissingNo, sauvages, évolutions échange → niv. 37, checksum `0x014E`) | `.gb` + `.ips` | Testé sur fixtures |
| **G2** | **GBC** — Or, Argent, Cristal | `.gbc` / `.gb` | Hooks SM83 (`Random`, `BattleRandom`, `InitEgg`) + Randomiseur (herbes 47 o & eau 9 o) + checksum `0x014E` | `.gbc` + `.ips` | **Validé émulateur** *(Cristal FR)* |
| **G3** | **GBA** — R/S/É, RF/VF (+ CFRU / `pokeemerald`) | `.gba` | Stub v6 ARMv4T (LCG inline + synchro post-VBlank `REG_VCOUNT` → `Method_1`, zéro freeze) + Randomiseur | `.gba` + `.ips` / `.bps` | **Validé mGBA + PKHeX** *(Émeraude FR, Rouge Feu FR)* |
| **G4** | **NDS** — DPPl, HGSS | `.nds` *(streaming `File.slice`)* | Hook `BoxPokemon_InitWith` + `*gSaveData → TrainerInfo` + BLZ *in-place* + Randomiseur NARC | `.nds` | **Validé émulateur** *(Platine FR, SoulSilver FR)* |
| **G5** | **NDS** — N/B, N2/B2 (+ *Boundless Black 2*, *Drayano*) | `.nds` *(streaming `File.slice`)* | Hook `CalcPID` (genre + talent préservés) + BLZ *in-place* + CRC-16 `0x15E` + Randomiseur NARC | `.nds` | **Validé émulateur + PKHeX** *(Blanc FR, Blanc 2 FR)* · vérifié *(Boundless B2)* |
| **G6–G7** | **3DS** — X/Y, ROSA, S/L, US/UL | `.3ds` décrypté ou `code.bin` | Patch ARM11 en place de `CoreData::Setup` & `CreateEgg` (`IsRareColor < 16` intact) | `code.ips` (26–30 o) + **ZIP SD** | **Validé émulateur** *(X, ROSA, Soleil)* · vérifié *(Ultra-Lune)* |
| **G8–G9** | **Switch 1** — LGPE, SwSh, BDSP, PLA, SV, PLZA | **`exefs/main`** *(NSO0 extrait, pas `.nsp`/`.xci`)* | Décompression LZ4 + scan AArch64 `IsRareColor < 16` & boucles PID en place | `<BUILD_ID>.ips` (IPS32) + `.pchtxt` | **Expérimental** *(tests unitaires & décodeur verts · calibrage terrain en attente)* |

### Quel fichier déposer dans ShinyForge ?
- **GB / GBC / GBA / NDS :** directement ta ROM `.gb`, `.gbc`, `.gba` ou `.nds`.
- **3DS :** ta ROM `.3ds` décryptée ou ton fichier `code.bin` extrait de l'ExeFS (exporte `code.ips` ou un **ZIP prêt-à-extraire** sur carte SD Luma3DS / Azahar).
- **Switch 1 :** **uniquement le fichier `main`** (sans extension) issu du dossier **`exefs/`** extrait de ton jeu (avec sa mise à jour active) — jamais un `.nsp`, `.xci`, `prod.keys`, `romfs/` ni `main.npdm`.
  - *Ryujinx / Eden / Citron :* clic droit sur le jeu → **Extract Data → ExeFS** → glisser `main`.
  - *Switch (Atmosphère) :* **nxdumptool** → *ExeFS section data dump* → récupérer `exefs/main`.
  - *Installation du patch :* `/atmosphere/exefs_patches/ShinyForge/<BUILD_ID>.ips` (Switch) ou `mods/contents/<TITLE_ID>/ShinyForge/exefs/<BUILD_ID>.ips` (émulateur).

---

## Architecture & ingénierie

```mermaid
flowchart LR
    A[".gb / .gbc / .gba / .nds / .3ds / code.bin / exefs/main"] --> B["Parser & Streaming (File.slice)"]
    B --> C["Scanners ASM multi-langues + Plugins ROM hacks"]
    C --> D["Patcher Shiny (SM83 / Thumb / ARM11 / AArch64) & Randomiseur G1–G5"]
    D --> E["Vérificateur (Checksum / BLZ In-Place / IPS & BPS Round-Trip)"]
    E --> F["Inspecteur ASM & Hex Diff + Export local (ROM / IPS / BPS / ZIP / PCHTXT)"]
```

### Points techniques clés
- **Zéro chargement inutile en RAM :** streaming `File.slice()` sur NDS (jusqu'à 512 Mo) et 3DS (jusqu'à 3,6 Go) — seuls l'en-tête, `arm9.bin` / `.code` et les archives NARC modifiées sont lus en mémoire.
- **Codec BLZ (Backwards LZ77) & LZ4 en TypeScript pur :** coupure optimale $T = \arg\max(\text{rawSoFar} - \text{cmpSoFar})$ garantissant zéro chevauchement lors de `MIi_UncompressBackward` sur console/émulateur, exécuté en **Web Worker** avec timeout adaptatif, `AbortSignal` et progression accessible.
- **Stub GBA v6 sans freeze (`Method_1` garanti) :** LCG G3 inline en registres CPU (~140× plus rapide que `bl Random()`), synchronisation unique post-VBlank (`REG_VCOUNT ∈ [162..217]`) et écriture atomique dans `gRngValue` — zéro VBlank split (`Method_2`/`Method_4`) et zéro softlock.
- **Preuves automatisées :** VMs zéro dépendance **Thumb-1** & **SM83** exécutant les vrais octets machine (différentiel 1 000 seeds + Monte-Carlo 120 000 tirages à `±3,5σ`), **property-based testing** (IPS, BPS, BLZ, LZ4) et **fuzzer structuré 600 entrées**.

### Mathématiques des relances PID (G3 → G9)
Pour un taux cible $p = 1/K$ à partir de la probabilité native $p_0$ (`1/8192` en G3–G5, `1/4096` en G6–G9), le nombre total de tirages $R = N + 1$ vaut :

$$R = \text{round}\left(\frac{\ln(1 - 1/K)}{\ln(1 - p_0)}\right)$$

---

## Démarrage local

Prérequis : **Node.js `>= 22.18`** (Node 24 recommandé dans [`.nvmrc`](.nvmrc), utilisé par le *type-stripping* natif pour exécuter les tests TypeScript sans transpilation).

```bash
npm ci                                        # Installation reproductible (zéro dépendance runtime)
npm run dev                                   # Serveur de développement Vite
npm test                                      # Suite complète (60/60 : unitaires, VM, property/fuzz, i18n, smoke)
npm run test:coverage                         # Suite + rapport de couverture natif Node (> 92 % sur src/core)
npm run build                                 # Vérification TypeScript strict (tsc --noEmit) + build Vite
npm run validate:rom -- chemin/vers/rom.gba 100   # Validation locale d'un dump personnel (SHA-1 + VM, aucun upload)
npm run validate:all -- chemin/vers/dossier       # Validation batch lecture seule pour docs/validation.md
```

*(Sous Windows PowerShell avec `ExecutionPolicy` stricte, utiliser `npm.cmd` ou `node --test tests/*.test.ts`.)*

---

## Structure du dépôt

```text
src/
├── core/
│   ├── asm/          # Assembleurs ARMv4T Thumb (GBA v6) & Sharp SM83 (GBC)
│   ├── gba/          # Parser & patcher G3 (CreateBoxMon)
│   ├── gbc/          # Parser & patcher G2 (DVs + checksum global)
│   ├── nds/          # NitroFS, BLZ in-place, overlays Y9/FAT, NARC & streaming Blob
│   ├── ctr/          # Parser NCSD/NCCH/ExeFS 3DS, patcher ARM11 -> code.ips
│   ├── nx/           # Décompresseur LZ4, parser NSO0 (exefs/main), scanner AArch64 -> IPS32 / .pchtxt
│   ├── plugins/      # Registre déclaratif ROM hacks (CFRU, pokeemerald, Boundless B2, Drayano)
│   ├── randomizer/   # Moteur déterministe SF4:v1 (G1/G2, G3, NDS, validateur DFS anti-cycles)
│   ├── bps.ts        # Encodeur Beat Patch System v1 (> 16 Mo, CRC-32)
│   ├── ips.ts        # Encodeur IPS standard (protection EOF multi-chunk)
│   ├── hunks.ts      # Normalisation / fusion / anti-chevauchement des hunks
│   ├── legality.ts   # Validateurs & simulateurs RNG PKHeX (G2–G9, Method 1, XORoshiro128+)
│   ├── math.ts       # Calcul des relances & simulateur de chasse (p50 / p90)
│   ├── zip.ts        # Écrivain PKZIP « stored » 0 dépendance (pack SD 3DS)
│   ├── diagnostic.ts # Rapport technique anonyme sur ROM non reconnue
│   ├── patch-validator.ts / compat-db.ts / result.ts / storage.ts / bytes.ts / constants.ts
├── i18n/             # Catalogue FR / EN sans dépendance
├── platforms/        # Catalogue plateformes & machine d'état AppState
├── ui/               # Renderers DOM inspecteur (zéro innerHTML)
├── workers/          # Web Worker typé (BLZ / LZ4) & client résilient (AbortSignal, watchdog)
├── main.ts           # Interface WCAG 2.2, streaming File.slice() & PWA
└── style.css         # Design system sobre (mode clair / fond noir, prefers-reduced-motion)
tests/
├── patcher.test.ts        # Tests unitaires G1–G9, sécurité P0, plugins, BPS, Switch, Randomizer
├── vm-stubs.test.ts       # VMs Thumb-1 & SM83 (différentiel 1k seeds + Monte-Carlo 120k + décodeurs)
├── property-fuzz.test.ts  # Property-based tests (IPS/BPS/BLZ/LZ4) + fuzzer structuré 600 cas
├── randomizer-v4.test.ts  # Déterminisme SF4:v1, anti-cycles DFS, G2 eau, correctifs terrain
├── features-v4.test.ts    # Hunt stats, ZIP 3DS, Patch Validator, Compat DB
├── architecture.test.ts   # Streaming NDS, Result, PlatformCatalog, invariants normalizeHunks
├── worker-client.test.ts  # Timeout adaptatif, watchdog progress, AbortSignal
├── i18n.test.ts           # Parité FR/EN & prefers-reduced-motion
└── smoke.test.ts          # Sécurité P0 (CSP, zéro innerHTML), contrat DOM & WCAG 2.2
scripts/
├── validate-rom.ts        # CLI validation locale unitaire (`npm run validate:rom`)
└── validate-all.ts        # CLI validation batch lecture seule (`npm run validate:all`)
docs/
├── validation.md                 # Matrice de validation & empreintes SHA-1 vérifiées
├── audit_roadmap.md              # Feuille de route & état réel du projet
├── journal_technique.md          # Dossier d'ingénierie & post-mortem émulateur
└── ShinyForge_Journal_Technique.pdf
```

---

## Documentation & gouvernance

- **Matrice de validation & preuves :** [`docs/validation.md`](docs/validation.md)
- **Journal technique (FR) :** [`docs/journal_technique.md`](docs/journal_technique.md) · [`PDF`](docs/ShinyForge_Journal_Technique.pdf)
- **Feuille de route :** [`docs/audit_roadmap.md`](docs/audit_roadmap.md)
- **Historique des versions :** [`CHANGELOG.md`](CHANGELOG.md)
- **Contribuer & sécurité :** [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

---

## Avertissement légal

Ce dépôt ne contient **aucune ROM, aucun BIOS et aucune clé cryptographique**. Tout le traitement s'exécute localement dans le navigateur de l'utilisateur sur ses propres sauvegardes personnelles.

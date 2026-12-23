# ShinyForge — Feuille de Route & État Réel du Projet (v1.0 → v5.1.3)

> Ce document est strictement aligné sur l'état vérifié du code source et de la suite de tests (**71 / 71 tests verts**, couverture `91,87 %` lignes, E2E Chromium CI vert, release `v6.0.0`). Pour la matrice détaillée de compatibilité par jeu, les empreintes SHA-1 vérifiées et les limites connues, voir [`docs/validation.md`](validation.md) et [`COMPATIBILITY_MATRIX.md`](../COMPATIBILITY_MATRIX.md).

## 1. Réalisé (v1.0 → v3.2)
- **Patcher Shiny natif (`G2 → G9`) :**
  - **G2 GBC** (`src/core/gbc/patcher.ts`, `src/core/asm/sm83.ts`) — validé émulateur *Cristal FR*.
  - **G3 GBA** (`src/core/gba/patcher.ts`, `src/core/asm/thumb.ts`) — validé émulateur mGBA + PKHeX (*Émeraude FR*, *Rouge Feu FR*), plugins CFRU / `pokeemerald-decomp`, `.ips` et `.bps` (`> 16 Mo`).
  - **G4–G5 NDS** (`src/core/nds/patcher.ts`, `blz.ts`, `overlays.ts`, `narc.ts`, `streaming.ts`) — streaming `File.slice()`, BLZ *in-place*, validé émulateur *Platine FR*, *SoulSilver FR*, *Blanc FR*, *Blanc 2 FR* (+ support complet *Boundless Black 2*).
  - **G6–G7 3DS** (`src/core/ctr/patcher.ts`) — streaming ExeFS → `code.ips` + ZIP SD prêt-à-extraire, validé émulateur *X*, *Rubis Oméga*, *Soleil* (vérifié *Ultra-Lune*).
  - **G8–G9 Switch 1** (`src/core/nx/lz4.ts`, `nso.ts`, `patcher.ts`) — NSO0 `exefs/main` → `<BUILD_ID>.ips` (IPS32) & `.pchtxt` ; validé émulateur *PLZA*, calibré *PLA* / *SwSh* (*LGPE*, *BDSP*, *SV* expérimentaux).
- **Randomiseur & QoL 100 % Navigateur (`G1 → G5`) :**
  - `src/core/randomizer/` (`rng.ts`, `types.ts`, `validator.ts`, `gb.ts`, `gba.ts`, `nds.ts`) : profils 1-clic, évolutions par échange/beauté, taux capture min., starters (aléatoire / 3 stades, y compris Labo du Prof. Chen FRLG), sauvages (G1, G2 herbes 47 o + eau 9 o, G3, NDS `encdata.narc`), dresseurs + boost niveau, talents filtrés, stats (BST intact), types, évolutions aléatoires acycliques et Spoiler Log `.txt`.

## 2. Transformation Qualité & Sortie v5.0 (Phases 0 → 9)
- [x] **Phase 0 (`v4.0`) :** `normalizeHunks` unique + fix frontière IPS `0x454F45`/`0x454F46`, stub GBA sans `r9` + restauration `rOut` + magie `SFv1`, fail-closed `gba-pokeemerald`, `safeStorage`, promesses produit honnêtes et seuil dynamique par génération.
- [x] **Phase 1 (`v4.1`) :** VMs zéro dépendance Thumb-1 (`tests/vm/thumb-vm.ts`) & SM83 (`tests/vm/sm83-vm.ts`), test différentiel 1 000 seeds, Monte-Carlo 120 000 tirages (`±3,5σ`), décodeurs ARM11/AArch64 et CLI `npm run validate:rom`.
- [x] **Phase 2 (`v4.2`) :** Property-based testing (IPS/BPS/BLZ/LZ4 à back-references), fuzzer structuré 600 entrées, garde-fou pointeurs ROM sur `findFreeSpace`, `readAsciiDiagnostic`, plafond LZ4 adaptatif.
- [x] **Phase 3 (`v4.3`) :** SHA pinning de toutes les GitHub Actions, Dependabot, CodeQL, `npm audit`, coverage natif Node en CI, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, templates d'issues/PR et `public/_headers`.
- [x] **Phase 4 (`v4.4`) :** `Result<T, AppError>`, extraction de `buildStreamingNdsBlob` dans `src/core/nds/streaming.ts`, `PLATFORM_CATALOG`, `AppState` et `src/ui/inspector.ts`.
- [x] **Phase 5 (`v4.5`) :** `WorkerClient` résilient (timeout adaptatif 20–90 s, watchdog rafraîchi par `progress`, `AbortSignal`, zéro fallback aveugle sur erreur métier) + barre `<progress>` accessible.
- [x] **Phase 6 (`v4.6`) :** Settings String versionné `SF4:v1:` (rétrocompatible `SF3:`), *rejection sampling* sans biais, validateur DFS anti-cycles d'évolution, sauvages eau G2 GBC et snapshot SHA-256.
- [x] **Phase 7 (`v4.7`) :** Simulateur de chasse (`p50`/`p90`), écrivain ZIP « stored » maison (export SD 3DS), liens partageables `#cfg=SF4:v1:...`, `Patch Validator` et `Compatibility Lab`.
- [x] **Phase 8 (`v4.8`) :** Internationalisation FR / EN instantanée (`src/i18n/catalog.ts`) avec test de parité stricte, `prefers-color-scheme` et `prefers-reduced-motion`.
- [x] **Phase 9 (`v5.0`) :** `docs/validation.md`, `README.en.md`, PWA hors-ligne (`manifest.webmanifest` + `sw.js`) et synchronisation documentaire.

## 3. Validations Terrain & Correctifs (`v5.1.0 → v5.1.3`)
- [x] **`v5.1.0` — Stub GBA v6 (`Method_1` garanti + zéro freeze) & validation 11/11 ROMs :** LCG G3 inline en registres CPU + synchro post-VBlank `REG_VCOUNT ∈ [162..217]` + écriture atomique `gRngValue` ; validation mGBA + PKHeX sur **Émeraude FR** (6/6) et **Rouge Feu FR** (3/3) ; batch `npm run validate:all` (`11/11 ✓`) ; PWA *network-first* sur HTML.
- [x] **`v5.1.1` — Correctifs terrain Randomizer G2/G3 (28/28 sur 7 vraies ROMs) :** isolation des banques G2 `0xFF`-terminated (0 faux positif sur Cristal FR), détection des 3 starters du Labo du Prof. Chen sur FRLG (`setvar 0x4001..0x4003`), **60 / 60 tests verts**.
- [x] **`v5.1.2` — Blanc 2 FR validé & support complet *Boundless Black 2* (`IMWE`) :** promotion de **Blanc 2 FR** en `validated-emulator` + PKHeX (3/3 légaux, zéro lag) ; mode `1/1` garanti BLZ *in-place* (`nop` des 3 décrémentations Swan/CTRMap + repatch bidirectionnel) et fix BLZ `1/512` sur *Boundless Black 2*.
- [x] **`v5.1.3` — Guidage Switch `exefs/main`, i18n automatique & refonte documentation :** Étape 1 dédiée dans le Guide Switch, garde-fous `.nsp`/`.xci`/`.npdm`, version anglaise intégrale avec détection automatique via `navigator.languages` + guides bilingues 3DS/Switch, refonte complète `README.md` / `README.en.md` / `docs/journal_technique.md` (+ PDF A4 régénéré) et `.github/ISSUE_TEMPLATE/config.yml`.

## 4. Suite ouverte (post-v5.1)
- Calibrage terrain sur vrais dumps Switch 1 (`exefs/main`) et matériel réel (flashcart / Luma3DS / Atmosphère) via `npm run validate:rom` et les rapports diagnostiques communautaires.
- Extensions randomiseur optionnelles (movesets/learnsets, thème de type par champion d'arène, visionneuse HTML de Spoiler Log) uniquement accompagnées de fixtures et tests de régression.

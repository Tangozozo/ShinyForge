<p align="center">
  <img src="assets/logo.svg" alt="ShinyForge" width="840" />
</p>

<p align="center">
  <strong>🇫🇷 Français</strong> · <a href="README.en.md">🇬🇧 English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/100%25_Client--Side-Zero_Backend-16181D?style=flat-square" alt="100% Client-Side" />
  <img src="https://img.shields.io/badge/Générations-G1_→_G9-E09132?style=flat-square" alt="G1 to G9" />
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml/badge.svg" alt="CI & Deploy" /></a>
  <img src="https://img.shields.io/badge/Tests-58%2F58_Passing-2EA043?style=flat-square" alt="Tests Passing" />
  <a href="https://tangozozo.github.io/ShinyForge/"><img src="https://img.shields.io/badge/Demo-GitHub_Pages-16181D?style=flat-square" alt="Live Demo" /></a>
</p>

**ShinyForge** est une application web **100 % client-side** (TypeScript + Vite) qui modifie le taux d'apparition des Pokémon chromatiques (**G2 → G9** : GBC, GBA, NDS, 3DS et Switch 1 *expérimental*) et propose un randomiseur / QoL (**G1 → G5**) par injection d'assembleur et patch binaire en mémoire locale — **sans jamais altérer les seuils shiny natifs** (DVs G2, `< 8` en G3–G5, `< 16` en G6–G9).

> **Garantie exacte :** ShinyForge modifie uniquement les relances shiny selon les paramètres et versions listés (aucun patch visuel). Les résultats respectent les seuils shiny natifs de la génération ; la légalité complète d'une rencontre dépend du jeu, de la méthode de rencontre (ex. Synchro / Joli Sourire en G3 pouvant être écrasés lors d'une relance `CreateBoxMon`) et n'est garantie que pour les cas explicitement validés. Évite d'utiliser des ROMs ou patchs en jeu en ligne compétitif / GTS / HOME sans vérification préalable.

---

## Générations supportées & validations émulateur

| Gén. | Console & Jeux | Format d'entrée | Mécanisme de patch 100 % légal | Sortie | Statut |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **G2** | **GBC** — Or, Argent, Cristal | `.gbc` / `.gb` | Hooks SM83 (`Random`, `BattleRandom`, `InitEgg`) + checksum global `0x014E` | `.gbc` + `.ips` | Validé émulateur *(Cristal FR)* |
| **G3** | **GBA** — R/S/É, RF/VF | `.gba` | Hook `CreateBoxMon` (`OT_ID_PLAYER_ID`) + trampoline ARMv4T + boucle PID | `.gba` + `.ips` | Validé émulateur *(Émeraude FR)* |
| **G4** | **NDS** — DPPl, HGSS | `.nds` (streaming `File.slice`) | Hook `BoxPokemon_InitWith` + lecture `*gSaveData → TrainerInfo` + recompression BLZ en place | `.nds` | Validé émulateur *(Platine FR, SoulSilver FR)* |
| **G5** | **NDS** — N/B, N2/B2 (+ hacks) | `.nds` (streaming `File.slice`) | Hook `CalcPID` (genre + talent préservés) + recompression BLZ en place + CRC-16 `0x15E` | `.nds` | Validé émulateur *(Blanc FR)* · vérifié *(Blanc 2 / Noir 2, Boundless Black 2)* |
| **G6–G7** | **3DS** — X/Y, ROSA, S/L, US/UL | `.3ds` décrypté ou `code.bin` | Patch ARM11 en place des boucles natives `CoreData::Setup` & `CreateEgg` (`IsRareColor < 16` intact) | `code.ips` (26–30 o) | Validé émulateur *(Pokémon X, ROSA, Soleil)* |
| **G8–G9** | **Switch 1** — LGPE, SwSh, BDSP, PLA, SV, PLZA | `exefs/main` (NSO0, sans clés) | Décompression LZ4 + scan ARM64 (AArch64) `IsRareColor < 16` & boucles PID en place | `<BUILD_ID>.ips` (IPS32) + `.pchtxt` | Implémenté (tests unitaires verts · guide Atmosphère/Ryujinx/Eden inclus) |

---

## Architecture technique

```mermaid
flowchart LR
    A[".gbc / .gba / .nds / .3ds / code.bin"] --> B["Header & Container Parser (File.slice)"]
    B --> C["Scanner de signatures ASM multi-langues"]
    C --> D["Générateur de relances légales (SM83 / Thumb / ARM11)"]
    D --> E["Vérificateur (Checksum / BLZ In-Place / IPS Round-Trip)"]
    E --> F["Inspecteur ASM & Hex Diff + Export local"]
```

### Points techniques clés
- **Streaming mémoire (`File.slice`) :** sur NDS (jusqu'à 512 Mo) et 3DS (jusqu'à 3,6 Go), seuls l'en-tête et l'exécutable (`arm9.bin` ~500 Ko ou `.code` ~3 Mo) sont lus en RAM. L'export NDS reconstruit un `Blob` en streaming sans dupliquer 512 Mo ; la 3DS exporte un `code.ips` de **26 à 30 octets** prêt pour **Azahar / Citra / Luma3DS**.
- **Codec BLZ (Backwards LZ77) en TypeScript :** implémentation complète (`src/core/nds/blz.ts`) avec coupure optimale `T = argmax(rawSoFar - cmpSoFar)` garantissant zéro chevauchement lors de la décompression en place `MIi_UncompressBackward` sur console/émulateur.
- **Détection multi-langues sans offsets figés :** chaque routine (`Random`, `CreateBoxMon`, `BoxPokemon_InitWith`, `CalcPID`, `IsRareColor`) est localisée par signature binaire, avec extraction dynamique des cibles `BL` et inspection ASM + Hex Diff avant téléchargement.

### Mathématiques des relances PID (G3 → G7)
Pour un taux cible $p = 1/K$ à partir de $p_0$ (`1/8192` en G3–G5, `1/4096` en G6–G7), le nombre total de tirages $R = N + 1$ vaut :

$$R = \text{round}\left(\frac{\ln(1 - 1/K)}{\ln(1 - p_0)}\right)$$

---

## Documentation d'ingénierie & Post-Mortem Technique

L'intégralité de la démarche d'ingénierie, des obstacles rencontrés lors des tests réels en émulateur et de leurs résolutions est disponible en deux formats :
- **Matrice de Validation & Preuves :** [`docs/validation.md`](docs/validation.md)
- **Dossier technique complet (Markdown) :** [`docs/journal_technique.md`](docs/journal_technique.md)
- **Dossier technique exporté (PDF A4) :** [`docs/ShinyForge_Journal_Technique.pdf`](docs/ShinyForge_Journal_Technique.pdf)
- **Audit & Roadmap :** [`docs/audit_roadmap.md`](docs/audit_roadmap.md)
- **Gouvernance & Sécurité :** [`CHANGELOG.md`](CHANGELOG.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

### Synthèse des défis techniques résolus en émulateur

| Génération | Symptôme / Contrainte | Cause racine | Solution retenue |
| :--- | :--- | :--- | :--- |
| **G2 (GBC)** | Faux site DVs détecté en Banque 2 | Séquence quasi identique appelant `GetScriptByte` au lieu de `Random` | Vérification stricte de la cible `CALL` + recalcul checksum global `0x014E..0x014F` |
| **G3 (GBA)** | Branchement Thumb `BL` hors portée vers la fin de ROM | ARMv4T Thumb 16-bit sans `BLX imm` sur grande distance | Trampoline `ldr r3, [pc, #...]; bx r3` + filtrage strict `OT_ID_PLAYER_ID` (exclut PNJ) |
| **G4 (Platine)** | Starters et sauvages non shiny au taux `1/1` | En G4, starters (`0x5498E`) et sauvages (`0x74112`…) passent `otIdType = 0` (`OTID = 0`) ; filtrer `otIdType == 1` les ignorait | Résolution automatique de `*gSaveData → SaveData_GetTrainerInfo() → +0x10` (avec garde `NULL` sur écran titre) et exclusion stricte de `otIdType == 2` (PNJ) |
| **G4/G5 (NDS)** | Impossible d'agrandir `arm9.bin` via `autoload` ITCM | Sur Platine, seuls 40 octets séparent `arm9.bin` d'`arm9OvlOffset` | Code cave universelle dans les chaînes statiques Lotcheck `[SDK+NINTENDO:` (`0x0BC4` / `0x1050`), hors Secure Area et hors flux BLZ |
| **G4 (SoulSilver) & G5 (Blanc)** | SoulSilver ne boot pas ; Blanc freeze lors du dialogue avec la mère | `MIi_UncompressBackward` décompresse **en place** dans un buffer RAM unique : compresser jusqu'à `0x4000` provoquait `outPos < inPos` (1 136 o corrompus sur SoulSilver, 24 o à `0x4009` sur Blanc) | Coupure optimale `T = argmax(rawSoFar - cmpSoFar)` garantissant `outPos >= inPos` partout + simulation matérielle `blzDecompressInPlace` avant export |
| **G6–G7 (3DS)** | Réécrire 2–3,6 Go de `.3ds` impossible en navigateur | Exécutable ARM11 compressé BLZ dans ExeFS | Streaming `File.slice()` sur l'ExeFS uniquement + patch en place de `CoreData::Setup` & `CreateEgg` → export `code.ips` (26–30 o) pour **Azahar / Citra / Luma3DS** |

---

## Roadmap du projet

### Complété (v1.0 → v2.0 — Taux Shiny Légal G2 → G9 + Plugins + Switch 1 + Légalité PKHeX)
- [x] **Phase 1 — Socle + G3 GBA Officiels** (Rubis, Saphir, Émeraude, RF, VF — validé émulateur Émeraude FR)
- [x] **Phase 2 — G2 GBC Officiels** (Or, Argent, Cristal — validé émulateur Cristal FR)
- [x] **Phase 3 — G4 & G5 NDS Officiels** (DPPl, HGSS, N/B, N2/B2 + streaming `File.slice()` + codec BLZ en place — validé émulateur Platine FR, SoulSilver FR, Blanc FR ; vérifié Blanc 2 / Noir 2)
- [x] **Phase 4 — G6 & G7 3DS Officiels** (`.3ds` décrypté / `code.bin` → `code.ips` Azahar/Citra/Luma3DS — validé émulateur Pokémon X, ROSA et Soleil)
- [x] **v1.1 (P0 Sécurité & Robustesse)** : zéro `innerHTML`, CSP stricte (`connect-src 'none'`), polices système, BLZ anti-bombe & bornes strictes, IPS `EOF` multi-chunk & borne 16 Mo, `.3ds` multi-tranches.
- [x] **Phase 5 — Déploiement & Finitions UX** : CI GitHub Actions (`test` + `build`) → **[GitHub Pages live](https://tangozozo.github.io/ShinyForge/)**, onglet **Guide 3DS (Luma)** pas à pas, précision taux encodé ARM11, debounce + `localStorage`.
- [x] **Phase 6 — Validation 100 % Officielle (G6/G7 & G4)** : ROSA et Soleil validés émulateur, auto-décompression BLZ sur `code.bin`, fallback dynamique `IsRareColor` G7, scan `SaveData_Ptr` DP.
- [x] **Phase 7 — Architecture Plugins ROM Hacks (`src/core/plugins/`)** : registre déclaratif par signatures wildcard, idempotence « déjà patché », migration *Boundless Black 2*, plugins **CFRU** (*Unbound* / *Radical Red*), **`pokeemerald`-decomp**, **Drayano** (restauration `< 8` légal), streaming **Overlays NDS (Y9 / FAT)** et **diagnostic technique anonyme** sur ROM non reconnue.
- [x] **Phase 8 — Web Worker, Export `.bps` & Granularité** : Web Worker typé zero-copy (`src/workers/patch.worker.ts`, BLZ NDS + LZ4 Switch) + encodeur **`.bps` (Beat Patch System v1)** paresseux pour GBA 32 Mo + toggles par source (G2 / 3DS) + levée optionnelle des shiny-locks (G5 / 3DS) + inspection du taux déjà patché.
- [x] **Phase 9 — G8 & G9 Nintendo Switch 1 (dont *Légendes*)** : parser **NSO0** (`exefs/main`, décompression **LZ4** anti-bombe, extraction du Build ID) → scanner **ARM64 (AArch64)** → export **`<BUILD_ID>.ips` (IPS32)** et **`.pchtxt`** + onglet **Guide Switch** (Atmosphère / Ryujinx / Eden).
- [x] **Phase 10 — Audit Légalité PKHeX, Préservation RNG & Smoke Tests UI** : simulateurs & validateurs natifs (`src/core/legality.ts` : DVs G2, Méthode 1 PID/IV + Nature Synchro G3/G4, genre/talent G5, XORoshiro128+ Switch), routine ARMv4T Thumb `mod25` vérifiée par VM, et smoke-tests UI/CSP/WCAG (`tests/smoke.test.ts`).

### v3.0 — Randomiseur & QoL 100 % Navigateur (G1 → G5 · voir [`docs/audit_roadmap.md`](docs/audit_roadmap.md))
- [x] **Lot R1 — Socle Randomizer & G3 GBA** *(R/S/É, RF/VF)* : PRNG seedé (`src/core/randomizer/`), 4 presets (*Off · QoL · Nuzlocke · Chaos*) + contrôle libre (*Perso*), Spoiler Log `.txt`, suppression évolutions par échange/beauté, taux capture min., Starters (aléatoire / 3 stades), Sauvages (BST ±15 % / sans légendaires), Dresseurs (+ boost niveau), Talents (sans Garde Mystik / Absentéisme).
- [x] **Lot R2 — G1 Game Boy & G2 GBC** *(Rouge/Bleu/Jaune + Or/Argent/Cristal)* : mode Randomiseur & QoL sur G1 et G2 (`src/core/randomizer/gb.ts`, table IDs internes 1–151 anti-MissingNo, sauvages G1 et G2 herbes 47 o avec BST ±15 % et sans légendaires, évolutions par échange niv. 37, taux capture, checksum `0x014E`), cumulable avec le taux shiny G2, et guides détaillés 3DS/Switch (console CFW & émulateurs).
- [x] **Lot R3 — G4 & G5 NDS en streaming (`src/core/nds/narc.ts`, `src/core/randomizer/nds.ts`)** : parser NitroFS FNT/FAT/NARC via `File.slice()` (zéro chargement complet de 512 Mo) + sauvages (`encdata.narc` DPPl 424 o, HGSS 196 o, BW/BW2 232 o avec BST ±15 % et sans légendaires), évolutions par échange/beauté, taux capture, talents (sans Garde Mystik / Absentéisme / Début Calme / Défaitiste), dresseurs (+ boost niveau) et Spoiler Log `.txt` sur DPPl, HGSS, N/B et N2/B2.
- [x] **Lot R4 — Mode Avancé / IronMON** : preset **IronMON** en 1 clic (`Off · QoL · Nuzlocke · Chaos · IronMON · Perso`), mélange des **Stats de base** (BST total strictement conservé), **Types aléatoires** (sans type `???` ni glitch G1/G2), et **Évolutions aléatoires** (G3–G5).
- [x] **v4.0 → v5.0 — Qualité, Preuves Machine & Produit (Phases 0 à 9)** : `normalizeHunks` + fix IPS `EOF`, stub GBA sans `r9` + fail-closed `pokeemerald`, **VMs Thumb-1 & SM83** (différentiel 1k seeds + Monte-Carlo 120k), **property-based tests & fuzzer structuré 600 cas**, CI durcie (SHA pinning, Dependabot, CodeQL, coverage > 92 %), `Result`/`PlatformCatalog`/`AppState`, Worker résilient + progression, Randomiseur v4 (`SF4:v1:`, anti-cycles DFS, eau G2), simulateur de chasse (`p50`/`p90`), **export ZIP SD 3DS**, liens `#cfg=`, **i18n FR/EN**, **PWA hors-ligne**, [`docs/validation.md`](docs/validation.md) et [`README.en.md`](README.en.md).
- [ ] **Calibrage terrain Switch / matériel réel** : validation sur vrais binaires `exefs/main` Switch et consoles d'origine via `npm run validate:rom`.

---

## Démarrage local

```bash
npm install
npm run dev      # Serveur de développement Vite
npm test         # Suite de tests unitaires (node --test)
npm run build    # Vérification TypeScript + build de production
```

*(Sous Windows PowerShell avec politique d'exécution stricte, utiliser `npm.cmd` à la place de `npm`.)*

---

## Structure du projet

```text
src/
├── core/
│   ├── asm/        # Assembleurs Thumb ARMv4T (GBA) et SM83 (GBC)
│   ├── gba/        # Parser & patcher G3 (CreateBoxMon)
│   ├── gbc/        # Parser & patcher G2 (DVs + checksum global)
│   ├── nds/        # Parser NitroFS, codec BLZ in-place, overlays Y9/FAT, hooks G4/G5
│   ├── ctr/        # Parser NCSD/NCCH/ExeFS 3DS, patcher ARM11 -> code.ips
│   ├── nx/         # Décompresseur LZ4, parser NSO0, scanner ARM64 -> IPS32 / .pchtxt
│   ├── plugins/    # Registre déclaratif ROM hacks (CFRU, pokeemerald, Boundless B2, Drayano)
│   ├── randomizer/ # Moteur Randomiseur & QoL seedé (PRNG, presets, G3 GBA multi-langues)
│   ├── bps.ts      # Encodeur Beat Patch System v1 (>16 Mo, CRC-32)
│   ├── bytes.ts    # Helpers binaires partagés (ASCII, LE u32)
│   ├── diagnostic.ts # Rapport technique anonyme sur ROM non reconnue
│   ├── ips.ts      # Encodeur IPS standard
│   ├── legality.ts # Validateurs & simulateurs RNG PKHeX (G2–G9, Méthode 1, XORoshiro128+)
│   └── math.ts     # Calcul exact des relances PID
├── workers/
│   └── patch.worker.ts # Web Worker typé (BLZ NDS & LZ4/ARM64 Switch)
├── main.ts         # Interface WCAG 2.2, streaming File.slice() & inspecteur ASM/Hex
└── style.css       # Design system sobre (mode clair / fond noir)
tests/
├── patcher.test.ts # 32 tests unitaires (G1–G9, P0 sécurité, plugins, overlays Y9, BPS, Switch, Randomizer)
├── vm-stubs.test.ts # 6 tests VM (exécution réelle octets Thumb-1 GBA/NDS & SM83 GBC + différentiel + Monte-Carlo)
├── property-fuzz.test.ts # 5 suites property-based (IPS/BPS/BLZ/LZ4) + fuzzer structuré (600 en-têtes mutés)
└── smoke.test.ts   # 3 smoke-tests UI/CSP/WCAG (zéro innerHTML, contrat DOM, onglets, defaults)
scripts/
└── validate-rom.ts # CLI local `npm run validate:rom -- <rom>` (SHA-1/SHA-256 + VM sans upload)
docs/
├── journal_technique.md
└── ShinyForge_Journal_Technique.pdf
```

---

## Avertissement légal

Ce dépôt ne contient **aucune ROM, aucun BIOS et aucun fichier sous copyright**. Tout le traitement s'exécute localement dans le navigateur de l'utilisateur sur ses propres sauvegardes personnelles.

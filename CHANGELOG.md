# Changelog

Toutes les évolutions notables de **ShinyForge** sont documentées dans ce fichier, selon le format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le versionnement sémantique ([SemVer](https://semver.org/)).

## [6.0.0] — 2026-12-23
### Intégrité Binaire Prouvée, SHA-256 Bout-en-Bout, E2E Chromium CI & Undo/Redo UI
- **Intégrité binaire & sécurité P0/P1 (`BL-01..BL-06`) :**
  - Vérification différentielle `assertDifferentialPatch` branchée dans les patchers GBC/GBA/NDS et rollback déterministe `revertPatchHunks` (avec `hunk.before` complet sur NDS ARM9, overlays Y9 et 4 NARCs).
  - Rejet explicite des écritures OOB IPS (RLE/normal), anti-OOM BLZ (`literalMap` uniquement si `trackOffsets`), parcours NitroFS FNT itératif (anti-stack-overflow), validation stricte FAT NARC, correction du stride `trpoke` NDS sous padding 4 octets (`trdata[0]` flags), validation post-randomisation `validateEvolutionGraph`, anti-aliasing overlays/NSO, anti-Zip-Slip et bornes ZIP32.
  - Durcissement des frontières plugins GBA (`validateGbaPluginData`) et NDS (`isShinyOffset`, copies défensives, `normalizeHunks`), round-trip rétrocompatible `banBrokenAbilities: false` dans `SF4:v1`, et garde anti-race `fileLoadSeq` + `MAX_3DS_CODE_BYTES` sur `.3ds`.
- **Intégrité cryptographique & CI (`BL-07`, `BL-09`, `BL-10`) :**
  - Contrôle SHA-256 interne **3DS ExeFS `.code`** (slot inversé) et **Switch 1 NSO0 `.text`** (`0xA0..0xBF`) avec alertes explicites si divergent.
  - Bloc `<details>` SHA-256 source/cible facultatif dans l'inspecteur Hex Diff (`src/ui/inspector.ts`, zéro `innerHTML`).
  - Typecheck TypeScript strict sur `scripts/` (`tsconfig.scripts.json`) et smoke test E2E **Chromium réel** (`scripts/e2e-smoke.mjs`) branchés dans GitHub Actions CI.
- **Architecture & UX (`BL-08`, `BL-12`) :**
  - Badges de validation réels `src/core/compat-db.ts` branchés en UI pour GBC, GBA, NDS, 3DS et Switch 1.
  - Extraction modulaire de `src/ui/export-helpers.ts`, `src/ui/config-panel.ts` et `src/app/rom-loader.ts` (utilisant `Result<T, AppError>` en production).
  - Historique `ConfigHistory` **Annuler / Rétablir / Réinitialiser** bilingue FR/EN + raccourcis clavier `Ctrl+Z` / `Ctrl+Y` sécurisés hors champs de saisie.
  - **71 / 71 tests verts**, couverture `91,87 %` lignes / `81,58 %` branches, CodeQL & E2E Chromium CI verts.

## [5.1.3] — 2026-12-17
### UX Switch (`exefs/main`) & Refonte Documentation GitHub
- **Version anglaise complète & détection automatique navigateur (`src/i18n/catalog.ts`, `index.html`, `src/main.ts`, `src/ui/inspector.ts`) :**
  - Détection automatique via `navigator.languages` (sans verrouiller `localStorage` au démarrage, avec suivi en direct de `languagechange` tant que l'utilisateur ne clique pas manuellement sur `FR / EN`).
  - Traduction complète de toute l'interface, des profils, options du randomiseur, résumés/erreurs dynamiques, inspecteur Hex Diff et des guides complets **3DS (Luma / Azahar)** et **Switch (Atmosphère / Ryujinx / Eden)** (zéro `innerHTML`).
- **Clarification entrée Switch (`index.html`, `src/main.ts`) :**
  - Ajout d'une **Étape 1** explicite dans le **Guide Switch** détaillant comment extraire `exefs/main` (Ryujinx / Eden / Citron via *Extract Data → ExeFS* et Switch/Atmosphère via *nxdumptool*), quels fichiers ne pas déposer (`.nsp`, `.xci`, `romfs/`, `main.npdm`, `rtld`, `sdk`, `subsdk*`) et l'importance de la mise à jour active (`BUILD_ID`).
  - Libellé de la zone de dépôt clarifié (`exefs/main (Switch)`).
  - Garde-fous dédiés dans `src/main.ts` sur `.nsp`/`.xci`/`.nsz`/`.xcz` et `.npdm` affichant un message d'aide explicite au lieu de l'erreur générique de taille GBC/GBA.
- **Refonte GitHub & synchronisation documentaire :**
  - Mise à jour complète de `README.md`, `README.en.md`, `docs/audit_roadmap.md`, `docs/journal_technique.md` (alignement `v5.1.3`, `60/60` tests, matrice G1 → G9, guide fichiers d'entrée, arborescence réelle).
  - Ajout de `.github/ISSUE_TEMPLATE/config.yml` (sécurité, liens utiles, désactivation des issues vides) et actualisation des templates d'issues et `AGENTS.md`.

## [5.1.2] — 2026-12-09
### Support complet Pokémon Boundless Black 2 (`IMWE`) & Validation Blanc 2 FR
- **Boundless Black 2 (`src/core/plugins/nds-boundless-bw2.ts`) :**
  - Ajout du mode **`1/1` garanti** par désactivation (`nop`) des 3 décrémentations Swan/CTRMap (`sub r6/r5, #1`) + recompression BLZ *in-place* vérifiée + mise à jour CRC-16 Modbus (`isShiny < 8` et shiny-locks préservés) + repatch bidirectionnel (`1/1` ↔ taux finis).
  - Correction du crash BLZ round-trip sur le taux **`1/512`** (taux natif de Boundless Black 2 v1.0.9 = 15 relances) et support propre de **`1/32`** (`255` relances).
  - Routage automatique vers le Web Worker BLZ dans `src/main.ts` pour les modes BLZ de Boundless Black 2.
  - Vérifié en lecture seule sur `Boundless Black 2 v1.0.9 FR (RC4)` (`512 Mo`) : tous les taux (`1/8192`, `1/512`, `1/100`, `1/50`, `1/32`, `1/1`, repatch `1/1 → 1/100`) + Randomizer 4/4 presets.
- **Validation émulateur + PKHeX (G5) :** promotion de **Pokémon Blanc 2 FR (`IRDF`, 512 Mo)** en `validated-emulator` (`3/3` shinies légaux sans lag).

## [5.1.1] — 2026-12-09
### Correctifs terrain Randomizer G2/G3 (stress-test 28/28 sur 7 vraies ROMs) & Rouge Feu FR
- **Randomizer G2 GBC (`src/core/randomizer/gb.ts`) :** correction d'un crash critique (`Chevauchement de hunks`) et élimination des faux positifs sur **Pokémon Cristal (FR)** : terminateur `0xFF` obligatoire, unicité des paires `(group, map)` avec `map` étendu jusqu'à `100` (donjons Johto), isolation des tables eau sur la même banque 16 Ko que l'herbe (`91` zones d'herbe + `62` zones d'eau exactes en banque 10, `0` faux positif, IPS + checksum `0x014E` vérifiés sur les 4 presets).
- **Randomizer G3 GBA FRLG (`src/core/randomizer/gba.ts`) :** détection des 3 starters officiels du Labo du Prof. Chen (`setvar 0x4001/0x4002/0x4003` universel multi-langues) pour **Pokémon Rouge Feu / Vert Feuille** (auparavant `starterOffsets: null`).
- **Validation terrain 28/28 (7 vraies ROMs G2–G5 × 4 presets *QoL / Nuzlocke / Chaos / IronMON*) :** Cristal FR, Émeraude FR, Rouge Feu FR, Platine FR, SoulSilver FR, Blanche FR et Blanche 2 FR — **60 / 60 tests verts**.
- Inclut le correctif `REG_VCOUNT ∈ [162..217]` (suppression du softlock combat sauvage sur Rouge Feu FR) et la promotion de `BPRF` en `validated-emulator` (`3/3` shinies légaux PKHeX).

## [5.1.0] — 2026-12-09
### Stub GBA v6 (`Method_1` garanti + zéro freeze) & Validation terrain 11/11 ROMs
- **Stub GBA v6 (`src/core/asm/thumb.ts`, `src/core/gba/patcher.ts`) :** remplacement de la boucle `bl Random()` par le LCG G3 inline en registres CPU (`mul r0, r2` + `add r0, r0, r3`, zéro accès RAM dans la boucle, ~140× plus rapide, zéro freeze en `1/1`), suivi d'une unique synchronisation matérielle post-VBlank (`REG_VCOUNT ∈ [162..217]`, ≤ 16 ms max, ≥ 171 scanlines avant VBlank) et écriture atomique de la graine exacte dans `gRngValue` (`0x03005D80` Émeraude / `0x03004F50` Rouge Feu). Élimine définitivement les VBlank splits `Method_2` / `Method_4` sur les starters et rencontres fixes ainsi que le softlock de transition sauvage sur Rouge Feu.
- **Validation émulateur mGBA + PKHeX (G3 GBA) :**
  - **Pokémon Émeraude FR (`BPEF`)** : 6/6 shinies en `1/1` (Starter Poussifeu `Method_1` + Chenipotte, Zigzaton, Medhyena, Goélise, Nénupiot) 100 % légaux dans PKHeX, sans aucun freeze.
  - **Pokémon Rouge Feu FR (`BPRF`)** : 3/3 shinies en `1/1` (Starter Bulbizarre `Method_1` + Roucool, Rattata) 100 % légaux dans PKHeX, sans aucun freeze.
- **Validation batch sur 11 vraies ROMs originales (G2 → G7, `11/11 ✓`) :** empreintes SHA-1 publiques ajoutées à `docs/validation.md` et support streaming `.3ds` (ExeFS + BLZ) ajouté à `scripts/validate-all.ts`.
- **Correctifs terrain :**
  - `findFreeSpace` GBA saute désormais automatiquement tout bloc `0xFF` référencé par un faux positif pointeur ROM (zéro avertissement parasite sur Émeraude FR).
  - Service Worker PWA (`public/sw.js`) passé en *network-first* sur les navigations HTML pour que chaque déploiement s'applique immédiatement en ligne.

## [5.0.1] — 2026-12-09
### Correctifs Post-Audit v2.0
- **Cohérence `docs/validation.md` :** clarification explicite de la ligne Émeraude FR (distinction stub v1–v3 validé émulateur vs stub v5 sans `r9` testé VM en attente de re-test mGBA) + colonnes SHA-1 / émulateur / date.
- **Invariants `normalizeHunks` (`src/core/hunks.ts`) :** rejet explicite des offsets non entiers / non finis / négatifs et de `before.length > after.length` (+ test unitaire dédié, **59 / 59 tests verts**).
- **CI Node 24 & Dependabot groupé :** mise à jour des Actions épinglées par SHA vers `checkout@v7`, `setup-node@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5` et `codeql-action@v4` (`init` + `analyze` synchronisés) + ajout de `groups:` dans `.github/dependabot.yml`.
- **Script batch `npm run validate:all` (`scripts/validate-all.ts`) :** valide un dossier complet de ROMs locales en lecture seule (SHA-1 + VM Thumb-1 + `verifyIpsRoundTrip`) et génère le tableau Markdown pour `docs/validation.md`.

## [5.0.0] — 2026-12-09
### Documentation Bilingue, Matrice de Preuves & PWA Hors-Ligne (Phase 9 — Sortie v5.0)
- Création de `docs/validation.md` : matrice de validation transparente par jeu/génération (niveaux de preuve, protocole, sauvegarde `.sav`, retour arrière et contribution locale via `npm run validate:rom`).
- Création de `README.en.md` (documentation complète en anglais) avec sélecteur `FR / EN` croisé dans `README.md`.
- Réécriture et alignement intégral de `docs/audit_roadmap.md` sur le code réel (suppression de toute référence obsolète).
- Mode **PWA 100 % hors-ligne** (`public/manifest.webmanifest`, `public/sw.js` same-origin, directive `manifest-src 'self'` dans la CSP et enregistrement automatique en production).

## [4.8.0] — 2026-12-09
### UX, Accessibilité & Internationalisation FR / EN (Phase 8)
- Internationalisation FR / EN sans dépendance (`src/i18n/catalog.ts`) avec sélecteur instantané `FR / EN` dans la barre supérieure, détection de la langue du navigateur, persistance `safeStorage` et mise à jour de `<html lang>`.
- Respect natif de `prefers-color-scheme` (thème initial OS) et `@media (prefers-reduced-motion: reduce)` dans `src/style.css`.
- Ajout de `tests/i18n.test.ts` garantissant la parité stricte des clés FR/EN et la correspondance exacte de tous les `data-i18n` de `index.html` (**58 / 58 tests verts**).

## [4.7.0] — 2026-12-09
### Fonctionnalités Phare Produit (Phase 7)
- **Simulateur de chasse statistique (`computeHuntStats`)** : affichage en direct de la médiane (`p50`) et du 90e percentile (`p90`) de rencontres dans l'UI.
- **Export ZIP SD prêt-à-extraire (`src/core/zip.ts`, 0 dépendance)** : archive PKZIP « stored » avec CRC-32 pour 3DS (`luma/titles/<TID>/code.ips` + `load/mods/<TID>/code.ips` + `README_SHINYFORGE.txt`).
- **Liens de configuration partageables (`#cfg=SF4:v1:...`)** : copie en 1 clic d'un lien complet 100 % client-side et chargement automatique à l'ouverture de l'URL.
- **Patch Validator (`src/core/patch-validator.ts`)** & **Compatibility Lab (`src/core/compat-db.ts`)** + tests unitaires (`tests/features-v4.test.ts`, **56 / 56 tests verts**).

## [4.6.0] — 2026-12-09
### Randomiseur v4 Fiable & Versionné (Phase 6)
- Versionnement strict du PRNG (`RANDO_ALGO_VERSION = 'v1'`) et du Settings String (`SF4:v1:<taux>:<preset|flags>:<seed>`), rétrocompatible `SF3:`, avec *rejection sampling* sans biais modulo dans `SeededRng.nextInt`.
- Validateur de graphe d'évolution (`src/core/randomizer/validator.ts`) garantissant zéro auto-évolution et zéro cycle (`A → B → A`) par DFS sur G3 GBA et G4–G5 NDS (`evo.narc`).
- Randomisation des tables sauvages d'eau G2 GBC (`JohtoWaterWildMons` / `KantoWaterWildMons`, entrées contiguës 9 o).
- Ajout de `tests/randomizer-v4.test.ts` avec snapshot SHA-256 de déterminisme (**53 / 53 tests verts**).

## [4.5.0] — 2026-12-09
### Worker Résilient, Progression & Mobile (Phase 5)
- Création de `src/workers/client.ts` (`createWorkerClient`, `WorkerTaskError`, `computeAdaptiveTimeoutMs`, `shouldFallbackToMainThread`) : timeout proportionnel à la taille (20–90 s), watchdog réinitialisé à chaque événement `progress`, annulation par `AbortSignal` sans tuer les requêtes sœurs, et fallback main-thread restreint aux seuls environnements sans Web Worker.
- Barre `<progress>` accessible (`role="status"`, `aria-live="polite"`) dans l'UI pour les tâches lourdes NDS BLZ & Switch LZ4.
- Ajout de `tests/worker-client.test.ts` (**50 / 50 tests verts**).

## [4.4.0] — 2026-12-09
### Refonte Architecture (Phase 4)
- Création de `src/core/result.ts` (`Result<T, AppError>`, `isInfraError`) séparant erreurs métier et pannes d'infrastructure.
- Extraction de `buildStreamingNdsBlob` & `planStreamingSlices` dans `src/core/nds/streaming.ts` (désormais testés unitairement).
- Création de `src/platforms/types.ts` (`PLATFORM_CATALOG`, `PlatformAdapter`, machine d'état discriminée `AppState`) et extraction des renderers DOM dans `src/ui/inspector.ts` (`-109` lignes dans `src/main.ts`).
- Ajout de `tests/architecture.test.ts` (**48 / 48 tests verts**).

## [4.3.0] — 2026-12-09
### Sécurité & Gouvernance GitHub (Phase 3)
- Épinglage par SHA complet de toutes les GitHub Actions (`ci-deploy.yml`, `codeql.yml`).
- Ajout de `.github/dependabot.yml` (`npm` + `github-actions`), `.github/workflows/codeql.yml`, `npm audit --audit-level=high` et `--experimental-test-coverage` en CI.
- Alignement `package.json` (`shinyforge@4.3.0`, `engines.node >= 22.18`) + `.nvmrc` (`24`).
- Ajout de `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, templates d'issues (`rom-non-reconnue.yml`, `bug-report.yml`), `PULL_REQUEST_TEMPLATE.md` et `public/_headers`.
- Durcissement CSP `img-src 'self'` (retrait de `data:` inutilisé).

## [4.2.0] — 2026-12-09
### Robustesse Binaire & Property/Fuzz Testing (Phase 2)
- Ajout de `tests/property-fuzz.test.ts` : tests de propriétés déterministes (200 IPS, 100 BPS + CRC-32, 100 BLZ *in-place*, 120 LZ4 à back-references) et fuzzer structuré sur 600 en-têtes valides mutés (GBA, GBC, NDS/NARC, 3DS, Switch).
- Garde-fou `findRomPointerIntoRange` sur le bloc `0xFF` candidat GBA, `readAsciiDiagnostic` (`\xNN`), plafond LZ4 adaptatif (`64 Mo` sur appareils `<= 4 Go`) et clarification UI 3DS (Charme Chroma / Masuda).

## [4.1.0] — 2026-12-08
### VM de Stubs & Preuves Machine (Phase 1)
- VMs zéro dépendance `tests/vm/thumb-vm.ts` (ARMv4T/ARM9 Thumb-1) et `tests/vm/sm83-vm.ts` (Sharp SM83) exécutant les vrais octets machine émis pour GBA, NDS G4/G5 et G2 GBC.
- Tests différentiels bit-à-bit sur 1 000 seeds, Monte-Carlo (80 000 tirages GBA + 40 000 tirages GBC dans `±3,5σ`) et décodeur ARM11/AArch64 (`tests/vm-stubs.test.ts`).
- Correction d'un bug d'épilogue GBA sur la variante GCC `rOut=r0` (`pop {r3}; mov lr, r3`) détecté par la VM.
- Ajout du CLI local `npm run validate:rom -- <chemin-rom> [taux]` (`scripts/validate-rom.ts`).

## [4.0.0] — 2026-12-08
### Urgences P0 & Vérité Produit (Phase 0)
- `normalizeHunks` unique (`src/core/hunks.ts`) partagé par IPS, BPS, IPS32 et streaming NDS, fermant le bug de frontière IPS `0x454F45`/`0x454F46` (`EOF`).
- Durcissement du stub GBA (suppression de la dépendance `r9` via `str r4, [sp, #0x28]`, restauration `rOut = OTID`, mot magique `SFv1`) et refus fail-closed sur `gba-pokeemerald.ts`.
- Protection `safeStorage` (`src/core/storage.ts`), validation entière dans `computeRerollPlan`, seuil dynamique par génération, badge `Expérimental` sur Switch et avertissement jeu en ligne / GTS / HOME.

## [3.0.0 – 3.2.0] — 2026-12-08
- Randomiseur & QoL 100 % navigateur (G1 → G5) : PRNG déterministe, profils 1-clic (*Shasse · Vanilla+ · Nuzlocke/SoulLink · Chaos · IronMON*), Settings String partageable (`SF3:`), Spoiler Log `.txt`, sauvages NDS (`encdata.narc`) et G2 GBC (47 o), refonte UI orientée joueur.

## [1.0.0 – 2.0.0] — 2026-12-07
- Patcher de taux shiny légal G2 → G9 (GBC SM83, GBA ARMv4T, NDS G4/G5 + BLZ *in-place* + streaming `File.slice`, 3DS ARM11 → `code.ips`, Switch 1 NSO0/LZ4/AArch64 → IPS32/`.pchtxt`), registre de plugins ROM hacks, BPS v1, Web Worker typé, simulateurs `legality.ts` et smoke tests CSP/WCAG.

# ShinyForge — Dossier d'Architecture & Documentation Technique Complète (`v5.1.3`)

> **Version :** `5.1.3` · **Suite de tests :** `60 / 60` verts (`> 92 %` de couverture lignes dans `src/core/`) · **Dépendances runtime :** `0` · **Exécution :** 100 % navigateur (TypeScript strict + Vite 6 + Web Worker + PWA hors-ligne)
>
> **Principe fondateur :** modifier le taux de Pokémon chromatiques (`G2 → G9`) et randomiser les aventures (`G1 → G5`) **exclusivement côté client**, sans jamais altérer les seuils shiny natifs (DVs G2, `< 8` en G3–G5, `< 16` en G6–G9) et sans jamais stocker, distribuer ni téléverser de ROM, BIOS ou clé cryptographique.

---

## Sommaire

1. [Vue d'ensemble & Architecture logicielle](#1-vue-densemble--architecture-logicielle)
2. [Fondements mathématiques & Formats de patch binaires](#2-fondements-mathématiques--formats-de-patch-binaires)
3. [Spécifications techniques par génération (G1 → G9)](#3-spécifications-techniques-par-génération-g1--g9)
4. [Architecture Plugins ROM Hacks & Diagnostic anonyme](#4-architecture-plugins-rom-hacks--diagnostic-anonyme)
5. [Moteur Randomiseur & QoL déterministe (`SF4:v1`, G1 → G5)](#5-moteur-randomiseur--qol-déterministe-sf4v1-g1--g5)
6. [Web Worker résilient, PWA hors-ligne & i18n automatique](#6-web-worker-résilient-pwa-hors-ligne--i18n-automatique)
7. [Légalité PKHeX, Sécurité AppSec & Modèle de menace](#7-légalité-pkhex-sécurité-appsec--modèle-de-menace)
8. [Stratégie de tests, VMs & Preuves automatisées (`60 / 60`)](#8-stratégie-de-tests-vms--preuves-automatisées-60--60)
9. [Post-mortem complet des incidents terrain & résolutions](#9-post-mortem-complet-des-incidents-terrain--résolutions)

---

## 1. Vue d'ensemble & Architecture logicielle

### 1.1 Pipeline de traitement

```mermaid
flowchart LR
    A["Entrée locale (.gb/.gbc/.gba/.nds/.3ds/code.bin/exefs/main)"] --> B["Détection & Streaming File.slice()"]
    B --> C["Analyseurs binaires & Registre Plugins ROM hacks"]
    C --> D["Randomiseur SF4:v1 (G1–G5)"]
    D --> E["Patcher Shiny natif (SM83 / Thumb / ARM11 / AArch64)"]
    E --> F["normalizeHunks + Vérificateurs (Checksum / BLZ In-Place / IPS Round-Trip)"]
    F --> G["Inspecteur ASM & Hex Diff + Export local (ROM / IPS / BPS / IPS32 / PCHTXT / ZIP)"]
```

### 1.2 Cartographie complète des modules

| Couche | Fichiers | Rôle & contrat |
| :--- | :--- | :--- |
| **Assembleurs machine** | `src/core/asm/sm83.ts`, `src/core/asm/thumb.ts` | Émission directe d'octets machine Sharp SM83 (GBC) et ARMv4T Thumb (GBA v6 + `mod25`), avec désassemblage structuré `AsmLine[]`. |
| **Patchers par plateforme** | `src/core/gbc/patcher.ts`, `gba/patcher.ts`, `nds/patcher.ts`, `ctr/patcher.ts`, `nx/patcher.ts` | Parsing d'en-têtes, scan multi-langues par signatures ASM (sans offsets figés) et génération de hunks vérifiés. |
| **Codecs & conteneurs** | `src/core/nds/blz.ts`, `narc.ts`, `overlays.ts`, `streaming.ts`, `src/core/nx/lz4.ts`, `nso.ts` | Backwards LZ77 *in-place*, NitroFS FNT/FAT/NARC en streaming `File.slice()`, overlays Y9, NSO0 et LZ4 bloc anti-bombe. |
| **Formats d'export** | `src/core/hunks.ts`, `ips.ts`, `bps.ts`, `zip.ts`, `patch-validator.ts` | Normalisation de hunks, encodage IPS, BPS v1 (`> 16 Mo`), IPS32 / `.pchtxt`, PKZIP « stored » (pack SD 3DS) et validation round-trip. |
| **Plugins ROM hacks** | `src/core/plugins/{types,matcher,registry,gba-cfru,gba-pokeemerald,nds-boundless-bw2,nds-drayano}.ts` | Registre déclaratif par signatures hex à wildcards (`??`), détection d'idempotence et restauration `< 8` légal. |
| **Randomiseur & QoL** | `src/core/randomizer/{rng,types,validator,gb,gba,nds}.ts` | PRNG Mulberry32 + FNV-1a sans biais, Settings String `SF4:v1`, validateur DFS anti-cycles, patching tables G1–G5 & Spoiler Log `.txt`. |
| **Math, légalité & socle** | `src/core/math.ts`, `legality.ts`, `diagnostic.ts`, `compat-db.ts`, `result.ts`, `storage.ts`, `bytes.ts`, `constants.ts` | Calcul exact des relances & stats de chasse (`p50`/`p90`), simulateurs RNG PKHeX, rapport diagnostic anonyme SHA-256, `Result<T, AppError>` et `safeStorage`. |
| **Worker & Plateformes** | `src/workers/patch.worker.ts`, `src/workers/client.ts`, `src/platforms/types.ts` | Offloading BLZ / LZ4 zero-copy, timeout adaptatif, `AbortSignal`, watchdog `progress`, `PLATFORM_CATALOG` et machine d'état discriminée `AppState`. |
| **Interface & i18n** | `index.html`, `src/main.ts`, `src/style.css`, `src/ui/inspector.ts`, `src/i18n/catalog.ts` | UI WCAG 2.2 (zéro `innerHTML`), détection auto FR/EN via `navigator.languages`, guides bilingues 3DS & Switch, PWA (`public/manifest.webmanifest`, `public/sw.js`). |
| **Validation locale & Tests** | `scripts/validate-rom.ts`, `scripts/validate-all.ts`, `tests/*.test.ts`, `tests/vm/{thumb-vm,sm83-vm}.ts` | VMs Thumb-1 & SM83, tests unitaires, différentiels, Monte-Carlo, property-based, fuzzer 600 cas, smoke sécurité/WCAG et CLI lecture seule. |

### 1.3 Contrats transverses (`Result`, `AppState`, `safeStorage`)
- **`Result<T, AppError>` (`src/core/result.ts`) :** distingue explicitement les erreurs métier (`domain`, ex. ROM invalide, signature introuvable) des pannes d'infrastructure (`infra`, ex. Worker indisponible).
- **Machine d'état `AppState` (`src/platforms/types.ts`) :** `idle → analyzing → ready → patching → patched | error`, reflétée dans `document.documentElement.dataset.appPhase`.
- **`safeStorage` (`src/core/storage.ts`) :** encapsulation `try/catch` de `localStorage` pour survivre aux modes privés stricts, iframes sandboxées et quotas épuisés.

---

## 2. Fondements mathématiques & Formats de patch binaires

### 2.1 Mathématiques des relances PID (`src/core/math.ts`)

Pour atteindre une probabilité cible $p = 1/K$ à partir du taux natif $p_0$ (`1/8192` en G3–G5, `1/4096` en G6–G9) tout en conservant intacte la vérification shiny native (`< 8` ou `< 16`), on réalise $R = N + 1$ tirages indépendants (1 tirage natif + $N$ relances supplémentaires) jusqu'au premier PID chromatique :

$$1 - (1 - p_0)^R = \frac{1}{K} \quad \Longrightarrow \quad R = \text{round}\left(\frac{\ln(1 - 1/K)}{\ln(1 - p_0)}\right)$$

| Taux cible $1/K$ | G3–G5 ($p_0 = 1/8192$) : $R$ ($N$ relances) | Taux effectif G3–G5 | G6–G9 ($p_0 = 1/4096$) : $R$ ($N$ relances) | Taux effectif G6–G9 |
| :--- | :---: | :---: | :---: | :---: |
| Vanilla | `1` (`0`) | `1 / 8192,0` | `1` (`0`) | `1 / 4096,0` |
| `1 / 512` | `16` (`15`) | `1 / 512,5` | `8` (`7`) | `1 / 512,4` |
| `1 / 100` | `82` (`81`) | `1 / 100,4` | `41` (`40`) | `1 / 100,4` |
| `1 / 50` | `165` (`164`) | `1 / 50,1` | `83` (`82`) | `1 / 49,9` |
| `1 / 1` (test) | `∞` (`0xFFFFFFFF`) | `100 %` | `∞` (incrément `nop`) | `100 %` |

- **G2 GBC (`computeGbcShinyThreshold`) :** les chromatiques dépendent des **DVs** (`Def = Spe = Spc = 10`, `Atk ∈ {2,3,6,7,10,11,14,15}`). On compare un tirage 16-bit uniforme au seuil $\lfloor 65536 / K \rfloor$ pour forcer directement un jeu de DVs shiny légal.
- **Simulateur de chasse (`computeHuntStats`) :** pour une probabilité effective $p$, la médiane (`50 %`) et le 90e percentile (`90 %`) valent :
  $$p_{50} = \left\lceil \frac{\ln(0{,}5)}{\ln(1 - p)} \right\rceil, \qquad p_{90} = \left\lceil \frac{\ln(0{,}1)}{\ln(1 - p)} \right\rceil$$

### 2.2 Normalisation des hunks (`src/core/hunks.ts`)
`normalizeHunks(hunks, maxOffset)` est la barrière unique partagée par **IPS**, **BPS**, **IPS32** et le **streaming NDS** :
1. Valide que chaque `offset` est un entier fini $\ge 0$ dans `maxOffset` et que `before.length <= after.length`.
2. Trie les hunks par `offset` croissant.
3. Rejette tout chevauchement (`prevEnd > next.offset`) — garantissant qu'aucune combinaison Randomiseur + Patch Shiny ne peut s'écraser silencieusement.
4. Fusionne les hunks contigus (`prevEnd === next.offset`).

### 2.3 Encodeurs de patch & archives (0 dépendance)

| Format | Module | Bornes & invariants critiques |
| :--- | :--- | :--- |
| **IPS** | `src/core/ips.ts` | Offset 24-bit BE (`<= 0xFFFFFF`, 16 Mo), taille 16-bit BE (`<= 0xFFFF`). Si un chunk ou sous-chunk commence à `0x454F46` (`"EOF"`), recule l'offset d'un octet (`0x454F45`) en préfixant l'octet source pour éviter toute terminaison prématurée. Vérifié par `verifyIpsRoundTrip` (`patch-validator.ts`). |
| **BPS v1** | `src/core/bps.ts` | Beat Patch System v1 avec encodage VLI (*Variable-Length Integer*), commandes `SourceRead` / `TargetRead` et triple CRC-32 (`source`, `target`, `patch`). Indispensable pour les ROMs GBA `32 Mo` (CFRU / *Unbound*). Calculé paresseusement au clic d'export. |
| **IPS32 & `.pchtxt`** | `src/core/nx/patcher.ts` | En-tête `IPS32`, offsets 32-bit BE, marqueur `EEOF` (`0x45454F46`) vérifié contre collision. Export `.pchtxt` au format `@nsobid-<BUILD_ID>` + `@flag offset_shift 0x100` + `@enabled ... @stop`. |
| **PKZIP « stored »** | `src/core/zip.ts` | Archive ZIP non compressée (méthode `0`) avec CRC-32 IEEE, en-têtes locaux, Central Directory et EOCD — génère en 1 clic le pack SD 3DS (`luma/titles/<TID>/code.ips`, `load/mods/<TID>/code.ips`, `README_SHINYFORGE.txt`). |

---

## 3. Spécifications techniques par génération (`G1 → G9`)

### 3.1 G1 & G2 — Game Boy / Game Boy Color (CPU Sharp SM83)
- **Modules :** `src/core/gbc/patcher.ts`, `src/core/asm/sm83.ts`, `src/core/randomizer/gb.ts`.
- **G1 (Rouge / Bleu / Jaune) :** pas de mécanique shiny en G1 ; détection automatique de l'en-tête (`0x0104` logo Nintendo + cartouche non-G2) basculant l'interface en mode **Randomiseur & QoL** uniquement.
- **G2 (Or / Argent / Cristal) :**
  1. Localisation en Banque 0 de `Random` (`$2F79` sur Cristal) via sa signature exacte sur `hRandomAdd`/`hRandomSub` ; `BattleRandom` suit à `+19` octets.
  2. Scan des sites de génération de DVs à travers les banques de 16 Ko avec **vérification stricte de l'adresse cible `CALL`** (filtre le faux positif `GetScriptByte` en Banque 2) :
     - **Sauvages** (`BattleRandom`),
     - **Starters & Dons** (`Random`),
     - **Œufs Pension** (`InitEgg`, héritage des DVs parentaux).
  3. **Toggles indépendants par source** (`wild`, `staticGift`, `egg`).
  4. **Allocation intra-banque** : chaque stub SM83 est placé dans l'espace libre `0xFF`/`0x00` de la **même banque 16 Ko**, avec suivi des plages déjà allouées pour empêcher tout chevauchement si deux sites cohabitent dans la même banque.
  5. **Checksum global `0x014E..0x014F` :** somme 16-bit de tous les octets de la ROM hors `0x014E..0x014F`, recalculée systématiquement après fusion Randomiseur + Patch Shiny.

---

### 3.2 G3 — Game Boy Advance (ARMv4T Thumb — Stub v6 `Method_1`)
- **Modules :** `src/core/gba/patcher.ts`, `src/core/asm/thumb.ts`.
- **Cible :** `CreateBoxMon` (point d'entrée unique des sauvages, starters, dons, fixes et œufs) sur la lecture `OT_ID_PLAYER_ID` (`gSaveBlock2Ptr->playerTrainerId`), excluant nativement les Pokémon des dresseurs PNJ (`OT_ID_RANDOM_NO_SHINY`).
- **Détection multi-langues & recherche d'espace libre :**
  - Localisation de `Random()` (`LCG 0x41C64E6D / 0x6073`) et de l'adresse RAM `&gRngValue` (`0x03005D80` sur Émeraude, `0x03004F50` sur Rouge Feu/Vert Feuille).
  - Recherche d'un bloc `0xFF` aligné sur 4 octets protégé par **`findRomPointerIntoRange`** : tout bloc `0xFF` référencé par un pointeur ROM `0x08xxxxxx` (ex. données graphiques ou tables vides) est automatiquement sauté.
  - Saut long ARMv4T Thumb : `[nop]; ldr r3, [pc, #0]; bx r3; .word (0x08000000 + stubOffset) | 1` (8 ou 10 octets selon l'alignement).

#### Architecture du Stub GBA v6 (`GBA_STUB_SIZE = 0x90` = 144 octets)
Le stub v6 résout à la fois les freezes de 5–10 s en mode `1/1` et les *VBlank splits* (`Method_2` / `Method_4`) observés sur mGBA + PKHeX :

| Plage | Rôle exact | Détails matériels |
| :--- | :--- | :--- |
| `0x00..0x1B` | Prologue & chargement `otId` | `push {r4-r6, lr}`, recharge `playerTrainerId[0..3]` depuis `rBase` (paramétrable pour GCC), stocke `otId` sur la pile `[sp, #(otIdSpOffset + 16)]` (**zéro dépendance `r9`**), lit `r5 = [rBoxMon, #0]` (`personality`) et `r6 = extraRolls`. |
| `0x1C..0x2D` | Test shiny initial | Calcule `(otId ^ pid) ^ ((otId ^ pid) << 16) >>> 16`, `cmp r1, #8`. Si déjà shiny (`bcc done_exit`) ou `extraRolls == 0`, sortie immédiate. |
| `0x2E..0x57` | **Boucle LCG inline en registres CPU** | Charge `r0 = *gRngValue`, `r2 = 0x41C64E6D`, `r3 = 0x00006073`. Exécute 2 pas LCG inline (`mul r0, r2; add r0, r0, r3`) → `PID_lo` / `PID_hi`, teste `cmp r1, #8` jusqu'à succès ou `r6 == 0`. **Zéro `bl Random()`, zéro accès RAM dans la boucle (~140× plus rapide, ~13 ms en moyenne en `1/1`)**, et les 2 demi-mots du PID sont immunisés contre toute interruption VBlank intermédiaire. |
| `0x58..0x67` | **Synchro post-VBlank unique & commit `gRngValue`** | Attend une seule fois `REG_VCOUNT` (`0x04000006`) dans la fenêtre **`[162..217]`** (`sub r1, #162; cmp r1, #56; bcs wait_vcount`, ≤ 16 ms max). Cette fenêtre large de 56 scanlines évite tout softlock même quand le `VBlankIntr` audio/DMA de Rouge Feu dépasse la ligne 185, tout en garantissant ≥ 171 scanlines (~210 000 cycles) avant la VBlank suivante (ligne 160) : `str r0, [r1, #0]` écrit la graine exacte post-`PID_hi` dans `gRngValue` pour que les 2 tirages IV suivants de `CreateBoxMon` soient **100 % `Method_1`**. |
| `0x68..0x77` | Épilogue AAPCS | Écrit le nouveau PID dans `[rBoxMon, #0]`, restaure la post-condition `rOut = OTID` (sans écraser `r0..r2` sur variante GCC `rOut=r0` via `pop {r3}; mov lr, r3`) et retourne via `bx`. |
| `0x78..0x8F` | Pool littéral & empreinte | `0x78`: `extraRolls`, `0x7C`: `&gRngValue`, `0x80`: `0x41C64E6D`, `0x84`: `0x00006073`, `0x88`: `returnThumbAddr`, `0x8C`: magie **`SFv1`** (`0x31764653`, utilisée pour la détection d'idempotence et la lecture du taux déjà patché). |

---

### 3.3 G4 & G5 — Nintendo DS (ARM9 Thumb, NitroFS Streaming & BLZ *In-Place*)
- **Modules :** `src/core/nds/{patcher,blz,narc,overlays,streaming}.ts`.
- **Streaming mémoire (`512 Mo` sans explosion RAM) :** seuls l'en-tête NitroFS (`0x000..0x200`), `arm9.bin` (~450–1 050 Ko) et les archives NARC/overlays ciblées sont lus par `File.slice()`. `planStreamingSlices` + `buildStreamingNdsBlob` reconstruisent la ROM finale en assemblant les tranches originales non modifiées et les hunks normalisés.

#### Codec BLZ (*Backwards LZ77*) *In-Place* (`src/core/nds/blz.ts`)
Sur SoulSilver (`IPGF`), Blanc (`IRAF`), Blanc 2 (`IRDF`) et *Boundless Black 2* (`IMWE`), `arm9.bin` est compressé BLZ à partir de `0x4000` (`moduleParams.comp_static_end == arm9RamAddr + arm9Size`, repéré par la signature `21 06 C0 DE DE C0 06 21`).
- **Contrainte matérielle `MIi_UncompressBackward` :** la DS décompresse **en place dans un unique buffer RAM** (de la fin vers le début). Si un bloc peu compressible fait passer le pointeur d'écriture `outPos` sous le pointeur de lecture `inPos`, le flux compressé encore non lu est corrompu.
- **Théorème de coupure optimale (`compstatic`) :** lors de la recompression (table de hachage 3-octets, profondeur de chaîne 512), l'encodeur suit en permanence l'économie cumulée $\text{saving}(t) = \text{rawSoFar}(t) - \text{cmpSoFar}(t)$ et place la frontière compressé/brut à :
  $$T = \arg\max_t \big(\text{rawSoFar}(t) - \text{cmpSoFar}(t)\big) \implies \forall t \le T,\; \text{outPos}(t) - \text{inPos}(t) = \text{saving}(T) - \text{saving}(t) \ge 0$$
- **Vérification systématique :** chaque sortie est validée par `blzDecompressInPlace` (simulation stricte d'un buffer RAM unique, 0 octet corrompu), puis `comp_static_end`, `arm9Size` (`0x2C`) et le **CRC-16 Modbus** d'en-tête (`0x000..0x15D → 0x15E`) sont mis à jour. Aucun overlay, FAT ou FNT n'est déplacé.

#### Code cave universelle `[SDK+NINTENDO:` & Hooks officiels G4 / G5
- **Code cave (`0x0BC4` G4 / `0x1050` G5, 196–224 o) :** chaînes statiques Lotcheck présentes dans tous les titres NDS, situées après la Secure Area (`> 0x07FF`), dans le préfixe non compressé (`< 0x4000`) et résidentes en Main RAM à portée d'un `BL` Thumb (±4 Mo).
- **Hook G4 — DPPl & HGSS (`BoxPokemon_InitWith`, 116 o) :**
  - Remplace `bl BoxPokemon_SetValue` par `bl stub_g4`.
  - Exclut `otIdType == 2` (`OTID_TYPE_RANDOM_NO_SHINY`, dresseurs PNJ).
  - Pour `otIdType == 0` (starters, sauvages, dons, œufs qui passent `customOTID == 0` puis tamponnent l'OTID après coup), lit `*gSaveData` (`SaveData_Ptr`, avec garde `NULL` sur écran titre), appelle `SaveData_GetTrainerInfo()` et lit le vrai `TID | (SID << 16)` à `[r0, #0x10]`.
  - Relance via `LCRNG()` (`cmp r0, #8`) avant la génération des IVs (corrélation **Méthode 1** préservée).
- **Hook G5 — BW1 & BW2 (`CalcPID`, 88 o) :**
  - Remplace l'épilogue `mov r0, r4; pop {r3-r7, pc}` par `bl stub_g5`.
  - Par défaut, ne s'exécute que si `shinyMode == 2` (`[sp, #0x1C]`), préservant les shiny-locks (`0`) et les shiny forcés (`1`). Si l'option **Lever les shiny-locks** est explicitement cochée, bascule sur `cmp r0, #1; beq .ret` (même taille de 88 o).
  - Préserve l'octet de genre légal (`r5 = r4 & 0xFF`) et aligne le bit 16 sur `abilitySlot` (`[sp, #0x18]`), ne relançant que les bits libres `8..15` et `17..31` → probabilité exacte `1/8192` par tirage et conformité PKHeX 100 %.
- **Overlays NDS (`src/core/nds/overlays.ts`) :** lecture streaming des tables **Y9** (`0x50`/`0x54`) et **FAT** (`0x48`/`0x4C`), décompression/recompression BLZ vérifiée et mise à jour de la taille compressée dans Y9.

#### Métriques vérifiées sur dumps réels NDS (lecture seule + émulateur)

| ROM | Code | Mode | Hook (`arm9`) | Cave | RNG extrait | Round-trip BLZ & CRC-16 | Validation |
| :--- | :---: | :--- | :---: | :---: | :---: | :--- | :--- |
| Pokémon Platine FR | `CPUF` | `gen4-official` | `0x73EDC` | `0x0BC4` | `0x0201D358` | Non compressé · CRC OK | **Émulateur** |
| Pokémon SoulSilver FR | `IPGF` | `gen4-official` | `0x6DF00` | `0x0BC4` | `0x0201FD44` | BLZ *in-place* OK (`-404 o`) | **Émulateur** |
| Pokémon Blanc FR | `IRAF` | `gen5-official` | `0x147A4` | `0x1050` | `0x020056EC` | BLZ *in-place* OK (`-268 o`) | **Émulateur** |
| Pokémon Blanc 2 FR | `IRDF` | `gen5-official` | `0x197E4` | `0x1050` | `0x02005748` | BLZ *in-place* OK (`-396 o`) | **Émulateur + PKHeX (3/3)** |
| Boundless Black 2 v1.0.9 FR | `IMWE` | `nds-boundless-bw2` | 3 compteurs + 3 `sub` | *In-place* | Plugin Swan/CTRMap | BLZ *in-place* OK (`1/512`, `1/32`, `1/1`, repatch) | **Vérifié binaire + Rando 4/4** |

---

### 3.4 G6 & G7 — Nintendo 3DS (ARM11, ExeFS Streaming → `code.ips` & ZIP SD)
- **Module :** `src/core/ctr/patcher.ts`.
- **Lecture streaming multi-tranches (`parse3dsHeaderFromSlices`) :** sur une ROM `.3ds` de 2 à 3,6 Go, lit uniquement l'en-tête NCSD → Partition 0 NCCH → ExHeader → table ExeFS (y compris au-delà de 64 Ko), vérifie le drapeau `NoCrypto` (`flags[7] & 0x04`), extrait le `Title ID`, lit la section `.code` (~2,8 Mo) et décompresse BLZ (plafond 32 Mo). Accepte également un `code.bin` autonome avec auto-détection BLZ (`autoDecompress3dsCode`).
- **Scanner ARM11 32-bit :**
  1. Localise `pml::pokepara::CalcTool::IsRareColor(id, pid)` (`< 16`, taux `1/4096`), avec fallback dynamique pour les variantes de compilation G7.
  2. Résout tous les appelants `BL IsRareColor` :
     - **`CoreData::Setup`** (sauvages, starters, dons, fixes, fuyards, Safari — les shiny-locks et PNJ passent par `CorrectColorIdForNormal` avant la boucle et restent intacts sauf si l'option *Lever les shiny-locks* neutralise `cmp rX, #2; beq <NO_RARE>` par `nop` `0xE320F000`),
     - **`CreateEgg`** (œufs Pension / Masuda).
- **Patch en place (zéro code cave, `code.ips` de 26 à 30 octets) :**
  - Taux finis (`1/4096 → 1/2`) : encode $R$ en immédiat rotatif ARM11 12-bit (`encodeArmImm12`) dans `mov rA, #R` et `cmp rC, #R` (l'UI affiche le taux exact réellement encodé après quantification ARM12 ; $R$ fixe remplace le bonus Charme Chroma / Masuda au lieu de s'y additionner).
  - Mode `1/1` : `mov rA, #1` + `nop` sur l'incrément de boucle (`add r5/r6, #1`).
  - **Toggles par source** (`encounters`, `egg`) + **export ZIP SD prêt-à-extraire** (`luma/titles/<TID>/code.ips` & `load/mods/<TID>/code.ips`).

---

### 3.5 G8 & G9 — Nintendo Switch 1 (`exefs/main` NSO0, LZ4 & AArch64 — *Expérimental*)
- **Modules :** `src/core/nx/{nso,lz4,patcher}.ts`.
- **Contrat d'entrée strict :** opère **uniquement** sur l'exécutable déchiffré `exefs/main` (signature `NSO0`, plafond `MAX_NSO_FILE_BYTES = 96 Mo`). ShinyForge ne déchiffre jamais de `.nsp`/`.xci`/`.nsz`/`.xcz` et n'accepte jamais de `prod.keys`. L'UI intercepte explicitement `.nsp`/`.xci`/`.nsz`/`.xcz` et `.npdm` avec un message d'aide renvoyant vers l'Étape 1 du Guide Switch (*Ryujinx / Eden : Extract Data → ExeFS* ; *Atmosphère : nxdumptool*).
- **Parsing NSO0 & décompression LZ4 :**
  - Lit l'en-tête `0x100` o, extrait le `Build ID` (`0x40..0x5F`, octets nuls de fin tronqués jusqu'à 16 o min.), décompresse `.text` via `lz4DecompressBlock` (plafond anti-bombe adaptatif : `128 Mo` desktop, `64 Mo` sur appareils `navigator.deviceMemory <= 4 Go`).
  - Transfert **zero-copy** (`[nsoBytes.buffer]`) vers le Web Worker (-50 % pic RAM) et snapshot des 3 mots AArch64 (`addInsn`, `cmpInsn`, `branchInsn`) dans `NxAnalysis` pour recalculer instantanément les patchs sans re-décompresser LZ4.
- **Scanner AArch64 & patch en place :**
  1. Localise `IsRareColor` : pliage XOR (`eor wD, wN, wM, lsr #16`), `cmp wN, #0x10`, `cset w0, lo` (`0x1A9F27E0`) et `ret` (`0xD65F03C0`).
  2. Parcourt tous les appelants `bl <IsRareColor>` et détecte dans les `+0x120` octets suivants la boucle `add wC, wC, #1` + `cmp wC, wMax/#imm` (ou `cmp wMax, wC` inversé) + branchement conditionnel arrière `b.<cond>`.
  3. **Patch :** pour `1/4096 → 1/2`, tous les $R \in [1..2839]$ tiennent exactement dans l'immédiat 12-bit AArch64 `cmp wC, #R` (`0x7100001F | (R << 10) | (wC << 5)`), avec inversion automatique de la condition de branche si l'original était inversé (`b.gt/b.hi → b.lt/b.lo`). En mode `1/1`, remplace `add wC, wC, #1` par `nop` (`0xD503201F`).
  4. **Export :** `<BUILD_ID>.ips` (IPS32, natif Atmosphère `/atmosphere/exefs_patches/ShinyForge/<BUILD_ID>.ips` et émulateurs `mods/contents/<TITLE_ID>/ShinyForge/exefs/`) et `<BUILD_ID>.pchtxt`.
- **Statut honnête :** validé sur fixtures synthétiques et décodeur AArch64 ; calibrage terrain sur de vrais `exefs/main` Switch encore ouvert (le rapport diagnostic anonyme permet d'ajuster rapidement le scanner si un titre diffère).

---

## 4. Architecture Plugins ROM Hacks & Diagnostic anonyme

### 4.1 Registre déclaratif (`src/core/plugins/`)
- **`matcher.ts` :** moteur de recherche de motifs hexadécimaux avec wildcards `??` et alignement configurable (2 o Thumb, 4 o ARM).
- **Plugins actifs :**
  - **`gba-cfru.ts` :** support des hacks basés sur CFRU (*Pokémon Unbound*, *Radical Red*, ROMs 32 Mo) avec export `.bps` au-delà de 16 Mo.
  - **`gba-pokeemerald.ts` :** support des dérivés `pokeemerald-decomp` compilés sous GCC moderne (`rBase=r3`, `rOut=r0`, etc.) en **mode fail-closed** : toute allocation de registres incompatible est rejetée proprement plutôt que de risquer un crash silencieux en jeu.
  - **`nds-boundless-bw2.ts` (`IMWE`) :** support complet de *Boundless Black 2* (3 compteurs immédiats Swan/CTRMap + mode `1/1` garanti via `nop` des 3 décrémentations `sub r6/r5, #1` en Worker BLZ *in-place* + repatch bidirectionnel `1/1 ↔ taux finis` + correction round-trip BLZ sur le taux natif `1/512`).
  - **`nds-drayano.ts` :** détecte les seuils shiny altérés non-légaux (ex. `cmp r0, #0x80` pour `1/512` sur *Renegade Platinum*, *Sacred Gold*, *Blaze Black 2*) et **restaure automatiquement `cmp r0, #8`** avant d'appliquer les relances PID légales.
- **Idempotence & inspection :** détecte les ROMs déjà patchées (via `SFv1` sur GBA ou les hooks/cavités connus sur NDS), affiche le taux déjà présent et empêche tout double-patch destructif.

### 4.2 Rapport diagnostic anonyme (`src/core/diagnostic.ts`)
Lorsqu'une ROM n'est pas reconnue, l'UI affiche la checklist des scanners (`PRNG`, `CheckShiny`, `Hook`, `FreeSpace`, `Overlays`, `Idempotence`) et permet de copier un rapport Markdown anonyme (en-tête filtré par `readAsciiDiagnostic` encodant les octets non imprimables en `\xNN`, taille, SHA-256 des premiers octets / binaire, résultats des scanners — zéro chemin local, zéro donnée de sauvegarde) directement exploitable dans l'issue GitHub `rom-non-reconnue.yml`.

---

## 5. Moteur Randomiseur & QoL déterministe (`SF4:v1`, G1 → G5)

### 5.1 PRNG sans biais & Settings String versionné
- **`SeededRng` (`src/core/randomizer/rng.ts`) :** FNV-1a 32-bit (hachage de la seed texte) alimentant Mulberry32, avec **`nextInt(max)` par *rejection sampling*** (élimine tout biais modulo) et `RANDO_ALGO_VERSION = 'v1'`.
- **Format `SF4:v1:<denom>:<preset|flags>:<seed>` (`src/core/randomizer/types.ts`) :**
  - Rétrocompatible à la lecture avec l'ancien format `SF3:`.
  - Partageable en 1 clic par URL client-side `#cfg=SF4:v1:...` (chargée automatiquement à l'ouverture sans requête réseau).
  - 5 profils 1-clic couplant taux shiny et randomiseur : *Shasse Légale · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON*.

### 5.2 Tables multi-langues (zéro `.ini`) & garde-fous
| Génération | Module | Tables localisées & invariants |
| :--- | :--- | :--- |
| **G1 GB & G2 GBC** | `src/core/randomizer/gb.ts` | Table exacte des 151 IDs internes G1 (zéro MissingNo), conversion des 4 évolutions par échange G1 et 10 évolutions échange/objet G2 → Niv. 37, taux de capture min., sauvages G1, herbes G2 (47 o, 21 slots) & eau G2 (9 o) isolées dans la même banque 16 Ko avec terminateur `0xFF` obligatoire et unicité `(group, map)` (0 faux positif sur Cristal FR), stats (BST conservé) & types sans trous d'index, checksum `0x014E`. |
| **G3 GBA** | `src/core/randomizer/gba.ts` | Signatures multi-langues `gBaseStats` (Bulbizarre + Herbizarre), `gEvolutionTable`, starters R/S/É (`sStarterMon`) et **RF/VF** (`setvar 0x4001/0x4002/0x4003` du Labo du Prof. Chen), `gWildMonHeaders`, `gTrainers`. Évolutions échange/beauté → niv. 35–37 / bonheur, starters 3 stades dynamiques, sauvages/dresseurs BST ±15 %, talents (sans Garde Mystik / Absentéisme), stats BST conservé, types (sans `TYPE_MYSTERY = 9`), évolutions aléatoires. |
| **G4 & G5 NDS** | `src/core/nds/narc.ts`, `src/core/randomizer/nds.ts` | Indexation NitroFS FNT+FAT + parser NARC (`BTAF`/`BTNF`/`GMIF`, plafond 16 Mo/NARC) via `File.slice()`. Patch à taille constante de `evo`, `personal`, `trpoke` et `encdata` (DPPl 424 o, HGSS 196 o, BW/BW2 232 o × saisons), talents filtrés (sans Garde Mystik / Absentéisme / Début Calme / Défaitiste), réinjection en streaming avec le patch ARM9 shiny. |

- **Validateur de graphe d'évolution (`src/core/randomizer/validator.ts`) :** vérification DFS avant écriture garantissant **zéro auto-évolution (`A → A`) et zéro cycle (`A → B → A`)** même sur des pools restreints.
- **Spoiler Log `.txt` :** journal complet des starters, sauvages, dresseurs, évolutions et modifications générées, téléchargeable localement.

---

## 6. Web Worker résilient, PWA hors-ligne & i18n automatique

### 6.1 Client Web Worker (`src/workers/client.ts` & `patch.worker.ts`)
- **Opérations déportées :** `analyze-nds`, `patch-nds` (BLZ *in-place*), `analyze-nx` (LZ4 + AArch64, transfert zero-copy).
- **Résilience :**
  - Timeout adaptatif : $\text{clamp}(20\text{ s} + 4\text{ s/MiB},\; 20\text{ s},\; 90\text{ s})$.
  - Watchdog réarmé à chaque événement `progress` (relié à une barre `<progress role="status" aria-live="polite">`).
  - Annulation individuelle par `AbortSignal` sans tuer les requêtes concurrentes.
  - Classification stricte `WorkerErrorKind` (`domain | timeout | crash | aborted | unavailable`) : fallback sur le thread principal **uniquement** sur `unavailable` (jamais sur erreur métier).

### 6.2 PWA hors-ligne (`public/manifest.webmanifest` & `public/sw.js`)
- Enregistrement automatique en production (`same-origin` uniquement, directive CSP `manifest-src 'self'`).
- Stratégie ***network-first* sur les navigations HTML** (les déploiements GitHub Pages s'appliquent immédiatement dès reconnexion) et cache des assets statiques pour un usage 100 % hors-ligne.

### 6.3 Internationalisation FR / EN automatique (`src/i18n/catalog.ts`)
- **Détection automatique sans clic :** `detectInitialLocale` parcourt `navigator.languages` dans l'ordre des préférences du navigateur (repli `navigator.language`, puis `en` par défaut pour les langues non francophones).
- **Non-verrouillage initial :** au chargement, la langue détectée n'est **pas** écrite dans `localStorage` et suit en direct l'événement navigateur `languagechange`. Seul un clic manuel sur le bouton `FR / EN` enregistre une surcharge explicite sous `shinyforge-lang-manual`.
- **Couverture intégrale zéro `innerHTML` :** attributs `data-i18n` (`textContent`), articles complets `data-lang="fr"` / `data-lang="en"` pour les guides 3DS et Switch, `<title>`, séparateurs décimaux, unités, descriptions de profils/presets, résumés dynamiques, inspecteur Hex Diff et `README_SHINYFORGE.txt` du ZIP 3DS.

---

## 7. Légalité PKHeX, Sécurité AppSec & Modèle de menace

### 7.1 Légalité native & simulateurs RNG (`src/core/legality.ts`)
- Validateurs unitaires pour chaque génération : règles DVs G2, corrélation **Méthode 1 PID/IV** + préservation Nature/Synchro (`pid % 25`) + routine Thumb-1 `assembleThumbMod25` (division restauratrice 32-bit sans `UDIV`, 24 o), contraintes genre/talent G5, et **XORoshiro128+** (`< 16`) G8–G9.
- **Invariant absolu :** toute levée de shiny-lock (G5 / 3DS) reste optionnelle, **décochée par défaut** (vérifié par `tests/smoke.test.ts`), et accompagnée d'un avertissement explicite PKHeX / HOME.

### 7.2 Sécurité AppSec & Supply-Chain
- **CSP stricte (`index.html` + `public/_headers`) :** `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; manifest-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` + `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `COOP`/`COEP`.
- **Anti-XSS :** interdiction stricte d'`.innerHTML`, `.outerHTML` et `insertAdjacentHTML` dans tout `src/` (contrôlée à chaque CI par `tests/smoke.test.ts`).
- **Anti-DoS mémoire / CPU sur entrées binaires non fiables :** plafonds stricts (`32 Mo` GB/GBA/`code.bin`, `16 Mo` ARM9/NARC/BLZ NDS, `32 Mo` BLZ 3DS, `96 Mo` NSO0, `128 Mo` / `64 Mo` LZ4) et vérifications de bornes sur chaque flux compressé.
- **Supply-Chain CI/CD :** `0` dépendance runtime, toutes les GitHub Actions épinglées par **SHA complet** (`ci-deploy.yml`, `codeql.yml`), Dependabot groupé (`npm` + `github-actions`), analyse statique **CodeQL**, et `npm audit --audit-level=high` bloquant en CI.

---

## 8. Stratégie de tests, VMs & Preuves automatisées (`60 / 60`)

La suite complète s'exécute sans transpilation externe via le *type-stripping* natif de Node `>= 22.18` (`npm test` / `npm run test:coverage`) :

| Suite (`tests/`) | Périmètre vérifié |
| :--- | :--- |
| `patcher.test.ts` | Patchers G1 → G9, sécurité P0 (BLZ anti-bombe, IPS `EOF`, `.3ds` multi-tranches), plugins ROM hacks (CFRU, `pokeemerald`, *Boundless Black 2*, Drayano), overlays Y9/FAT, BPS v1, Switch NSO0/LZ4/IPS32, shiny-locks, toggles par source, `legality.ts`, Randomizer Lots R1–R4 & Settings String. |
| `vm-stubs.test.ts` | Exécution réelle des **octets machine émis** dans nos VMs zéro dépendance (`tests/vm/thumb-vm.ts` & `sm83-vm.ts`) : contrat AAPCS (`r4–r11`, `sp`, `lr`), variante GCC `rBase=r3`, **test différentiel bit-à-bit sur 1 000 seeds**, **Monte-Carlo sur 80 000 tirages GBA + 40 000 tirages GBC** dans `±3,5σ`, stubs NDS G4/G5 et décodeurs ARM11 / AArch64. |
| `property-fuzz.test.ts` | **Property-based tests** déterministes (200 IPS + frontières `0x454F45`/`0x454F46`, 100 BPS + corruption CRC-32, 100 BLZ *in-place*, 120 LZ4 à back-references) + **fuzzer structuré sur 600 en-têtes mutés** (GBA, GBC, NDS/NARC, 3DS, Switch → zéro crash, zéro hang). |
| `randomizer-v4.test.ts` | Versionnement `SF4:v1`, rétrocompat `SF3`, `nextInt` sans biais, validateur DFS anti-cycles, sauvages eau G2, snapshot SHA-256 de déterminisme, correctifs terrain Cristal FR & Labo du Prof. Chen FRLG. |
| `features-v4.test.ts` | Simulateur de chasse (`p50`/`p90`), écrivain ZIP 3DS (CRC-32 + EOCD), `verifyIpsRoundTrip` et `compat-db`. |
| `architecture.test.ts` | `planStreamingSlices` / `buildStreamingNdsBlob`, `Result<T, AppError>`, `PLATFORM_CATALOG`, invariants `normalizeHunks`. |
| `worker-client.test.ts` | Timeout adaptatif, watchdog `progress`, `AbortSignal` sans tuer les sœurs, séparation erreur métier vs `unavailable`. |
| `i18n.test.ts` | Parité stricte des clés FR/EN, contrat `data-i18n` de `index.html`, détection `navigator.languages`, présence des guides bilingues 3DS & Switch, `prefers-reduced-motion`. |
| `smoke.test.ts` | Sécurité P0 (CSP stricte, zéro origine externe, zéro `innerHTML`), contrat exact de tous les IDs DOM entre `src/main.ts` et `index.html`, onglets WCAG 2.2, `#chk-unlock-locks` décochée par défaut. |

### Outils CLI locaux de validation terrain (lecture seule, aucun upload)
- **`npm run validate:rom -- <chemin-rom> [taux]` (`scripts/validate-rom.ts`) :** calcule SHA-1 / SHA-256, patche en mémoire, exécute le stub en VM et génère une ligne Markdown prête pour [`docs/validation.md`](validation.md).
- **`npm run validate:all -- <dossier>` (`scripts/validate-all.ts`) :** valide un lot complet de ROMs personnelles (G2 → G7, y compris `.3ds` en streaming) en lecture seule.

---

## 9. Post-mortem complet des incidents terrain & résolutions

| Plateforme | Symptôme observé | Cause racine | Correctif définitif |
| :--- | :--- | :--- | :--- |
| **G2 (GBC)** | Faux site DVs détecté en Banque 2 | Séquence quasi identique appelant `GetScriptByte` au lieu de `Random` | Vérification stricte de l'adresse cible `CALL` + recalcul checksum `0x014E` |
| **G2 (Cristal FR)** | Crash `Chevauchement de hunks` & faux positifs sur le randomiseur sauvages | Tables herbes/eau scannées sans terminateur `0xFF` ni isolation de banque 16 Ko | Terminateur `0xFF` obligatoire, unicité `(group, map)` et isolation eau dans la même banque (`91` herbes + `62` eau exactes) |
| **G3 (GBA)** | Branchement Thumb `BL` hors portée vers la fin de ROM | ARMv4T Thumb 16-bit sans `BLX imm` sur grande distance | Trampoline `ldr r3, [pc, #0]; bx r3` + garde-fou `findRomPointerIntoRange` sur blocs `0xFF` |
| **G3 (`pokeemerald` GCC)** | Écrasement de `r0` sur variante GCC `rOut=r0` | Détecté par la VM Thumb-1 avant sortie (`pop {r0}` en épilogue) | Épilogue sûr `pop {r3}; mov lr, r3` + contrat de registres fail-closed |
| **G3 (Émeraude & Rouge Feu)** | Freezes de 5–10 s en `1/1`, starters `Method_2`/`Method_4` dans PKHeX, puis softlock en combat sauvage sur Rouge Feu | Boucle `bl Random()` trop lente (VBlank splits entre `PID_lo`/`PID_hi` et `IV1`/`IV2`) + fenêtre `REG_VCOUNT [170..185]` trop étroite pour le `VBlankIntr` audio/DMA de Rouge Feu | **Stub v6 :** LCG inline en registres CPU (~140× plus rapide) + synchro unique `REG_VCOUNT ∈ [162..217]` + écriture atomique `gRngValue` (**6/6 Émeraude + 3/3 Rouge Feu 100 % `Method_1` PKHeX, 0 freeze**) |
| **G3 (FRLG Randomizer)** | Starters non détectés sur Rouge Feu / Vert Feuille | Scripts du Labo du Prof. Chen distincts de `sStarterMon` R/S/É | Détection multi-langues `setvar 0x4001/0x4002/0x4003` |
| **G4 (Platine FR)** | Starters et sauvages non shiny malgré le taux `1/1` | En G4, starters (`0x5498E`) et sauvages passent `otIdType = 0` (`OTID = 0`) puis tamponnent l'OTID ensuite | Résolution directe `*gSaveData → SaveData_GetTrainerInfo() → +0x10` (garde `NULL` sur écran titre) + exclusion `otIdType == 2` |
| **G4/G5 (NDS)** | Impossible d'étendre `arm9.bin` via `autoload` ITCM | Sur Platine, seuls 40 octets séparent `arm9.bin` d'`arm9OvlOffset` | Code cave universelle dans `[SDK+NINTENDO:` (`0x0BC4` / `0x1050`), hors Secure Area et hors flux BLZ |
| **G4 (SoulSilver) & G5 (Blanc)** | SoulSilver ne boot pas ; Blanc freeze chez la mère | `MIi_UncompressBackward` décompresse **en place** : compresser jusqu'à `0x4000` faisait passer `outPos < inPos` (1 136 o corrompus sur SoulSilver, 24 o sur Blanc) | Coupure optimale $T = \arg\max(\text{rawSoFar} - \text{cmpSoFar})$ + vérification systématique `blzDecompressInPlace` |
| **G5 (*Boundless Black 2*)** | Crash BLZ sur `1/512` et absence de mode `1/1` garanti | Compteur natif `15` (`1/512`) non routé proprement + 3 boucles Swan/CTRMap limitées à `imm8` (`1/32`) | Fix round-trip BLZ `1/512` + mode `1/1` par `nop` des 3 `sub r6/r5, #1` en Worker BLZ + repatch bidirectionnel |
| **IPS (Multi-plateformes)** | Troncature potentielle d'un patch sur frontière `0x454F45`/`0x454F46` | Sous-chunk commençant exactement sur le marqueur `EOF` (`0x454F46`) | `normalizeHunks` unique + recul d'un octet avec préfixe source testé sur 200 jeux property-based |
| **Switch 1 (UX)** | Confusion sur le fichier à déposer (`.nsp`/`.xci` rejetés comme « ROM GBC/GBA trop volumineuse ») | Chute dans la branche `else` GB/GBA et absence d'étape d'extraction dans le Guide Switch | Garde-fous dédiés `.nsp`/`.xci`/`.nsz`/`.xcz`/`.npdm` + Étape 1 explicite (`exefs/main`) dans les guides FR & EN |

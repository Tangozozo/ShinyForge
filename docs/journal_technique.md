# ShinyForge — Journal Technique & Démarche d'Ingénierie (G1 → G9)

> **Principe directeur :** 100 % vrais Pokémon shiny légaux (aucun patch visuel ni modification du seuil `< 8`), 100 % client-side dans le navigateur (`Vite + TypeScript`), sans jamais écraser les ROMs originales.

---

## 1. Architecture & Mathématiques des Relances Légales

Pour obtenir un taux cible $p = 1/K$ à partir de la probabilité vanilla $p_0 = 1/8192$ (G3–G5) sans altérer le critère de légalité `(TID ^ SID ^ PID_lo ^ PID_hi) < 8`, on effectue $R = N + 1$ tirages PID indépendants jusqu'à obtenir un shiny ou épuiser le compteur $N$ :

$$R = \text{round}\left(\frac{\ln(1 - p)}{\ln(1 - p_0)}\right)$$

| Taux cible | Tirages totaux ($R$) | Relances ($N$) | Taux effectif |
| :--- | :---: | :---: | :---: |
| `1 / 500` | 16 | 15 | `1 / 512,5` |
| `1 / 100` | 82 | 81 | `1 / 100,4` |
| `1 / 50` | 165 | 164 | `1 / 50,1` |
| `1 / 1` (test) | ∞ | `0xFFFFFFFF` | `100 %` |

En G2 (GBC), les shiny dépendent des **DVs** (`Def = Spe = Spc = 10`, `Atk` bit 1 = 1) et non d'un PID : on réalise un tirage uniforme 16-bit `rand16 < floor(65536 / K)` qui génère directement une combinaison de DVs shiny légale.

---

## 2. Phase 1 — Génération 3 (GBA : R/S/É/RF/VF)

- **Cible :** `CreateBoxMon` (point de passage unique pour sauvages, starters, dons, fixes, œufs) dans `src/core/gba/patcher.ts` + assembleur Thumb ARMv4T (`src/core/asm/thumb.ts`).
- **Détection multi-langues :** signature ASM de la lecture `OT_ID_PLAYER_ID` + extraction automatique de `Random()` (`LCG 0x41C64E6D / 0x6073`) et d'une zone libre `0xFF` alignée.
- **Démarche & obstacles résolus :**
  - *Saut long ARMv4T :* le jeu étant compilé en Thumb 16-bit sans `BLX imm`, l'appel vers la routine en fin de ROM utilise un trampoline `ldr r3, [pc, #...]; bx r3`.
  - *Légalité :* le seuil `cmp r0, #8` reste intact ; seuls les Pokémon avec `otIdType == OT_ID_PLAYER_ID` sont relancés (les Pokémon des dresseurs PNJ restent intacts).
- **Export & validation :** ROM `.gba` + patch `.ips` vérifié par round-trip unitaire + **validé en émulateur sur Pokémon Émeraude FR**.

---

## 3. Phase 2 — Génération 2 (GBC : Or/Argent/Cristal)

- **Cible :** CPU Sharp SM83 (banques 16 Ko) dans `src/core/gbc/patcher.ts` + `src/core/asm/sm83.ts`.
- **Détection multi-langues :**
  1. Localisation de `Random` (`$2F79` sur Cristal) en Banque 0 via sa signature exacte sur `hRandomAdd`/`hRandomSub` ; `BattleRandom` se situe à `+19` octets.
  2. Scan des sites de génération de DVs dans les banques :
     - **Starters / dons** (appels à `Random`),
     - **Rencontres sauvages** (appels à `BattleRandom`),
     - **Œufs Pension (`InitEgg`)** (héritage des DVs parentaux).
- **Obstacles résolus :**
  - *Faux positif `GetScriptByte` :* une séquence quasi identique en Banque 2 appelait `GetScriptByte` au lieu de `Random`/`BattleRandom` — filtrée en vérifiant la cible exacte du `CALL` contre l'adresse de `Random`/`BattleRandom`.
  - *Checksum global GBC :* recalcul obligatoire sur 16 bits aux octets `0x014E..0x014F` après injection dans l'espace libre de chaque banque.
- **Validation :** tests unitaires + **validé en émulateur sur Pokémon Cristal FR**.

---

## 4. Phase 3 — Générations 4 & 5 (NDS : DPPl, HGSS, BW1, BW2)

### 4.1 Socle NitroFS & Streaming Mémoire (`512 Mo` dans le navigateur)
- Les ROMs NDS atteignent 128–512 Mo : charger la ROM entière en double ferait exploser la RAM navigateur.
- **Solution :** lecture ciblée via `File.slice(0, 0x200)` (en-tête NitroFS) et `File.slice(arm9Offset, arm9Offset + arm9Size)` (~450–1050 Ko seulement), puis reconstruction finale par assemblage de tranches `new Blob([...])` sans jamais copier la ROM complète en RAM.

### 4.2 Décompression & Recompression BLZ (Backwards LZ77)
- Sur Platine (`CPUF`), `arm9.bin` (`0x1025D8` o) est **non compressé** (`comp_static_end = 0`).
- Sur SoulSilver (`IPGF`), Blanc (`IRAF`) et Blanc 2 (`IRDF`), `arm9.bin` est **compressé BLZ** à partir de `0x4000` (`moduleParams.comp_static_end == arm9RamAddr + arm9Size`).
- **Première approche (ROM hacks) :** patch en place des compteurs immédiats 8-bit (`mov r5/r6, #N`, `add r6, #N`) directement dans le flux BLZ lorsque l'octet est littéral et non référencé (validé sur *Boundless Black 2*).
- **Approche retenue pour les ROMs officielles :** décompression complète d'`arm9.bin`, injection du hook + routine Thumb, puis **recompression BLZ en TypeScript** (`src/core/nds/blz.ts`, table de hachage 3-octets avec chaîne de recherche profondeur 512, ~40–65 ms) :
  - **Obstacle découvert lors du 1er test émulateur (SoulSilver FR) :** sur console/melonDS, `MIi_UncompressBackward` décompresse **en place** dans un seul buffer RAM (`outPos` et `inPos` partagent le même espace). Compresser aveuglément jusqu'à `0x4000` faisait passer `outPos < inPos` sur une zone peu compressible (`0x4000..0x41BA`), corrompant 1 136 octets en RAM au boot sur SoulSilver (et 24 octets sur Blanc). Un décompresseur avec buffer séparé ne détectait pas ce chevauchement.
  - **Correctif mathématique :** suivi du point de coupure `T = argmax(rawSoFar - cmpSoFar)` (théorème de `compstatic` : `outPos(t) - inPos(t) = saving(T) - saving(t) >= 0` pour tout `t <= T`), + vérification systématique via `blzDecompressInPlace` simulant le buffer RAM unique.
  - **Résultats :** 0 octet corrompu en place, taille strictement inférieure à l'original sur les 3 ROMs compressées (`SoulSilver`, `Blanc`, `Blanc 2`), aucun overlay/FAT/FNT déplacé, mise à jour de `comp_static_end`, `arm9Size` (`0x2C`) et CRC-16 Modbus (`0x15E`).
  - **Validation émulateur complète (Phase 3) :**
    - **Pokémon Platine FR (G4 DPPl) :** validé en émulateur (Tortipouss shiny 100 % légal).
    - **Pokémon SoulSilver FR (G4 HGSS) :** validé en émulateur (boot BLZ en place + starter shiny 100 % légal).
    - **Pokémon Blanc FR (G5 BW1) :** validé en émulateur (starter shiny 100 % légal, 0 freeze).
    - **Pokémon Blanc 2 / Noir 2 (G5 BW2) :** vérifié en lecture seule sur `IRDF` (`CalcPID` identique octet pour octet à BW1, `blzDecompressInPlace` 0 erreur).

### 4.3 Code Cave Universelle (`[SDK+NINTENDO:`)
- **Piste écartée :** étendre la table `autoload[0]` (ITCM `0x01FF8000`) aurait augmenté la taille d'`arm9.bin` décompressé (incompatible avec Platine où seuls 40 octets séparent `arm9` d'`arm9OvlOffset`).
- **Solution retenue :** réutiliser la table statique de chaînes Lotcheck `[SDK+NINTENDO:...` (196–224 octets présents dans **tous** les jeux NDS : `0x0BC4` en G4, `0x1050` en G5). Cette zone est :
  - après la Secure Area (`0x0000..0x07FF`),
  - dans le préfixe **non compressé** (`< 0x4000`),
  - résidente et exécutable en Main RAM (`0x02000BC4` / `0x02005050`), à portée directe d'un `BL` Thumb (±4 Mo).

### 4.4 Hook Officiel G4 — DPPl & HGSS (`BoxPokemon_InitWith`)
- L'inspection comparée de **Platine (`CPUF`)** et **SoulSilver (`IPGF`)** a révélé que `BoxPokemon_InitWith` (`0x73EAC` sur Platine, `0x6DED0` sur SoulSilver) est **identique octet pour octet** (hors cibles `BL`).
- **Obstacle découvert lors du 1er test émulateur (Platine FR) :** contrairement à la G3 GBA, les starters (`0x5498E`) et les rencontres sauvages (`0x74112`/`0x741B4`/`0x74202`) appellent `Pokemon_InitWith` avec `otIdType == 0` et `customOTID == 0`, puis tamponnent l'`OT_ID` du joueur après coup (`0x77F04`). Un premier hook qui filtrait `otIdType == 1` ignorait donc starters et sauvages.
- **Correctif :** localisation automatique de `&gSaveData` (`SaveData_Ptr`, `0x021C0974` sur Platine / `0x021D2248` sur SoulSilver) et `SaveData_GetTrainerInfo` (`0x02025EA8` / `0x02028E9C`), identiques octet pour octet.
- **Hook (4 octets) :** remplacement de `bl BoxPokemon_SetValue` (`0x73EDC` / `0x6DF00`) par `bl stub_g4` (116 octets).
- **Logique de la routine Thumb G4 :**
  1. Exclut `otIdType == 2` (`[r2, #4] == OTID_TYPE_RANDOM_NO_SHINY`, dresseurs PNJ).
  2. Si `otIdType == 0` (starters, dons, sauvages, œufs), lit `*gSaveData` (sortie sécurisée si `NULL` sur l'écran titre), appelle `SaveData_GetTrainerInfo()` et récupère le vrai `TID | (SID << 16)` à `[r0, #0x10]`.
  3. Teste le PID courant avec `cmp r0, #8` (si déjà shiny, ex. Léviator Rouge, sortie immédiate).
  4. Relance jusqu'à `extraRolls` fois via `LCRNG()` (`blx r7` deux fois) avant que `BoxPokemon_InitWith` ne génère les IVs (corrélation PID/IV Méthode 1 préservée).
  5. Recharge `r2 = [sp, #8]` (protégé contre l'écrasement AAPCS), écrit le PID légal, restaure les registres et exécute `BoxPokemon_SetValue`.

### 4.5 Hook Officiel G5 — BW1 & BW2 (`CalcPID`)
- L'inspection comparée de **Blanc (`IRAF`)** et **Blanc 2 (`IRDF`)** a révélé que `CalcPID` (`0x146E4` sur Blanc, `0x19724` sur Blanc 2) est **identique octet pour octet** (hors cibles `BL`).
- **Hook (4 octets) :** remplacement de l'épilogue `mov r0, r4; pop {r3-r7, pc}` (`0x147A4` / `0x197E4`) par `bl stub_g5` (88 octets).
- **Logique de la routine Thumb G5 :**
  1. Vérifie `shinyMode == 2` (`[sp, #0x1C]`) : les Pokémon shiny-lock (`0`) et shiny forcés (`1`) restent intacts.
  2. Sauvegarde l'octet de genre légal (`r5 = r4 & 0xFF`).
  3. Teste `(TID ^ SID ^ PID_lo ^ PID_hi) < 8` (`cmp r0, #8`).
  4. En cas d'échec, appelle `Random(0)` (`blx r1`), réinjecte l'octet de genre dans les bits `0..7` et aligne le bit 16 sur `abilitySlot` (`[sp, #0x18]`). Les bits libres `8..15` et `17..31` garantissent une probabilité exacte de `1/8192` par relance et une légalité 100 % PKHeX.

### 4.6 Vérification Automatisée sur ROMs Réelles (Lecture Seule)

| ROM testée | Code | Mode détecté | Hook (`arm9`) | Cave | RNG extrait | Temps (`1/100`) | Round-trip BLZ & CRC-16 |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| Pokémon Platine FR | `CPUF` | `gen4-official` | `0x73EDC` | `0x0BC4` | `0x0201D358` | 1,1 ms | N/A (non compressé) |
| Pokémon SoulSilver FR | `IPGF` | `gen4-official` | `0x6DF00` | `0x0BC4` | `0x0201FD44` | 290,7 ms | OK (`-404 o`) |
| Pokémon Blanc FR | `IRAF` | `gen5-official` | `0x147A4` | `0x1050` | `0x020056EC` | 98,6 ms | OK (`-268 o`) |
| Pokémon Blanc 2 FR | `IRDF` | `gen5-official` | `0x197E4` | `0x1050` | `0x02005748` | 182,9 ms | OK (`-396 o`) |

Suite de tests automatisés : **8 / 8 tests unitaires validés (`npm.cmd test`)** et build TypeScript/Vite (`npm.cmd run build`) sans erreur.

---

## 5. Phase 4 — Générations 6 & 7 (3DS : X/Y, ROSA, S/L, US/UL → `code.ips`)

- **Modules :** `src/core/ctr/patcher.ts`, `src/core/ips.ts`, `src/core/nds/blz.ts`.
- **Lecture streaming `.3ds` sans charger 2–3,6 Go en RAM :** lecture par `File.slice()` des 64 premiers Ko (NCSD → Partition 0 NCCH → ExHeader → table ExeFS), détection automatique du chiffrement (`flags[7] & 0x04` = `NoCrypto`) et du Title ID (`0004000000055D00` pour Pokémon X), puis lecture ciblée de la section `.code` (~2,8 Mo) et décompression BLZ vers `code.bin` (~5,15 Mo). Accepte aussi directement un `code.bin` seul.
- **Détection multi-versions & multi-langues (ARM11 32-bit) :**
  1. Localisation de `pml::pokepara::CalcTool::IsRareColor(id, pid)` (`< 16`, taux vanilla `1/4096`, à `0x688A4` sur Pokémon X).
  2. Résolution de tous les `BL IsRareColor` dans `code.bin` — exactement 2 appelants dans tout l'exécutable :
     - **`CoreData::Setup` (`0x4F464`)** : sauvages, starters, dons, fixes, fuyards, Safari des Amis (boucle native `rareTryCount` déjà présente pour le Charme Chroma ; les shiny-locks et dresseurs PNJ passent par `CorrectColorIdForNormal` avant la boucle et restent intacts).
     - **`CreateEgg` (`0x299C54`)** : œufs Pension / méthode Masuda.
- **Patch en place 100 % légal (zéro code cave, export `code.ips` de 26–30 octets) :**
  - Taux libre (`1/4096` → `1/2`) : remplacement direct de `ldrb rA, [rB, #imm]` par `mov rA, #R` (immédiat ARM12 rotatif) et `cmp rC, rD` par `cmp rC, #R` (`1/100` → `R = 41`).
  - Taux `1/1` (test émulateur) : `mov rA, #1` + `nop` sur l'incrément de boucle (`add r5/r6, #1`) → relance légale jusqu'à `IsRareColor(id, pid) == 1`.
- **Installation :** déposer `code.ips` dans `load/mods/<TITLE_ID>/code.ips` (Azahar / Citra : *Open Mods Location*) ou `sd:/luma/titles/<TITLE_ID>/code.ips` (Luma3DS).
- **Validation émulateur :** **Pokémon X (G6, `0004000000055D00`)** validé dans **Azahar** dès le premier essai (Grenousse shiny 100 % légal via `code.ips` de 30 octets).

---

## 6. Synthèse des Incidents Techniques & Résolutions

| Phase | Symptôme observé | Cause racine | Correctif appliqué |
| :--- | :--- | :--- | :--- |
| **G3 (GBA)** | Branchement Thumb `BL` hors portée vers la fin de ROM | ARMv4T Thumb 16-bit sans `BLX imm` sur grande distance | Trampoline `ldr r3, [pc, #...]; bx r3` + filtrage `OT_ID_PLAYER_ID` |
| **G2 (GBC)** | Faux site détecté en Banque 2 | Séquence quasi identique appelant `GetScriptByte` au lieu de `Random` | Vérification stricte de l'adresse cible du `CALL` + recalcul checksum `0x014E` |
| **G4 (Platine)** | Starter et sauvages non shiny malgré le taux `1/1` | En G4, starters (`0x5498E`) et sauvages (`0x74112`…) passent `otIdType = 0` (`OTID = 0`) ; le filtre `otIdType == 1` les ignorait | Lecture directe de `*gSaveData → SaveData_GetTrainerInfo() → +0x10` (garde `NULL` sur écran titre), exclusion stricte de `otIdType == 2` (PNJ) |
| **G4/G5 (NDS)** | Pas de place pour agrandir `arm9.bin` en ajoutant un `autoload` ITCM | Sur Platine, seuls 40 octets séparent `arm9.bin` d'`arm9OvlOffset` | Injection dans les chaînes statiques Lotcheck `[SDK+NINTENDO:` (`0x0BC4` / `0x1050`), hors Secure Area et hors flux BLZ |
| **G4 (SoulSilver) & G5 (Blanc)** | SoulSilver ne boot pas ; Blanc freeze lors du dialogue avec la mère | `MIi_UncompressBackward` décompresse **en place** en RAM : compresser jusqu'à `0x4000` créait un chevauchement `outPos < inPos` (1 136 o corrompus sur SoulSilver, 24 o à `0x4009` sur Blanc) | Coupure au point optimal `T = argmax(rawSoFar - cmpSoFar)` garantissant `outPos >= inPos` partout + vérification `blzDecompressInPlace` |

---

## 7. v1.1 → v1.2 — Durcissement P0, Phases 5–6, Guide Luma3DS & Phase 7 (Plugins ROM Hacks)

### 7.1 Durcissement Sécurité & Robustesse (v1.1 / P0)
- **AppSec / XSS & Confidentialité :** suppression totale d'`innerHTML` dans `src/main.ts` (construction DOM via `textContent`), ajout d'une CSP stricte (`default-src 'none'; connect-src 'none'`), suppression des polices tierces (polices système uniquement).
- **Robustesse binaire :**
  - Codec BLZ (`src/core/nds/blz.ts`) : plafond anti-bombe (`16 Mo` NDS / `32 Mo` 3DS), bornes strictes sur `inPos` / `outPos` / `refPos` et vérification `outPos === start`.
  - Encodeur IPS (`src/core/ips.ts`) : gestion du marqueur `EOF` (`0x454F46`) sur chaque chunk découpé et rejet propre des offsets `> 16 Mo`.
  - Parser `.3ds` multi-tranches (`parse3dsHeaderFromSlices`) pour les ExeFS situés au-delà des 64 premiers Ko.

### 7.2 Phases 5 & 6 — CI/CD, Guide Luma3DS & Validation ROSA / Soleil
- **CI/CD GitHub Actions → GitHub Pages** (`.github/workflows/ci-deploy.yml`) : exécution automatique de `node --test`, `tsc --noEmit` et `vite build` puis déploiement sur `https://tangozozo.github.io/ShinyForge/`.
- **Onglet « Guide 3DS (Luma) » :** procédure pas à pas sans risque de brick (`/luma/titles/<TITLE_ID>/code.ips`), dynamique selon le Title ID détecté.
- **Précision & Couverture officielle :** affichage du taux réel encodé par l'immédiat rotatif ARM11 (`encodeArmImm12`), debounce + `localStorage`, auto-décompression BLZ sur `code.bin` autonome, fallback dynamique `IsRareColor` G7 et fenêtre élargie `SaveData_Ptr` sur Diamant/Perle. **ROSA** et **Pokémon Soleil** validés en émulateur.

### 7.3 Phase 7 — Architecture Plugins ROM Hacks, Overlays Y9 & Diagnostic Anonyme
- **Registre déclaratif (`src/core/plugins/`) :**
  - `matcher.ts` : scanner de patterns hex avec wildcards (`??`) et alignement configurable.
  - `nds-boundless-bw2.ts` : migration propre de *Boundless Black 2* hors de `src/core/nds/patcher.ts`.
  - `gba-cfru.ts` : support **CFRU** (*Pokémon Unbound*, *Radical Red* et ROMs FireRed étendues à 32 Mo, avec désactivation gracieuse de l'export `.ips` au-delà de 16 Mo).
  - `gba-pokeemerald.ts` : support **`pokeemerald`-decomp** compilé sous `arm-none-eabi-gcc` moderne.
  - `nds-drayano.ts` : détection des patchs shiny non-légaux sur hacks Drayano (*Renegade Platinum*, *Sacred Gold*, *Blaze Black 2*, ex. `cmp r0, #0x80` 1/512) avec **restauration automatique de `cmp r0, #8`** avant injection des relances PID légales.
  - **Idempotence :** détection des ROMs GBA et NDS déjà patchées par ShinyForge pour empêcher tout double-patch destructif.
- **Overlays NDS en streaming (`src/core/nds/overlays.ts`) :** lecture ciblée des tables **Y9** (`0x50`/`0x54`) et **FAT** (`0x48`/`0x4C`) via `File.slice()`, décompression/recompression BLZ vérifiée par round-trip et mise à jour de la taille compressée dans Y9.
- **Diagnostic technique anonyme (`src/core/diagnostic.ts`) :** affichage d'une checklist des scanners (`PRNG`, `CheckShiny`, `Hook`, `FreeSpace`, `Overlays`, `Idempotence`) et copie d'un rapport Markdown anonyme (en-tête, taille, SHA-256, zéro donnée de sauvegarde) dès qu'une ROM n'est pas reconnue.

### 7.4 Phases 8 & 9 — Export `.bps`, Web Worker & Support Switch 1 (G8–G9)
- **Encodeur `.bps` (`src/core/bps.ts`) :** implémentation conforme Beat Patch System v1 (entiers VLI + triple CRC-32 source/cible/patch) permettant d'exporter des patchs pour les ROMs GBA 32 Mo (CFRU/Unbound) au-delà de la limite 16 Mo d'IPS.
- **Web Worker (`src/workers/patch.worker.ts`) :** déportation des décompressions BLZ (NDS) et LZ4 + scan ARM64 (Switch 1) hors du thread UI, avec fallback automatique sur le thread principal.
- **Switch 1 NSO0 + ARM64 (`src/core/nx/lz4.ts`, `nso.ts`, `patcher.ts`) :**
  - Décompression LZ4 bloc bornée (plafond 128 Mo) du segment `.text` de `exefs/main` et extraction du `Build ID` (`0x40..0x5F`) sans jamais manipuler de `.xci`/`.nsp` ni `prod.keys`.
  - Localisation AArch64 de `IsRareColor` (`cmp wN, #0x10` + `cset w0, lo` + `ret`, `< 16` intact) et des boucles de relances PID autour de ses appelants `bl`.
  - Encodage exact `cmp wC, #R` (immédiat 12-bit AArch64 couvrant `1/4096` → `1/2` sans approximation) ou `nop` (`0xD503201F`) en mode `1/1`, puis export **`<BUILD_ID>.ips` (IPS32)** et **`.pchtxt`**.
  - Onglet **« Guide Switch »** pas à pas (Atmosphère `/atmosphere/exefs_patches/ShinyForge/<BUILD_ID>.ips` + Ryujinx / Eden + tableau des Title IDs officiels G8–G9).

### 7.5 Finitions Produit, Perf Worker, Accessibilité & Sécurité CI (v1.3)
- **Levée optionnelle des shiny-locks (G5 NDS & G6–G7 3DS) :** case à cocher décochée par défaut avec avertissement explicite de non-conformité PKHeX / HOME. En G5 (`CalcPID`), le stub bascule de `cmp r0, #2; bne .ret` à `cmp r0, #1; beq .ret` (même taille de 88 octets, préservant les shiny forcés). Sur 3DS (`CoreData::Setup`), la branche `cmp rX, #2; beq <NO_RARE>` est neutralisée par `nop` (`0xE320F000`).
- **Granularité par source de rencontre :** toggles indépendants **Sauvages / Starters & Dons / Œufs** sur G2 GBC (`BattleRandom`, `Random`, `InitEgg`) et **Rencontres & Fixes / Œufs** sur 3DS (`CoreData::Setup`, `CreateEgg`).
- **Inspection d'une ROM déjà patchée (G3 GBA & G4–G5 NDS) :** lecture directe d'`extraRolls` dans le stub injecté pour afficher le taux actuellement présent avant de bloquer le double-patch.
- **Optimisation mémoire & fluidité (Audit Ponytail) :**
  - Transfert **zero-copy** (`[nsoBytes.buffer]`) vers le Web Worker (-50 % pic RAM sur Switch 40–60 Mo) et snapshot des 3 mots ARM64 dans `NxAnalysis` (0 ms sur changement de taux, zéro re-décompression LZ4).
  - Recompression **BLZ NDS déportée dans le Web Worker** avec garde de séquence (`patchRenderSeq`) et timeout 20 s + `terminate()`.
  - Encodage **`.bps` paresseux** (calculé uniquement au clic d'export au lieu de hacher 64 Mo de CRC-32 à chaque preview sur GBA 32 Mo).
  - Factorisation des helpers binaires (`src/core/bytes.ts`), suppression des `any` dans le registre plugins et typage bout-en-bout `WorkerResultMap`.
- **Accessibilité WCAG 2.2 & CI :** régions `aria-live="polite"`, navigation clavier `←`/`→`/`Home`/`End` sur `role="tablist"`, et restriction des permissions `pages: write` / `id-token: write` au seul job `deploy` dans `.github/workflows/ci-deploy.yml`.
- **Qualité :** **24 / 24 tests unitaires** (`node --test tests/patcher.test.ts`), `tsc --noEmit` strict et `vite build` (ES2022) verts.

### 7.6 Phase 10 — Audit Légalité PKHeX, Préservation RNG & Smoke Tests UI (v2.0)
- **Validateurs & simulateurs RNG (`src/core/legality.ts`) :** vérification automatisée de la légalité native sur toute la chaîne : règles DVs G2 (`Def/Spd/Spc = 10`, `Atk ∈ {2,3,6,7,10,11,14,15}`), corrélation **Méthode 1 PID/IV** + préservation Nature/Synchro (`pid % 25`) en G3/G4 (notre hook `CreateBoxMon` s'exécutant avant la génération d'IVs, les 2 appels `Random()` suivants garantissent la corrélation Méthode 1), préservation genre/talent en G5, et **XORoshiro128+** (`< 16`) sur Switch G8–G9.
- **Routine Thumb-1 `mod25` (`assembleThumbMod25`, 24 octets) :** division restauratrice 32-bit sans `UDIV` pour la préservation de nature Synchro/Pierre Stase sur ARMv4T/ARM9, validée bit à bit par une VM Thumb-1 dédiée dans `tests/patcher.test.ts`.
- **Smoke-tests UI, Sécurité P0 & WCAG 2.2 (`tests/smoke.test.ts`) :** exécutés automatiquement par `npm test` et en CI (zéro dépendance) — vérifient la CSP stricte, l'absence totale d'`innerHTML` dans `src/`, la correspondance exacte des IDs DOM entre `src/main.ts` et `index.html`, les régions `aria-live`, et le fait que `#chk-unlock-locks` reste décoché par défaut.
- **Qualité finale :** **28 / 28 tests verts** (`tests/patcher.test.ts` + `tests/smoke.test.ts`), `tsc --noEmit` et `vite build` sans erreur.

---

## 8. v3.0 — Lot R1 : Socle Randomiseur & QoL 100 % Navigateur (G3 GBA)

- **Modules :** `src/core/randomizer/rng.ts` (PRNG déterministe Mulberry32 + FNV-1a), `types.ts` (4 presets *Off / QoL / Nuzlocke / Chaos* + mode *Perso*), `gba.ts` (scanner multi-langues et patcher G3).
- **Localisation sans `.ini` (multi-langues FR/EN/DE/ES/IT/JP) :** détection par signature de `gBaseStats` (Bulbizarre + Herbizarre), `gEvolutionTable`, `sStarterMon` (R/S/É) / scripts `givemon` (RF/VF), `gWildMonHeaders` et `gTrainers`.
- **Pipeline composable :** les modifications Randomizer/QoL (évolutions par échange/beauté → niveau 35–37 / bonheur, taux de capture min., starters 3 stades calculés dynamiquement depuis `gEvolutionTable`, sauvages BST ±15 % sans légendaires, dresseurs + boost niveau, talents sans Garde Mystik / Absentéisme) s'appliquent avant le patch taux shiny légal, avec export **Spoiler Log `.txt`** et support `.gba` / `.ips` / `.bps`.
- **Qualité :** **29 / 29 tests verts**, `tsc --noEmit` et `vite build` sans erreur.

### 8.1 Lot R2 — G1 Game Boy (Rouge/Bleu/Jaune), G2 GBC & Refonte UX
- **Mise en page orientée joueur :** configurateur centré en cartes (`max-width: 1080px`) et tiroir dépliable en bas mettant les **Guides 3DS (Luma / Azahar)** et **Guide Switch (Atmosphère / Ryujinx / Eden)** avant l'inspecteur technique (ASM / Diff Hex).
- **Moteur G1 & G2 (`src/core/randomizer/gb.ts`) :** détection automatique des ROMs G1 (masque le bloc taux shiny et passe en mode Randomiseur & QoL), table exacte des 151 IDs internes G1 (zéro MissingNo), conversion in-place des 4 évolutions par échange G1 et des 10 évolutions par échange/objet G2 vers Niveau 37, taux de capture minimum, sauvages G1 et recalcul du checksum global `0x014E`.
- **Qualité :** **30 / 30 tests verts** (`tests/patcher.test.ts` + `tests/smoke.test.ts`), `tsc --noEmit` et `vite build` sans erreur.

### 8.2 Lot R3 — G4 & G5 NDS en Streaming (NitroFS FNT/FAT + NARC)
- **Modules :** `src/core/nds/narc.ts` (indexation NitroFS FNT+FAT + parser NARC `BTAF`/`BTNF`/`GMIF` via `File.slice()`, plafond 16 Mo/NARC) et `src/core/randomizer/nds.ts` (chemins NitroFS multi-langues pour DP, Platine, HGSS, BW1 et BW2).
- **Patching NARC en place (zéro chargement de 512 Mo) :** les archives `evo`, `personal` et `trpoke` sont modifiées à taille constante puis réinjectées par `buildStreamingNdsBlob` en même temps que le patch ARM9 shiny (évolutions échange/beauté → niv. 35–37 / bonheur, taux capture, talents sans Garde Mystik / Absentéisme / Début Calme / Défaitiste, dresseurs + boost niveau, Spoiler Log `.txt`).
- **Qualité :** **31 / 31 tests verts**, `tsc --noEmit` et `vite build` sans erreur.

### 8.3 Lot R4 — Mode Avancé / IronMON (v3.0 complète)
- **Preset IronMON & options avancées (G1 → G5) :** ajout du preset 1-clic **IronMON** (`Off · QoL · Nuzlocke · Chaos · IronMON · Perso`) activant le **mélange des stats de base** (Fisher-Yates via `SeededRng` en préservant exactement le BST de chaque espèce), les **types aléatoires** (listes exactes par génération, excluant `TYPE_MYSTERY = 9` en G3/G4 et les trous d'index en G1/G2) et les **évolutions aléatoires** (cibles `targetSpecies` en G3 GBA et G4–G5 `evo.narc`).
- **Qualité finale v3.0 :** **33 / 33 tests verts** (`tests/patcher.test.ts` + `tests/smoke.test.ts`), `tsc --noEmit` strict et `vite build` (ES2022) sans erreur.
- **Profils 1-clic & partage SoulLink (`v3.1`) :** bandeau **Réglage automatique (1 clic)** (*Shasse Légale · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON +40 %*) avec prévisualisation explicative au survol/focus et au clic, presets taux shiny recalibrés (`Vanilla · 1/512 · 1/100 · 1/50 · 1/1 · Perso`), et **Settings String partageable** (`SF3:<taux>:<preset|flags>:<seed>`).
- **Sauvages NDS & G2 GBC (`v3.2`) :** randomisation in-place des rencontres sauvages sur **NDS** via `encdata.narc` (DPPl 424 o/zone, HGSS 196 o/zone, BW/BW2 232 o × saisons) et **G2 GBC** via les tables d'herbes contiguës de 47 octets (`JohtoGrassWildMons` / `KantoGrassWildMons`, 21 slots/zone), avec support `similar-bst` (±15 %) et `noLegendariesInWilds`. **34 / 34 tests verts**.

---

## 9. v4.0 — Transformation Qualité, Sécurité P0 & Preuves Machine (VM)

### 9.1 Phase 0 — Urgences P0 & Vérité Produit
- **`normalizeHunks` unique (`src/core/hunks.ts`) :** tri, rejet des chevauchements et fusion des hunks contigus partagés par IPS, BPS, IPS32 et streaming NDS, fermant le bug de frontière `0x454F45`/`0x454F46` (`EOF`).
- **Stub GBA durci & plugin `pokeemerald` fail-closed :** suppression de la dépendance `r9` (`str r4, [sp, #0x28]`), paramétrage `{ rBase, rBoxMon, rOut, otIdSpOffset }`, restauration de la post-condition `rOut = OTID` (sans écraser `r0..r2` grâce à `pop {r3}; mov lr, r3`), mot magique `SFv1`, et rejet fail-closed des allocations GCC incompatibles.
- **`safeStorage` & promesse honnête :** encapsulation `try/catch` de `localStorage` (`src/core/storage.ts`), validation entière dans `computeRerollPlan`, seuil dynamique par génération dans l'UI, badge `Expérimental` sur Switch et avertissement jeu en ligne / GTS / HOME.

### 9.2 Phase 1 — VM de Stubs, Tests Différentiels & Monte-Carlo
- **VMs zéro dépendance (`tests/vm/thumb-vm.ts` & `tests/vm/sm83-vm.ts`) :** exécution dynamique des **vrais octets machine** générés par nos assembleurs (GBA ARMv4T vanilla + GCC `rBase=r3`, NDS G4 `BoxPokemon_InitWith`, NDS G5 `CalcPID` avec préservation genre/talent et shiny-locks, G2 GBC SM83 sauvages + œufs).
- **Preuve différentielle & statistique (`tests/vm-stubs.test.ts`) :** correspondance bit-à-bit sur 1 000 seeds entre la VM Thumb-1 et `simulateG3Method1Encounter`, Monte-Carlo sur 80 000 tirages GBA et 40 000 tirages GBC dans `±3,5σ`, vérification du contrat AAPCS (`r4–r11`, `sp`, `lr`) et décodeur ARM11/AArch64 vérifiant l'intégrité de `IsRareColor < 16`. La VM a immédiatement détecté et permis de corriger un bug d'épilogue `pop {r0}` sur la variante GCC `rOut=r0`.
- **CLI de validation locale (`scripts/validate-rom.ts`, `npm run validate:rom`) :** calcule SHA-1/SHA-256, patche en mémoire et exécute le stub en VM sur un dump personnel local, puis formate une ligne Markdown prête pour `docs/validation.md`. **41 / 41 tests verts**.

### 9.3 Phase 2 — Property-Based Testing, Fuzz Structuré & Robustesse Binaire
- **Tests de propriétés déterministes (`tests/property-fuzz.test.ts`) :** 200 jeux de hunks aléatoires IPS (tri, contiguïté, frontières `0x454F45`/`0x454F46`), 100 jeux BPS (+ détection de bit corrompu CRC-32), 100 allers-retours BLZ *in-place* (+ rejet des données incompressibles), et 120 allers-retours LZ4 avec un encodeur complet à back-references (`lz4CompressBlock`).
- **Fuzzing structuré (600 entrées) :** génération d'en-têtes valides GBA, GBC, NDS/NARC, 3DS NCSD/NCCH/ExeFS et Switch NSO0 suivis de mutations ciblées sur tailles/offsets/drapeaux → zéro crash, zéro blocage (`< 100 ms`), uniquement des `Error` propres.
- **Durcissements binaires :** garde-fou de pointeurs ROM `0x08xxxxxx` sur le bloc `0xFF` candidat (`findRomPointerIntoRange` dans `src/core/gba/patcher.ts`), `readAsciiDiagnostic` préservant les octets non imprimables en `\xNN`, plafond LZ4 adaptatif (`64 Mo` sur appareils `<= 4 Go`), et clarification UI 3DS (le taux fixe `R` remplace le bonus Charme Chroma / Masuda). **46 / 46 tests verts**.

### 9.4 Phase 3 — Gouvernance GitHub, Sécurité Supply-Chain & CI/CD Pro
- **Supply-chain & CI :** épinglage par SHA complet de toutes les GitHub Actions (`ci-deploy.yml`, `codeql.yml`), ajout de `.github/dependabot.yml` (`npm` + `github-actions`), analyse statique **CodeQL**, `npm audit --audit-level=high`, couverture native Node (`--experimental-test-coverage`), `.nvmrc` (`24`) et alignement `package.json` (`shinyforge@4.3.0`, `engines.node >= 22.18`).
- **Durcissement web :** retrait de `data:` inutilisé dans `img-src 'self'` (`index.html`) et ajout de `public/_headers` (en-têtes HTTP complets `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy`, `COOP`/`COEP`).
- **Gouvernance communautaire :** création de `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, templates d'issues structurés (`rom-non-reconnue.yml` ingérant le rapport diagnostic anonyme, `bug-report.yml`) et `PULL_REQUEST_TEMPLATE.md`.

### 9.5 Phase 4 — Refonte Architecture (`Result`, `PlatformCatalog`, `AppState` & Streaming NDS)
- **Séparation cœur / UI :** extraction de `planStreamingSlices` + `buildStreamingNdsBlob` hors de `src/main.ts` vers `src/core/nds/streaming.ts` (testés unitairement), création de `src/core/result.ts` (`Result<T, AppError>` + `isInfraError`), `src/platforms/types.ts` (`PLATFORM_CATALOG`, `PlatformAdapter`, machine d'état `AppState`) et `src/ui/inspector.ts` (renderers ASM/Hex Diff/méta/alertes zéro `innerHTML`, `-109` lignes dans `main.ts`). **48 / 48 tests verts**.

### 9.6 Phase 5 — Worker Résilient, Progression & Mobile
- **Client Worker typé (`src/workers/client.ts`) :** timeout adaptatif proportionnel à la taille (`20 s + 4 s/Mo`, plafonné à `90 s`), rafraîchissement du watchdog sur chaque message `progress`, annulation individuelle via `AbortSignal` sans tuer les tâches concurrentes, et séparation stricte erreur métier vs panne d'infrastructure (zéro re-calcul silencieux sur le thread principal en cas de ROM invalide).
- **UI accessible :** barre `<progress>` (`role="status"`, `aria-live="polite"`) pilotée par le Worker pour NDS BLZ et Switch LZ4. **50 / 50 tests verts**.

### 9.7 Phase 6 — Randomiseur v4 : Versionné, Sans Biais & Anti-Cycles
- **PRNG & Settings String v4 (`SF4:v1:...`) :** *rejection sampling* sans biais modulo dans `SeededRng.nextInt`, versionnement explicite `RANDO_ALGO_VERSION = 'v1'` rétrocompatible avec les anciens codes `SF3:`, et snapshot SHA-256 de déterminisme (`tests/randomizer-v4.test.ts`).
- **Validateur de graphe d'évolution (`src/core/randomizer/validator.ts`) :** DFS anti-auto-évolution et anti-cycles branché dans les randomiseurs G3 GBA et G4–G5 NDS (`evo.narc`), plus support des tables sauvages d'eau G2 GBC (9 o). **53 / 53 tests verts**.

### 9.8 Phase 7 — Fonctionnalités Phare Produit (`v4.7.0`)
- **Simulateur de chasse (`computeHuntStats`) :** calcul géométrique exact de la médiane (`p50`) et du 90e percentile (`p90`) affiché en temps réel dans le résumé du taux.
- **Écrivain ZIP « stored » maison (`src/core/zip.ts`) :** export 3DS prêt-à-extraire sur carte SD (`luma/titles/<TID>/code.ips` + `load/mods/<TID>/code.ips`), zéro dépendance runtime.
- **Liens partageables `#cfg=SF4:v1:...`, Patch Validator (`src/core/patch-validator.ts`) & Compatibility Lab (`src/core/compat-db.ts`) :** **56 / 56 tests verts**.

### 9.9 Phase 8 — UX, Accessibilité & i18n FR / EN (`v4.8.0`)
- **Catalogue FR / EN (`src/i18n/catalog.ts`) :** bascule instantanée `FR ↔ EN` via `data-i18n` (`textContent` pur, zéro `innerHTML`), détection automatique de `navigator.language`, mise à jour de `<html lang>` et test strict de parité des clés (`tests/i18n.test.ts`).
- **Préférences système :** prise en charge native de `prefers-color-scheme` au premier démarrage et `@media (prefers-reduced-motion: reduce)` dans `src/style.css`. **58 / 58 tests verts**.

### 9.10 Phase 9 — Documentation Bilingue, `docs/validation.md` & PWA Hors-Ligne (`v5.0.0`)
- **Preuves & documentation internationale :** publication de `docs/validation.md` (matrice reproductible par jeu, statut matériel réel, limites connues), de `README.en.md` (version anglaise complète) et synchronisation stricte de `docs/audit_roadmap.md`.
- **PWA 100 % hors-ligne :** `public/manifest.webmanifest` + `public/sw.js` (cache *same-origin* uniquement, `manifest-src 'self'` dans la CSP). **58 / 58 tests verts (`v5.0.0`)**.

---

## 10. v5.1 — Validation Terrain, Stub GBA v6 (`Method_1`), Boundless Black 2 & UX Switch (`v5.1.0 → v5.1.3`)

### 10.1 Stub GBA v6 (`Method_1` garanti + zéro freeze) & Batch 11/11 (`v5.1.0`)
- **Problème observé sur mGBA + PKHeX :** la boucle `bl Random()` pouvait provoquer des freezes de 5–10 s en `1/1` et des VBlank splits produisant des Pokémon `Method_2` / `Method_4` sur les starters.
- **Solution (`src/core/asm/thumb.ts`, `src/core/gba/patcher.ts`) :** remplacement par le LCG G3 inline en registres CPU (`mul r0, r2` + `add r0, r0, r3`, ~140× plus rapide), suivi d'une unique synchronisation post-VBlank (`REG_VCOUNT ∈ [162..217]`) et écriture atomique de la graine dans `gRngValue` (`0x03005D80` Émeraude / `0x03004F50` Rouge Feu).
- **Preuves :** validé en émulateur mGBA + PKHeX sur **Pokémon Émeraude FR** (`6/6` `Method_1`, zéro freeze) et **Pokémon Rouge Feu FR** (`3/3` `Method_1`, zéro freeze) + `11/11` vrais dumps vérifiés en lecture seule via `npm run validate:all`.

### 10.2 Correctifs terrain Randomizer G2/G3 (`v5.1.1`)
- **G2 GBC (`src/core/randomizer/gb.ts`) :** terminateur `0xFF` obligatoire, unicité `(group, map)` et isolation des tables eau sur la même banque 16 Ko que l'herbe (`91` zones herbes + `62` zones eau sur Cristal FR, `0` faux positif, `0` chevauchement de hunks).
- **G3 FRLG (`src/core/randomizer/gba.ts`) :** détection multi-langues des 3 starters du Labo du Prof. Chen via `setvar 0x4001/0x4002/0x4003`.
- **Stress-test :** `28/28` passes sur 7 vraies ROMs (G2–G5 × 4 presets), **60 / 60 tests verts**.

### 10.3 Blanc 2 FR validé & support complet *Boundless Black 2* (`v5.1.2`)
- **Blanc 2 FR (`IRDF`, 512 Mo) :** promu en `validated-emulator` + PKHeX (`3/3` shinies légaux, zéro lag, recompression BLZ *in-place*).
- **Boundless Black 2 (`IMWE`, `src/core/plugins/nds-boundless-bw2.ts`) :** mode `1/1` garanti par `nop` des 3 décrémentations Swan/CTRMap (`sub r6/r5, #1`) + recompression BLZ *in-place* en Worker + repatch bidirectionnel (`1/1` ↔ taux finis) + fix round-trip BLZ sur `1/512`.

### 10.4 Guidage Switch `exefs/main` & Refonte GitHub (`v5.1.3`)
- Clarification pas à pas de l'extraction de `exefs/main` (Ryujinx / Eden / Citron & Atmosphère `nxdumptool`) dans le Guide Switch (`index.html`), messages dédiés sur dépôt `.nsp`/`.xci`/`.npdm` (`src/main.ts`) et synchronisation complète de toute la vitrine GitHub (`README.md`, `README.en.md`, `CHANGELOG.md`, `docs/`, `.github/`).


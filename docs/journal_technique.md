# ShinyForge — Journal Technique & Démarche d'Ingénierie (G2 → G5)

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


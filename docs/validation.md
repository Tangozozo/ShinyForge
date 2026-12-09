# ShinyForge — Matrice de Validation & Preuves Reproductibles

> **Principe :** aucune ROM commerciale, aucun BIOS et aucune clé ne sont jamais stockés ou distribués dans ce dépôt. Chaque statut ci-dessous distingue explicitement ce qui est **prouvé automatiquement (VM + Monte-Carlo + Property tests)**, **validé en émulateur**, ou encore **expérimental**.

## Niveaux de validation
- **Validé matériel réel** : testé sur console d'origine / flashcart / CFW avec backup `.sav` vérifié.
- **Validé émulateur** : testé en émulateur sur un dump personnel avec rencontres observées en jeu.
- **Vérifié binaire** : analyse, patch et round-trip BLZ *in-place* vérifiés en lecture seule sur dump réel (sans session de jeu complète).
- **Testé VM** : octets machine exécutés dans nos VMs dédiées (`tests/vm/thumb-vm.ts` / `tests/vm/sm83-vm.ts`) + test différentiel + Monte-Carlo (`±3,5σ`).
- **Expérimental** : implémenté et testé sur fixtures synthétiques ; calibrage terrain sur vrais dumps en attente.

---

## Matrice par génération & jeu

> **Note de transparence (commit `v5.0.1`) :** les colonnes `SHA-1 (No-Intro)` et `Émulateur / Date` sont complétées localement par les testeurs via `npm run validate:all -- <dossier-roms>`. Le nouveau stub GBA v5 sans dépendance `r9` (`str r4, [sp, #0x28]`, introduit au commit `075f35c`) est prouvé dans la VM Thumb-1 mais **attend son re-test mGBA** sur Émeraude FR.

| Gén. | Jeu / Cible | Code / Title ID | Niveau actuel | SHA-1 (No-Intro) · Émulateur · Date | Preuves automatisées (CI) | Matériel réel | Limites connues |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- |
| **G1** | Rouge / Bleu / Jaune | `.gb` | **Testé sur fixtures** | *À renseigner via `validate:all`* | Randomiseur + checksum `0x014E` | Non | Pas de shiny en G1 (mode Randomiseur & QoL uniquement) |
| **G2** | Pokémon Cristal (FR) | `PM_CRYSTAL` | **Validé émulateur (shiny v1–v3) · Testé VM** | *À renseigner (SameBoy/mGBA)* | VM SM83 + Monte-Carlo 40k (`±3,5σ`) | Non | Sauvages herbes (47 o) & eau (9 o) ; cannes non randomisées |
| **G2** | Pokémon Or / Argent | `.gbc` | **Testé VM** | *À renseigner via `validate:all`* | VM SM83 + checksum `0x014E` | Non | Même signature `Random`/`BattleRandom` que Cristal |
| **G3** | Pokémon Émeraude (FR) | `BPEF` | **Validé émulateur (stub v1–v3) · Testé VM (stub v5 sans `r9`, retest mGBA en attente)** | *À renseigner (mGBA + PKHeX)* | VM Thumb-1 (AAPCS + 1k diff + 80k MC) | Non | Synchro / Joli Sourire peuvent être écrasés lors d'une relance `CreateBoxMon` |
| **G3** | R/S, RF/VF (autres langues) | `AXV`/`AXP`/`BPR`/`BPG` | **Testé VM** | *À renseigner via `validate:all`* | VM Thumb-1 + IPS/BPS property tests | Non | Vérifier la révision en émulateur avant un long run |
| **G3** | ROM hacks CFRU / `pokeemerald` | `gba-cfru` / `gba-pokeemerald` | **Expérimental (fail-closed)** | *À renseigner via `validate:all`* | VM Thumb-1 (GCC `rBase=r3`) + refus fail-closed | Non | Refus automatique si l'allocation de registres GCC est incompatible |
| **G4** | Pokémon Platine (FR) | `CPUF` | **Validé émulateur (shiny) · Testé VM** | *À renseigner (melonDS + PKHeX)* | VM Thumb-1 (`otIdType=0/2`, garde `NULL`) | Non | `arm9.bin` non compressé ; streaming NDS + NARC |
| **G4** | Pokémon SoulSilver (FR) | `IPGF` | **Validé émulateur (shiny BLZ)** | *À renseigner (melonDS)* | BLZ *in-place* (100 property tests) | Non | Recompression BLZ vérifiée par simulation RAM unique |
| **G5** | Pokémon Blanc (FR) | `IRAF` | **Validé émulateur (shiny) · Testé VM** | *À renseigner (melonDS + PKHeX)* | VM Thumb-1 `CalcPID` (genre + talent + locks) | Non | Shiny-locks conservés par défaut (option décochée) |
| **G5** | Pokémon Blanc 2 / Noir 2 (FR) | `IRDF` | **Vérifié binaire** | *À renseigner via `validate:all`* | BLZ *in-place* + `CalcPID` identique à BW1 | Non | Session émulateur complète bienvenue |
| **G6** | Pokémon X | `0004000000055D00` | **Validé émulateur (`code.ips`)** | *À renseigner (Azahar/Citra)* | Décodeur ARM11 + `IsRareColor < 16` intact | Non | Fixe `R` tirages (remplace Charme Chroma / Masuda) |
| **G6** | Pokémon Rubis Oméga | `000400000011C400` | **Validé émulateur (`code.ips`)** | *À renseigner (Azahar/Citra)* | Décodeur ARM11 + export ZIP SD | Non | Vérifier correspondance `code.bin` v1.0 vs mise à jour |
| **G7** | Pokémon Soleil | `0004000000164800` | **Validé émulateur (`code.ips`)** | *À renseigner (Azahar/Citra)* | Décodeur ARM11 fallback G7 | Non | Mode `1/1` déconseillé sur Pokémon shiny-locked |
| **G8–G9** | Switch 1 (`exefs/main` NSO0) | LGPE / SwSh / BDSP / PLA / SV / PLZA | **Expérimental** | *Calibrage terrain en attente* | LZ4 property tests (120) + décodeur AArch64 | Non | Calibrage terrain en attente sur vrais dumps `exefs/main` |

---

## Précautions matériel réel & retour arrière
1. **Toujours sauvegarder ton fichier `.sav`** avant de tester une ROM patchée (flashcart, TWiLight Menu++, Luma3DS ou Atmosphère).
2. **Patchs 3DS (`code.ips`) & Switch (`<BUILD_ID>.ips`) :** appliqués uniquement en RAM par Luma3DS / Atmosphère / émulateur. Pour revenir au jeu d'origine, il suffit de **supprimer le fichier `.ips`**.
3. **Jeu en ligne / GTS / Pokémon HOME :** par prudence, évite d'utiliser un jeu patché ou randomisé en jeu en ligne compétitif.

---

## Contribuer une validation locale (sans jamais partager de ROM)
Exécute le script local sur ton propre dump personnel :
```bash
npm run validate:rom -- chemin/vers/ma_rom.gba 100
```
Le script calcule le **SHA-1 / SHA-256** localement, patche en mémoire, exécute le stub GBA dans la VM Thumb-1 et affiche une ligne Markdown prête à être ajoutée à cette matrice via Pull Request ou Issue.

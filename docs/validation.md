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

> **Note de transparence (validation `2026-12-09`) :** 11 dumps personnels non modifiés (G2 à G7) ont été vérifiés en lecture seule via `npm run validate:all` (`11/11 ✓`). Le stub GBA **v6** (sans `r9`, LCG inline en registres CPU + synchro post-VBlank unique `REG_VCOUNT ∈ [162..217]` pour éliminer `Method_2`/`Method_4` sans freeze ni softlock) est prouvé en VM Thumb-1 (`1 000` seeds bit-exactes + IVs `Method_1` + `80k` Monte-Carlo) et **validé en émulateur mGBA + PKHeX** sur **Pokémon Émeraude (FR)** (6/6 shinies en `1/1`, Starter Poussifeu + 5 sauvages) et **Pokémon Rouge Feu (FR)** (3/3 shinies en `1/1`, Starter Bulbizarre + Roucool + Rattata) — 100 % légaux, zéro freeze.

| Gén. | Jeu / Cible | Code / Title ID | Niveau actuel | SHA-1 (dump vérifié) · Date | Preuves automatisées (CI + batch local) | Matériel réel | Limites connues |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- |
| **G1** | Rouge / Bleu / Jaune | `.gb` | **Testé sur fixtures** | *En attente de dump local* | Randomiseur + checksum `0x014E` | Non | Pas de shiny en G1 (mode Randomiseur & QoL uniquement) |
| **G2** | Pokémon Cristal (FR) | `PM_CRYSTAL` | **Validé émulateur (shiny v1–v3) · Vérifié binaire + IPS** | `C055992B16B7399C687647725CDD1F4F13A2F75C` · `2026-12-09` | VM SM83 + MC 40k (`±3,5σ`) + patch 7 hunks + IPS OK | Non | Sauvages herbes (47 o) & eau (9 o) ; cannes non randomisées |
| **G2** | Pokémon Or / Argent | `.gbc` | **Testé VM** | *En attente de dump local* | VM SM83 + checksum `0x014E` | Non | Même signature `Random`/`BattleRandom` que Cristal |
| **G3** | Pokémon Émeraude (FR) | `BPEF` | **Validé émulateur mGBA + PKHeX ✓ (stub v6, 6/6 `Method_1` sans freeze) · Testé VM + IPS** | `CA666651374D89CA439007BED54D839EB7BD14D0` · `2026-12-09` | VM Thumb-1 sur dump réel (`hook=0x67c74`, 75 513 instr.) + IVs `Method_1` + 80k MC + IPS OK | Non | Synchro / Joli Sourire peuvent être écrasés lors d'une relance `CreateBoxMon` |
| **G3** | Pokémon Rouge Feu (FR) | `BPRF` | **Validé émulateur mGBA + PKHeX ✓ (stub v6, 3/3 `Method_1` sans freeze) · Testé VM + IPS** | `FC663907256F06A3A09E2D6B967BC9AF4919F111` · `2026-12-09` | VM Thumb-1 sur dump réel (`hook=0x3da54`, 75 513 instr.) + IPS OK | Non | Synchro / Joli Sourire peuvent être écrasés lors d'une relance `CreateBoxMon` |
| **G3** | R/S, VF (autres langues) | `AXV`/`AXP`/`BPG` | **Testé VM** | *En attente de dump local* | VM Thumb-1 + IPS/BPS property tests | Non | Vérifier la révision en émulateur avant un long run |
| **G3** | ROM hacks CFRU / `pokeemerald` | `gba-cfru` / `gba-pokeemerald` | **Expérimental (fail-closed)** | *Variable selon hack* | VM Thumb-1 (GCC `rBase=r3`) + refus fail-closed | Non | Refus automatique si l'allocation de registres GCC est incompatible |
| **G4** | Pokémon Platine (FR) | `CPUF` | **Validé émulateur (shiny) · Vérifié binaire + VM** | `41EA92F794560E347CD9509F5EC9E9D479A4BBF1` · `2026-12-09` | VM Thumb-1 + `gen4-official` (3 hunks) sur dump réel | Non | `arm9.bin` non compressé ; streaming NDS + NARC |
| **G4** | Pokémon SoulSilver (FR) | `IPGF` | **Validé émulateur (shiny BLZ) · Vérifié binaire** | `BA78F6FFF3FC1E32AFF8FCC4707A2DA1EC996F7C` · `2026-12-09` | BLZ *in-place* (100 property tests) + `gen4-official` (3 hunks) | Non | Recompression BLZ vérifiée par simulation RAM unique |
| **G5** | Pokémon Blanc (FR) | `IRAF` | **Validé émulateur (shiny) · Vérifié binaire + VM** | `28F075915DD445CBFD902F1E1A94D5048B03A095` · `2026-12-09` | VM Thumb-1 `CalcPID` + `gen5-official` (3 hunks) sur dump réel | Non | Shiny-locks conservés par défaut (option décochée) |
| **G5** | Pokémon Blanc 2 (FR) | `IRDF` | **Validé émulateur + PKHeX ✓ (3/3 légaux, zéro lag, BLZ *in-place*)** | `C228793D63CF43EDCA3285F42A6F91ABAEC90247` · `2026-12-09` | BLZ *in-place* + `gen5-official` (3 hunks) sur dump réel 512 Mo | Non | Shiny-locks conservés par défaut (option décochée) |
| **G5** | Pokémon Boundless Black 2 v1.0.9 FR (Hack) | `IMWE` | **Vérifié binaire (1/8192→1/32, 1/1 garanti BLZ + Randomizer 4/4)** | `1D3FC3A7885CDFC22AC374FF48B6F04421360D5F` · `2026-12-09` | Plugin `nds-boundless-bw2` (3 compteurs + 3× `nop` BLZ *in-place* + repatch) | Non | Taux intermédiaires `1/2..1/31` non encodables en `imm8` (utiliser `1/32` ou `1/1`) |
| **G6** | Pokémon X (USA Multi) | `0004000000055D00` | **Validé émulateur (`code.ips`) · Vérifié binaire** | `20B7278F10A32AB440B4DFF1D382A1401590ACEB` · `2026-12-09` | Streaming `.3ds` ExeFS + BLZ + 2 sites (`code.ips` = 26 o) | Non | Fixe `R` tirages (remplace Charme Chroma / Masuda) |
| **G6** | Pokémon Rubis Oméga (USA Multi Rev 2) | `000400000011C400` | **Validé émulateur (`code.ips`) · Vérifié binaire** | `D8F31E313BBE2503A0D02C3CF5E5AD37AFE8505E` · `2026-12-09` | Streaming `.3ds` ExeFS + BLZ + 2 sites (`code.ips` = 26 o) | Non | Vérifier correspondance `code.bin` v1.0 vs mise à jour |
| **G7** | Pokémon Soleil (USA Multi) | `0004000000164800` | **Validé émulateur (`code.ips`) · Vérifié binaire** | `EE95C40E484C4AD51FEE190ABE11A5B6B55365E0` · `2026-12-09` | Streaming `.3ds` ExeFS + 2 sites (`code.ips` = 26 o) | Non | Mode `1/1` déconseillé sur Pokémon shiny-locked |
| **G7** | Pokémon Ultra-Lune (USA Multi) | `00040000001B5100` | **Vérifié binaire (`code.ips`)** | `F974B991347C2FAE5836A88A82C7FCBB9AAC9E80` · `2026-12-09` | Streaming `.3ds` ExeFS + 2 sites (`code.ips` = 26 o) | Non | Session émulateur complète bienvenue |
| **G9** | Pokémon Légendes : Z-A (Switch 1, `exefs/main`) | `PLZA` (`exefs/main`) | **Validé émulateur (`<BUILD_ID>.ips`)** | *Dump personnel* · `2026-12-18` | LZ4 + scanner AArch64 `IsRareColor < 16` + IPS32 | Non | Utiliser le `exefs/main` de la mise à jour active ; générateurs spéciaux (spawns fixes/cadeaux) non testés exhaustivement |
| **G8–G9** | Switch 1 (`exefs/main` NSO0, jamais `.nsp`/`.xci`) | LGPE / SwSh / BDSP / PLA / SV | **Expérimental** *(PLA & SwSh calibrés en code)* | *Calibrage terrain en cours* | LZ4 property tests (120) + décodeur AArch64 | Non | Calibrage terrain sur vrais dumps `exefs/main` extraits de l'ExeFS |

---

## Précautions matériel réel & retour arrière
1. **Toujours sauvegarder ton fichier `.sav`** avant de tester une ROM patchée (flashcart, TWiLight Menu++, Luma3DS ou Atmosphère).
2. **Patchs 3DS (`code.ips`) & Switch (`<BUILD_ID>.ips`) :** appliqués uniquement en RAM par Luma3DS / Atmosphère / émulateur. Pour revenir au jeu d'origine, il suffit de **supprimer le fichier `.ips`**.
3. **Jeu en ligne / GTS / Pokémon HOME :** par prudence, évite d'utiliser un jeu patché ou randomisé en jeu en ligne compétitif.

---

## Contribuer une validation locale (sans jamais partager de ROM)
Exécute les scripts locaux sur tes propres dumps personnels (lecture seule, aucun upload) :
```bash
npm run validate:rom -- chemin/vers/ma_rom.gba 100   # Validation unitaire (SHA-1/SHA-256 + VM Thumb-1)
npm run validate:all -- chemin/vers/dossier_roms     # Validation batch lecture seule (G2 → G7, streaming .3ds)
```
Le script calcule le **SHA-1 / SHA-256** localement, patche en mémoire, exécute le stub dans la VM et affiche une ligne Markdown prête à être ajoutée à cette matrice via Pull Request ou Issue. Pour un dump **Switch 1 (`exefs/main`)** non reconnu, utilise le bouton **« Copier le rapport anonyme »** dans ShinyForge et ouvre une issue via le formulaire `ROM non reconnue / Compatibilité`.

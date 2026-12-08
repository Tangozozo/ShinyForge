# ShinyForge — Roadmap Complète & Plan d'Action Unifié (v1.0 → v3.0)

> **État actuel (v2.0 — Phases 0 → 10 complètes : G2 → G9, P0 Sécurité, Plugins ROM Hacks, `.bps`, Web Worker, Switch 1, Légalité PKHeX & Smoke Tests UI) :**
> - **G2 GBC** (Or / Argent / Cristal + toggles par source) — Validé émulateur *(Cristal FR)*
> - **G3 GBA** (R/S/É / RF/VF + plugins CFRU / `pokeemerald`-decomp + `.bps` > 16 Mo) — Validé émulateur *(Émeraude FR)*
> - **G4 NDS** (DPPl / HGSS + overlays Y9/FAT + plugin Drayano) — Validé émulateur *(Platine FR, SoulSilver FR)*
> - **G5 NDS** (N/B / N2/B2 + *Boundless Black 2* en plugin + levée optionnelle shiny-locks) — Validé émulateur *(Blanc FR)* · vérifié *(Blanc 2 / Noir 2)*
> - **G6–G7 3DS** (X/Y / ROSA / S/L / US/UL → `code.ips` + toggles + shiny-locks + Guide Luma3DS) — Validé émulateur *(Pokémon X, ROSA, Soleil)*
> - **G8–G9 Switch 1** (`exefs/main` NSO0 + LZ4 + ARM64 → `<BUILD_ID>.ips` IPS32 / `.pchtxt` + Guide Switch) — Implémenté (tests unitaires verts ; calibrage sur vrais `exefs/main` en attente)
> - **Qualité actuelle :** 28/28 tests (`tests/patcher.test.ts` + `tests/smoke.test.ts`, VM Thumb-1 + simulateurs RNG Méthode 1 / XORoshiro128+), build TypeScript strict + Vite ES2022 + Web Worker zero-copy, 0 dépendance runtime, WCAG 2.2, CI moindre privilège, dossier technique ([`docs/journal_technique.md`](journal_technique.md)).
> - **Suite terrain :** calibrage sur vrais binaires Switch (`exefs/main`, dont BDSP Unity IL2CPP) et ROM hacks communautaires.

---

## Synthèse des priorités (Audits Sécurité/Binaire + Produit/UX fusionnés)

Les actions sont classées par **urgence réelle** : d'abord ce qui protège l'utilisateur et les ROMs avant toute exposition publique (**P0**), puis la mise en ligne, la fiabilité UX et la couverture officielle (**P1**), puis l'écosystème plugins et la performance (**P2**), et enfin l'extension Switch 1 et la preuve formelle PKHeX (**P3**).

---

## P0 — Durcissement Sécurité, Robustesse Binaire & Garde-fous *(Avant déploiement public)*

| # | Domaine | Problème / Besoin | Livrable concret |
| :-: | :--- | :--- | :--- |
| **0.1** | **AppSec / XSS** | `romMeta.innerHTML` et `romWarnings.innerHTML` interpolent des chaînes ASCII issues des en-têtes ROM (`0x20..0x7E`, dont `< > " '`) | Remplacer tous les `innerHTML` dans `src/main.ts` par des nœuds DOM (`textContent`) ou un `escapeHtml()` systématique (y compris inspecteur ASM/Diff) |
| **0.2** | **Codec BLZ** | Risque de *Decompression Bomb* (`incLen` 32-bit jusqu'à 4 Go), lectures/écritures OOB silencieuses (`inPos < start`, `refPos >= out.length`), underflow `incLen < 0` si bloc incompressible | Borner `comp.length + incLen <= maxOutBytes` (16 Mo NDS / 32 Mo 3DS), valider `inPos`, `outPos`, `refPos`, vérifier `outPos === start` en fin de flux et rejeter `totalLen > dec.length` dans `blzCompress` |
| **0.3** | **NDS / Faux positif** | `Pattern 3` (`?? 25 f6 e7`, 3 octets) est testé *avant* les hooks officiels G4/G5 (risque de corruption d'une ROM vanilla) + `getSubOff` non borné dans `findGen4SaveDataInfo` | Exiger ≥ 8–12 octets de contexte sur Pattern 3 (ou le conditionner à Pattern 1/2) et vérifier `getSubOff <= arm9Dec.length` |
| **0.4** | **IPS & Export NDS** | `EOF` (`0x454F46`) non vérifié sur les chunks découpés, pas de contrôle `off + len <= 0xFFFFFF`, risque d'insertion si hunks NDS se chevauchent, `URL.revokeObjectURL` synchrone | Vérifier `off < 0 || off + len > 0xFFFFFF` et `recOff === 0x454F46` dans la boucle de `src/core/ips.ts` ; lever une erreur sur chevauchement dans `buildStreamingNdsBlob` ; différer `URL.revokeObjectURL` (`setTimeout` 60 s) |
| **0.5** | **Confidentialité & CSP** | Google Fonts externe dans `index.html` (requête réseau tierce contraire au « 100 % local ») et absence de CSP | Auto-héberger IBM Plex (ou polices système), ajouter une CSP stricte (`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'`), mettre à jour Vite `6.x` |
| **0.6** | **Garde-fous d'entrée** | `file.arrayBuffer()` sans limite de taille sur `.bin`/extensions inconnues ; tranche fixe 64 Ko pour `.3ds` ; `codeSizeInFile` non borné | Contrôler `file.size` avant lecture complète (≤ 32 Mo GBC/GBA, ≤ 16 Mo `code.bin`), parser `.3ds` en 2 tranches dynamiques (NCSD → NCCH → ExHeader/ExeFS) et valider `codeOffset + codeSize <= fileSize` |

---

## P1 — Déploiement Public, UX à Fort Impact & Couverture Officielle 100 %

### Phase 5 — Déploiement, CI & Finitions UX (Fort impact / Faible friction)
- **CI & GitHub Pages / Vercel** : workflow GitHub Actions (`node --test` + `tsc --noEmit && vite build`), déploiement live (`base: './'` ou `'/ShinyForge/'`), en-têtes sécurité (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), badge démo + captures sombre/clair dans `README.md`.
- **Résumé « Avant / Après » & Guide d'installation par émulateur** : afficher SHA-256 tronqué d'entrée/sortie, nombre d'octets modifiés, et panneau dépliable contextuel selon la cible détectée (*mGBA / SameBoy*, *melonDS / DeSmuME*, *Azahar / Citra / Luma3DS* avec chemin exact `load/mods/<TITLE_ID>/code.ips` et avertissement sur les mises à jour `v1.1–v1.5` de `code.bin`).
- **Contrôle du taux affiné & transparence** :
  - Presets rapides (`1/8192`, `1/4096`, `1/512`, `1/100`, `1/50`, `1/1` test) + affichage de la **moyenne de rencontres** et du **taux réel encodé** (corriger l'affichage 3DS pour refléter `res.encodedRolls` et non `plan.totalRolls`).
  - Avertissement clair en mode `1/1` (latence GBA possible et risque de softlock sur Pokémon shiny-locked tant que non vérifié).
  - Débounce 200 ms sur `#denom-input` et persistance `localStorage` des préférences (thème, dernier taux/presets).
- **Correctifs ciblés cœur G2/G5** : corriger la collision de stubs GBC par banque (curseur par banque + `randomCpuAddr` dans `stubKey`), durcir l'heuristique de titre GBC (`title.includes('OR')`), assouplir le scan `-0xB0` en fenêtre bornée dans `findGen5OfficialHook`.

### Phase 6 — Validation 100 % Officielle (G3 RS/FRLG, G4 DP, G6 ROSA, G7 S/L & US/UL)
- **3DS G6/G7** : valider en émulateur **ROSA**, **Soleil/Lune** et **Ultra-Soleil/Ultra-Lune** (`IsRareColor` fallback dynamique sans `-20` figé, `CoreData::Setup`, `CreateEgg`, et vérification du flux `rareType == NO_RARE` en mode `1/1` contre tout softlock). Supporter l'auto-détection BLZ sur `code.bin` autonome.
- **GBA G3 & NDS G4** : vérifier les registres/offsets de `CreateBoxMon` sur **Rubis/Saphir** et **Rouge Feu/Vert Feuille** (vs Émeraude), ainsi que `SaveData_Ptr` / `TrainerInfo[+0x10]` sur **Diamant/Perle** (EUR/USA/JPN).
- **Suite de tests négatifs & fuzzing** (`tests/patcher.test.ts`) : bombe BLZ (`incLen = 0xFFFFFFFF`), BLZ tronqué/OOB, IPS `EOF` sur chunk 2 et `> 16 Mo`, en-têtes ROM contenant du HTML (`<svg/onload=...>`), détection de chevauchement de hunks.

---

## P2 — Écosystème Plugins ROM Hacks, Performance & Workflow Avancé

### Phase 7 — Architecture Plugins ROM Hacks par Signature (`src/core/plugins/`)
- **Format déclaratif de plugins** (`RomPatchPlugin` : métadonnées, patterns d'octets avec masques wildcard `??`, priorité, détection d'idempotence « déjà patché » et vérification de code cave libre).
- **Cibles prioritaires** : migration de *Boundless Black 2* en plugin, puis **CFRU** (*Pokémon Unbound*, *Radical Red*), **`pokeemerald`-decomp**, **Renegade Platinum / Sacred Gold**, **Blaze Black 2 / Volt White 2**.
- **Support Overlays NDS (table Y9 / FAT)** via `File.slice()` pour les hacks et mécaniques résidant hors `arm9.bin`.
- **Diagnostic anonyme sur ROM non reconnue** : afficher quelles signatures ont matché/échoué (PRNG, CheckShiny, Hook, FreeSpace) et proposer un bouton « Copier le rapport technique anonyme » (en-tête, taille, SHA-256, plateforme — zéro donnée de sauvegarde) pour ouvrir une issue GitHub.

### Phase 8 — Web Worker, Export `.bps` & Granularité des Rencontres
- **Web Worker** (`src/workers/patch.worker.ts`) : déporter la décompression/recompression BLZ (avec *lazy matching* léger pour gagner 1–3 % de compression), le scan de signatures et le calcul SHA-256 hors du thread UI (0 ms de freeze).
- **Export `.bps` (Beat Patch System)** (`src/core/bps.ts`) : lever la limite 16 Mo du format `.ips` pour les hacks GBA 32 Mo (CFRU/Unbound) et les ROMs NDS.
- **Granularité par source de rencontre (uniquement là où les hooks sont distincts et sains)** :
  - G2 GBC : toggles indépendants *Sauvages* (`BattleRandom`) / *Starters & Dons* (`Random`) / *Œufs* (`InitEgg`).
  - G6–G7 3DS : toggles indépendants *Rencontres & Fixes* (`CoreData::Setup`) / *Œufs* (`CreateEgg`).
  - Mode « Vérification seule » (inspecter une ROM ou un patch déjà appliqué sans regénérer d'export).

---

## P3 — Extension Switch 1 (G8–G9) & Validation Légalité PKHeX

### Phase 9 — G8 & G9 Nintendo Switch 1 (dont *Légendes*)
- Parser **NSO** (`exefs/main`, ~20–60 Mo, décompression LZ4 client-side, extraction du Build ID) sans jamais manipuler de `.xci`/`.nsp` ni `prod.keys`.
- Scanner ARM64 (AArch64) des boucles de relances PID (`1/4096`, seuil `< 16` intact) → export **`<BUILD_ID>.ips` (IPS32)** et **`.pchtxt`** pour Atmosphère / Ryujinx / Eden (*LGPE*, *SwSh*, *BDSP*, *Légendes : Arceus*, *SV*, *Légendes : Z-A*).

### Phase 10 — Audit Légalité PKHeX & Préservation RNG
- Valider systématiquement les Pokémon générés (G2 → G9) dans **PKHeX** (corrélation PID/IV Méthode 1 en G3/G4, impact Synchro / Joli Sourire / Pierre Stase, œufs G5–G7, XORoshiro128+ Switch).
- Documenter ou préserver la nature (`pid % 25`) sur les hooks G3/G4 où l'appelant impose une contrainte de nature.

---

## v3.0 — Randomiseur & QoL 100 % Navigateur (G1 → G5)

> **Vision produit :** proposer une alternative 100 % navigateur (zéro Java, zéro installation, zéro upload) aux randomiseurs desktop (*Universal Pokémon Randomizer ZX / FVX*), composable avec le patcher taux shiny légal de ShinyForge.
>
> **UX retenue — Presets 1-clic + Contrôle libre :**
> - **4 presets** qui pré-remplissent les cases : **Désactivé** *(shiny légal uniquement)*, **QoL Pur** *(évolutions par échange supprimées uniquement)*, **Nuzlocke Équilibré** *(starters 3 stades, sauvages & dresseurs BST ±15 %, sans légendaires, évolutions par échange supprimées)*, **Chaos** *(starters, sauvages, dresseurs & talents aléatoires, filtre anti-Garde Mystik / Absentéisme)*.
> - **Contrôle libre** : chaque option reste modifiable individuellement (bascule automatique en mode **Perso**), avec **seed reproductible** (partageable en SoulLink / Versus) et export **Spoiler Log `.txt`**.
> - **Séparation légalité claire :** avertissement explicite que toute randomisation sort de la légalité PKHeX tout en restant 100 % stable en émulateur et sur console.

### Lot R1 — Socle Randomizer & G3 GBA (R/S/É, RF/VF) *(Implémenté · v3.0-alpha)*
- **Moteur agnostique (`src/core/randomizer/`) :**
  - `rng.ts` : PRNG déterministe par seed (chaîne ou entier).
  - `engine.ts` : règles métier (filtre BST ±15 %, filtre 3 stades d'évolution, exclusion légendaires, suppression évolutions par échange, filtre talents bannis, génération du **Spoiler Log `.txt`**).
- **Adaptateur G3 GBA par signature multi-langues (`src/core/randomizer/gba.ts`) :**
  - Localisation automatique sans `.ini` par signature (`gBaseStats` via Bulbizarre, `gEvolutionTable`, `gWildMonHeaders`, `gTrainers`, starters) — compatible FR/EN/DE/ES/IT/JP.
  - **QoL :** suppression des évolutions par échange / impossibles (niveau 37 / pierre), taux de capture minimum (optionnel).
  - **Randomisation :** Starters (aléatoire / 3 stades / choix libre), Sauvages (aléatoire / 1-pour-1 par zone / BST similaire / sans légendaires), Dresseurs (aléatoire / BST similaire / boost niveau), Talents (filtre anti-casés).
- **UI & Pipeline composable :** onglet/panneau Randomiseur avec 4 presets + contrôles détaillés ; application Randomizer puis patch Shiny dans le même flux d'export (`.gba` / `.ips` / `.bps`).

### Lot R2 — G1 Game Boy (Rouge / Bleu / Jaune) & G2 GBC (Or / Argent / Cristal) *(Implémenté · v3.0-beta)*
- **G1 Game Boy (`.gb`, 1 Mo) :**
  - Détection dédiée (*Rouge*, *Bleu*, *Jaune*) → bascule automatique en **mode Randomiseur & QoL seul** *(les shiny n'apparaissant qu'en G2)*, réutilisation du checksum global `0x014E`.
  - Table de correspondance **ID interne G1 ↔ Pokédex National (1–151)** pour éviter tout *MissingNo.*
  - **Évolutions par échange** (`EV_TRADE = 3` → niveau 37 : Kadabra, Machopeur, Gravalanch, Spectrum), **Starters**, **Sauvages** (herbes/eau), **Dresseurs** (in-place sans décalage de pointeurs).
- **G2 GBC (`.gbc`, Or / Argent / Cristal) :**
  - **Évolutions par échange** (dont objets tenus : Cizayox, Steelix, Roigada, Hyporoi, Porygon2), **Starters**, **Sauvages**, **Dresseurs**, cumulable avec le patch taux shiny G2.

### Lot R3 — G4 & G5 NDS en Streaming (`src/core/nds/narc.ts`) *(Implémenté · v3.0-rc1)*
- Parser **NitroFS FNT + FAT + NARC** via `File.slice()` (zéro chargement complet des ROMs de 128–512 Mo), ne lisant et ne réécrivant que les archives ciblées (`personal.narc`, `evo.narc`, `encdata.narc`, `trdata.narc`, `trpoke.narc` — chemins identiques dans toutes les langues).
- **Évolutions par échange**, **Sauvages**, **Dresseurs** et **Starters** sur Platine, HGSS, Noir/Blanc et Noir 2/Blanc 2, combinés à l'export streaming `buildStreamingNdsBlob`.

### Lot R4 — Mode Avancé / IronMON & Finitions *(Implémenté · v3.0)*
- Randomisation avancée : **Stats de base** (mélangées / aléatoires), **Types**, **Évolutions aléatoires**, **Movesets & CTs** (biais STAB), **Légendaires fixes**, **Thème de type par Champion d'Arène** et **Rival conserve son starter**.
- Presets supplémentaires (*Kaizo IronMON*) et compatibilité élargie ROM hacks.

---

## Hors Périmètre Volontaire (Ce qu'on évite)
- **Décryptage `.3ds`/`.cia`/`.xci`/`.nsp` côté navigateur** : hors périmètre légal et technique (clés propriétaires) ; on reste sur ROMs décryptées ou binaires extraits (`code.bin` / `exefs/main`).
- **Randomisation RomFS 3DS (GARC 1,5–3,5 Go) et Switch (`.gfpak` / FlatBuffers 8–16 Go)** : trop lourd et fragile côté navigateur ; sur 3DS et Switch, ShinyForge reste concentré sur les patchs ExeFS légers (`code.ips`, `<BUILD_ID>.ips` / `.pchtxt`).
- **Patchs visuels (`< 8` / `< 16` modifiés)** : exclus définitivement — ShinyForge garantit 100 % de vrais shiny légaux.
- **Sprites/palettes custom & réécriture de textes multi-langues** : écartés en v3.0 (fort risque de softlock selon la langue de la ROM).
- **Granularité artificielle en G3/G4/G5** : en G3 (`CreateBoxMon`), G4 (`BoxPokemon_InitWith`) et G5 (`CalcPID`), un point central unique traite la majorité des sources ; ne pas multiplier des hooks fragiles là où un seul hook propre suffit.

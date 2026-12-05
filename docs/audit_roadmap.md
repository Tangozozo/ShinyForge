# Audit Technique & Roadmap Complète (G2 → 3DS) — Pokémon Shiny Rate Patcher

> [!IMPORTANT]
> **Règle d'or du projet : 100 % vrais shiny légaux uniquement (aucun shiny visuel).**
> On **exclut totalement** les patchs qui modifient le seuil de vérification (`< 8` en G3–G5, `< 16` en G6–G7).
> Sur **toutes** les générations, le patch agit uniquement sur la **génération** (DVs en G2, relances PID en G3–G7) pour produire des Pokémon **100 % légitimes**, compatibles sauvegardes vanilla, PKHeX et transferts.

> [!TIP]
> **Plateforme recommandée : Web App 100 % client-side (sans backend).**
> Traitement intégralement local dans le navigateur (`File` → `Uint8Array` → `Blob`) : testable en un clic par un recruteur, zéro installation, zéro serveur, zéro risque légal.

---

## 1. Site Web vs Logiciel Desktop

| Critère | Web App 100 % Client-Side *(Recommandé)* | Logiciel Desktop (Tauri / Electron / Python) |
| :--- | :--- | :--- |
| **Impact portfolio** | **Excellent** — lien cliquable, démo immédiate | Moyen — peu de recruteurs installent un `.exe` |
| **Confidentialité / Légal** | **100 % local** (RAM navigateur) | 100 % local |
| **GBC (2 Mo) & GBA (16–32 Mo)** | Instantané (< 50 ms) | Instantané |
| **NDS (128–512 Mo)** | Fluide via **Web Worker** + `File.slice()` | Très rapide |
| **3DS (1,7–3,6 Go)** | **Via `code.bin` (~5 Mo) ou `File.slice()` → export `code.ips` (Luma3DS / Azahar / Citra)** | Peut aussi manipuler `.3ds`/`.cia` complets |

**Verdict :** Une **Web App statique** couvre **toute la chronologie G2 → 3DS** proprement, à condition d'utiliser `File.slice()` pour la NDS/3DS et l'export **`code.ips` (LayeredFS)** sur 3DS au lieu de réécrire 3,5 Go de ROM en RAM.

---

## 2. Analyse Technique par Génération (Vrais Shiny Uniquement)

| Gén. | Console & Jeux | Taille | CPU / Format | Mécanisme Shiny Vanilla | Méthode de Patch 100 % Légale | Point d'Attention Critique |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **G2** | **GBC** — Or, Argent, Cristal | 1–2 Mo | SM83 (banques 16 Ko) | DVs (`Def/Spe/Spc=10`, `Atk` bit 1 = 1) → `1/8192` | Hook dans génération DVs : tirage `1/K` → génération directe de DVs shiny légaux | Recalcul obligatoire du **checksum global** (`0x014E..0x014F`) |
| **G3** | **GBA** — Rubis, Saphir, Émeraude, RF, VF | 16–32 Mo | ARM7TDMI (Thumb 16-bit) | `(TID^SID^PID_lo^PID_hi) < 8` → `1/8192` | Injection routine Thumb en espace libre (`0xFF`) : **boucle de `N` relances PID** | Préserver contraintes PID (nature = `PID % 25`, genre, lettre Zarbi) |
| **G4** | **NDS** — Diamant, Perle, Platine, HG, SS | 64–128 Mo | ARM9 (Thumb/ARM, NitroFS) | `(TID^SID^PID_lo^PID_hi) < 8` → `1/8192` | Hook de **relances PID** dans `arm9.bin` / overlay de génération (BLZ) | Gestion compression **BLZ** + offsets différents entre DP, Platine et HGSS |
| **G5** | **NDS** — Noir, Blanc, Noir 2, Blanc 2 | 256–512 Mo | ARM9 (Thumb/ARM, NitroFS) | `(TID^SID^PID_lo^PID_hi) < 8` → `1/8192` | Hook de **relances PID** dans `arm9.bin` (BLZ) — ou patch des compteurs de relances existants sur hacks | Lecture ciblée (`File.slice`) d'`arm9.bin` pour éviter de charger 512 Mo en double |
| **G6** | **3DS** — X, Y, Rubis Oméga, Saphir Alpha | 1,7–2 Go (`code.bin` ~4 Mo) | ARM11 (ARM 32-bit, ExeFS BLZ) | `(TID^SID^PID_lo^PID_hi) < 16` → `1/4096` | Patch du compteur de **relances PID** dans `code.bin` → export **`code.ips`** | Ne jamais rebuilder le `.3ds`/`.cia` en navigateur ; viser **Luma3DS / Citra / Azahar** (`code.ips`) |
| **G7** | **3DS** — Soleil, Lune, US, UL | 3–3,6 Go (`code.bin` ~5 Mo) | ARM11 (ARM 32-bit, ExeFS BLZ) | `(TID^SID^PID_lo^PID_hi) < 16` → `1/4096` | Identique G6 : patch des relances PID dans `code.bin` → export **`code.ips`** | Deux builds distincts (S/L vs US/UL) + détection de version de mise à jour (`v1.0`/`v1.2`) |

### Mathématiques des relances PID (G3 → G7)
Pour un taux cible $p = \frac{1}{K}$ avec probabilité vanilla $p_0$ (`1/8192` en G3–G5, `1/4096` en G6–G7), le nombre total de tirages $R = N + 1$ vaut :
$$R = \text{round}\left(\frac{\ln(1 - p)}{\ln(1 - p_0)}\right)$$
- **G3–G5 (`1/8192`)** : `1/512` → 16 tirages (`N=15`) · `1/100` → 82 tirages (`N=81`) · `1/50` → 165 tirages (`N=164`).
- **G6–G7 (`1/4096`)** : `1/512` → 8 tirages (`N=7`) · `1/100` → 41 tirages (`N=40`) · `1/50` → 83 tirages (`N=82`).

---

## 3. Jeux Officiels vs ROM Hacks

- **Priorité 1 — Jeux Officiels** :
  - Identification fiable par en-tête (`Game Code` / `Title ID` + révision).
  - Double sécurité : **profils d'offsets vérifiés** (avec assertion sur les octets attendus) + **scanner de signatures ASM** pour supporter automatiquement toutes les langues (`FR`, `US`, `DE`, `ES`, `IT`, `JP`) et révisions.
- **Priorité 2 — ROM Hacks** :
  - Architecture à **plugins de détection** séparés du cœur :
    - *G2 :* hacks basés sur `pokecrystal` / `pokegold` (Crystal Clear, Polished Crystal…).
    - *G3 :* hacks binaires vanilla-based + détecteurs dédiés CFRU/DPE et `pokeemerald`-decomp.
    - *G4/G5 :* détecteurs de sections custom/autoload (ex. **Boundless Black 2**, Renegade Platinum, Blaze Black 2).
    - *G6/G7 :* compatibilité directe avec les hacks RomFS (Rutile Ruby, Photonic Sun…) tant que `code.bin` reste compatible, ou détection de hooks custom.

---

## 4. Architecture Cible

```mermaid
flowchart LR
    A["Drop ROM (.gbc / .gba / .nds / code.bin / .3ds)"] --> B["Format & Header Parser (File.slice)"]
    B --> C{"Détecteur"}
    C -->|"1. Officiel connu"| D["Profil vérifié (G2 → G7)"]
    C -->|"2. Autre langue / révision"| E["Scanner de signatures ASM"]
    C -->|"3. ROM Hack connu"| F["Plugin Framework"]
    D --> G["Moteur de Patch Légal (DVs / Relances PID)"]
    E --> G
    F --> G
    G --> H["Vérificateur (Diff + Checksum / BLZ Round-Trip)"]
    H --> I["Hex & ASM Diff Viewer + Export (ROM ou .ips)"]
```

### Ce qui fera la différence sur ton portfolio
1. **Hex & ASM Diff Viewer** : affiche les octets avant/après, les instructions assembleur injectées et la probabilité exacte calculée.
2. **Mode « Démo sans ROM »** : ROMs synthétiques minimales en mémoire (G2/G3/NDS) pour permettre à un recruteur de tout tester sans posséder de ROM.
3. **Export double** : ROM patchée (G2–G5) **et** patch léger `.ips` (légalement partageable, obligatoire pour 3DS Luma3DS/Azahar).
4. **Tests unitaires automatisés** sur chaque moteur (parsers, checksum GBC, codec BLZ, formules de relance, intégrité binaire).

---

## 5. Roadmap Complète (5 Phases)

| Phase | Générations & Cibles | Livrables Clés | Risque Principal & Mitigation |
| :--- | :--- | :--- | :--- |
| **Phase 1 — Socle + G3 Officiels (GBA)** | Rubis, Saphir, Émeraude, Rouge Feu, Vert Feuille (FR/US/EU/JP) | Architecture modulaire, parser GBA, injection Thumb de **relance PID légale** (taux libre), UI + Hex Diff + Mode Démo, tests unitaires | Préservation des contraintes PID (nature/genre) + espace libre variable selon langue → scanner d'espace libre `0xFF` + vérification avant écriture |
| **Phase 2 — G2 Officiels (GBC)** | Or, Argent, Cristal (FR/US/EU/JP) | Parser GBC, hook génération **DVs shiny légaux** (`1/K`), recalcul checksum global `0x014E`, tests unitaires | Décalages d'adresses entre langues → scanner de signatures SM83 + assertions |
| **Phase 3 — G4 & G5 Officiels (NDS)** | DPPl, HGSS, Noir/Blanc 1 & 2 | Web Worker, parser NitroFS (`File.slice`), codec **BLZ** en JS/TS, relances PID légales, vérification round-trip | Mémoire sur ROMs 512 Mo → ne charger en RAM que le header + `arm9.bin` (~600 Ko) et reconstruire en streaming |
| **Phase 4 — G6 & G7 Officiels (3DS)** | X/Y, ROSA, Soleil/Lune, US/UL | Parser `code.bin` (et lecture ExeFS `.3ds` décrypté), codec BLZ 3DS, patch relances PID, export **`code.ips` (Luma3DS / Azahar / Citra)** | Fichiers `.3ds` chiffrés ou mises à jour v1.2 → détecter le chiffrement proprement et guider l'utilisateur sur l'extraction `code.bin` |
| **Phase 5 — ROM Hacks & Polish Portfolio** | Hacks G2–G7 (dont **Boundless Black 2**, CFRU, decomp…) | Système de plugins de détection, export `.ips`/`.bps` universel, documentation technique + déploiement GitHub Pages / Vercel | Évolution des ROM hacks → détection par signature binaire, jamais par nom de fichier |

---

## 6. Deux choix à valider avant de lancer la Phase 1

1. **Stack technique :** **Vite + TypeScript** (très valorisant pour un portfolio, typage fort pour manipuler des buffers/offsets) ou **JS natif (ES Modules, zéro build)** ?
2. **Ordre de départ :** on démarre bien par la **Phase 1 (Socle + G3 GBA Officiels)** comme prévu ?

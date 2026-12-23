# ShinyForge — Feuille de Route (`ROADMAP.md`)

## Horizon court terme (v5.2 — Fiabilité & Intégrité)
1. **Intégrité cryptographique bout-en-bout (`BL-07`, `BL-09`)** :
   - Contrôle SHA-256 interne ExeFS (3DS) et NSO0 `.text` (Switch).
   - Affichage facultatif du SHA-256 source et cible dans l'inspecteur UI pour vérification indépendante.
2. **Qualité & CI (`BL-10`)** :
   - Inclure `scripts/` dans la vérification TypeScript CI (`tsconfig.scripts.json` ou `tsc --noEmit`) pour éviter toute régression CLI.
   - Ajouter un smoke test E2E navigateur (Web Worker réel + téléchargement) en CI.

## Horizon moyen terme (v5.3 — Architecture & Compatibilité)
3. **Modularisation progressive de `src/main.ts` (`BL-08`)** :
   - Extraire `src/ui/config-panel.ts` et `src/app/rom-loader.ts` derrière des interfaces typées.
   - Brancher `src/core/compat-db.ts` dans l'UI pour afficher le niveau de validation réel de chaque jeu directement lors du chargement.
4. **Calibrage terrain Switch 1 (`BL-11`)** :
   - Promouvoir `PLA`, `SwSh`, `SV`, `BDSP`, `LGPE` hors du statut `Expérimental` uniquement après validation documentée en émulateur sur dumps personnels.

## Horizon long terme (v6.0 — UX & Extensions prouvées)
5. **Undo/Redo UI (`BL-12`)** pour la configuration et les presets.
6. **Extensions randomiseur** (ex. `trdata` movesets cohérents, validation `encdata` HGSS) uniquement accompagnées de fixtures et tests de régression.

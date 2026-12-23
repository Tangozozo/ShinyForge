# ShinyForge — Benchmark Architectural (`ARCHITECTURAL_BENCHMARK.md`)

_Comparaison ciblée avec **HexManiacAdvance** (`haven1433/HexManiacAdvance`) et identification des idées réellement transférables à ShinyForge._

## 1. Comparaison synthétique

| Dimension | HexManiacAdvance (C# / .NET, Desktop) | ShinyForge (TypeScript / Vite, Navigateur 100 % local) |
|---|---|---|
| **Périmètre** | Éditeur hexadécimal structurel tout-en-un pour Pokémon G3 GBA (tables, scripts, cartes, sprites). | Patcher shiny légal multi-générations (G2 → G9) + randomiseur/QoL déterministe (G1 → G5). |
| **Modélisation binaire** | Métadonnées externes `.toml` décrivant chaque table, schéma et format par version de ROM. | Détection agnostique par signatures ASM/binaires (indépendante de la langue) + 4 plugins déclaratifs intégrés. |
| **Gestion des pointeurs** | Graphe complet de pointeurs ROM (`0x08xxxxxx`) permettant la réallocation/expansion sûre des tables. | Pas d'expansion de ROM (taille préservée) ; vérification ponctuelle `findRomPointerIntoRange` sur la zone `0xFF` libre GBA. |
| **Undo / Redo** | Historique transactionnel complet sur chaque champ/octet édité. | Non destructif par conception (export d'une nouvelle copie) + `revertPatchHunks()` déterministe sur hunks complets ; pas d'historique Undo/Redo UI. |
| **Validation** | Validation continue d'alignement, bornes de tables et pointeurs lors de l'édition. | `normalizeHunks` + `assertDifferentialPatch` + VMs Thumb-1 / SM83 + round-trip BLZ *in-place*. |
| **Extensibilité** | Fichiers `.toml` + scripts utilisateurs. | Plugins TypeScript statiques compilés (zéro exécution dynamique non fiable). |

## 2. Bonnes pratiques réutilisables retenues pour ShinyForge
1. **Validation systématique aux frontières (adopté)** : comme HMA rejette toute écriture hors bornes ou mal alignée avant mutation, ShinyForge applique désormais `validateGbaPluginData()`, `assertDifferentialPatch()` et le contrôle strict des FAT NARC / en-têtes NCCH / NSO0.
2. **Séparation métadonnées vs moteur (partiellement adopté)** : les signatures wildcard (`src/core/plugins/matcher.ts`) et les chemins NARC (`NDS_NARC_MAP`) isolent déjà la connaissance format du moteur. À étendre progressivement aux signatures Switch 1 (`src/core/nx/patcher.ts`) dès que plusieurs dumps réels seront calibrés.
3. **Rollback déterministe par hunks (adopté au niveau cœur)** : `revertPatchHunks()` dans `src/core/patch-validator.ts` fournit la brique transactionnelle minimale sans sur-ingénierie.

## 3. Ce qu'il ne faut PAS copier de HexManiacAdvance
- **Un graphe complet de pointeurs ROM dans le navigateur** : inutile tant que ShinyForge préserve la taille des ROMs et n'étend pas les tables (coût RAM/CPU disproportionné pour un outil web multi-consoles jusqu'à 3,6 Go sur 3DS).
- **Des fichiers `.toml` externes par révision** : la force de ShinyForge est la détection par signature ASM multi-langues (FR/EN/DE/ES/IT/JP) sans maintenir des dizaines de tables d'offsets figées.

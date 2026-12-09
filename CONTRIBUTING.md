# Contribuer à ShinyForge

Merci de ton intérêt pour **ShinyForge** !

## Prérequis
- **Node.js `>= 22.18`** (version recommandée dans `.nvmrc` : **Node 24** — le script de test exécute directement les fichiers `.ts` via le *type-stripping* natif de Node).
- Sous Windows PowerShell avec `ExecutionPolicy` stricte, utilise `npm.cmd` ou `node ./node_modules/...`.

## Commandes locales
```bash
npm ci                 # Installation reproductible (zéro dépendance runtime)
npm test               # Suite complète (unitaires, VM Thumb/SM83, property/fuzz, smoke)
npm run test:coverage  # Suite + rapport de couverture natif Node
npm run build          # tsc --noEmit + Vite production build
npm run validate:rom -- <chemin-rom> [taux]  # Validation locale d'un dump personnel (jamais committé)
```

## Règles impératives du projet
1. **Zéro ROM, zéro BIOS, zéro clé :** ne jamais inclure, uploader ou committer de binaire sous copyright. Utiliser uniquement des fixtures synthétiques en mémoire dans `tests/`.
2. **100 % client-side & sécurité :** zéro dépendance runtime dans `package.json`, zéro `innerHTML` / `outerHTML` / `insertAdjacentHTML` dans `src/`, CSP stricte (`connect-src 'none'`).
3. **Seuils shiny natifs intacts :** ne jamais modifier les seuils shiny natifs (`< 8` en G3–G5, `< 16` en G6–G9). Toute levée de shiny-lock reste optionnelle et décochée par défaut.
4. **Preuves machine :** toute modification d'un assembleur (`src/core/asm/`, `nds/patcher.ts`, `ctr/patcher.ts`, `nx/patcher.ts`) doit être couverte par les tests VM / décodeur (`tests/vm-stubs.test.ts`).

## Soumettre une Pull Request
1. Ouvre une branche dédiée depuis `main`.
2. Assure-toi que `npm test` et `npm run build` passent sans avertissement.
3. Mets à jour `CHANGELOG.md` et la documentation impactée (`README.md`, `docs/journal_technique.md`).

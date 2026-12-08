# ShinyForge — Règles de travail du projet

## Workflow après chaque gros changement
1. Vérifier avant tout commit :
   - `node --test tests/patcher.test.ts`
   - `node ./node_modules/typescript/bin/tsc --noEmit`
   - `node ./node_modules/vite/bin/vite.js build`
2. Mettre à jour la documentation technique (`README.md`, `docs/journal_technique.md`, `docs/audit_roadmap.md`) si l'architecture, les plateformes ou le nombre de tests ont changé.
3. Faire `git add -A`, `git commit` (message clair) et `git push` (vers une branche de feature + PR dès que la protection de branche `main` est activée sur GitHub, ou `origin main` tant que le dépôt est en flux direct).

## Commandes Windows (PowerShell 5.1)
- Ne pas exécuter `npm` ou `npx` directement (scripts `.ps1` bloqués par `ExecutionPolicy`).
- Utiliser `node --test`, `node ./node_modules/...`, `npm.cmd` ou `npx.cmd`.

## Invariants produit & sécurité
- **100 % client-side** : zéro dépendance runtime, zéro `innerHTML` (utiliser `textContent` / nœuds DOM), CSP stricte (`connect-src 'none'`).
- **Légalité native** : ne jamais modifier les seuils shiny (`< 8` en G3–G5, `< 16` en G6–G9). Toute levée de shiny-lock reste optionnelle et décochée par défaut avec avertissement PKHeX / HOME.

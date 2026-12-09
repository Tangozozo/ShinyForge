## Résumé
- 

## Vérifications obligatoires
- [ ] `npm test` (tous les tests unitaires, VM, property/fuzz et smoke passent)
- [ ] `npm run build` (`tsc --noEmit` + Vite build sans erreur)
- [ ] Zéro dépendance runtime ajoutée, zéro `innerHTML`, CSP stricte préservée
- [ ] Aucun seuil shiny natif modifié (`< 8` G3–G5, `< 16` G6–G9)
- [ ] Documentation mise à jour (`CHANGELOG.md`, `README.md`, `docs/journal_technique.md` si applicable)

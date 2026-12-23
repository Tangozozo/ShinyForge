# ShinyForge — Registre des Limites, Échecs & Non-Vérifiés (`IMPOSSIBLE.md`)

_Tout élément non prouvé, impossible avec les ressources actuelles ou partiellement opérationnel est recensé ici de manière transparente. Aucune limitation n'est masquée._

---

## IMP-01 — Validation terrain Switch 1 hors PLZA (`LGPE`, `SwSh`, `BDSP`, `PLA`, `SV`)
- **Date :** 2026-12-23
- **Fonctionnalité :** Patcher Shiny Switch 1 (`src/core/nx/patcher.ts`)
- **Catégorie :** Impossible avec les ressources actuelles / Expérimental
- **Objectif :** Démontrer la compatibilité réelle sur tous les jeux Pokémon Switch 1.
- **Contexte :** Aucune ROM commerciale ni dump `exefs/main` Switch n'est distribué dans le dépôt (règle légale absolue). Seul `PLZA` a été validé manuellement en émulateur par l'auteur (`2026-12-18`).
- **Résultat observé :** Les heuristiques AArch64 (`PLA` boucles LLVM, `SwSh` `Overworld8`/`CreateEgg`/Max Lair) passent sur fixtures synthétiques et décodeur statique, mais **ne sont pas prouvées** en émulateur ni par VM AArch64.
- **Cause confirmée :** Absence de dumps personnels autorisés de chaque mise à jour et absence d'émulateur AArch64 intégré en CI.
- **Solution alternative :** Rapport diagnostique anonyme (`buildNxDiagnostic`) + `scripts/validate-rom.ts` pour calibrage local communautaire sans partage de ROM.
- **Conditions pour nouvelle tentative :** Exécution locale sur dumps personnels légitimes (chaque titre + patch version) + confirmation en émulateur/console.

## IMP-02 — Exécution VM réelle des patchs 3DS (ARM11) et Switch 1 (AArch64)
- **Date :** 2026-12-23
- **Fonctionnalité :** Preuve d'exécution machine (`tests/vm-stubs.test.ts`)
- **Catégorie :** Limitation connue / Non implémenté
- **Objectif :** Prouver le comportement dynamique des octets patchés 3DS et Switch au même niveau que GBC (`Sm83Vm`) et GBA/NDS (`ThumbVm`).
- **Résultat observé :** `tests/vm-stubs.test.ts` effectue un **décodage statique** des mots ARM11 et AArch64 patchés, sans exécuter le flux de contrôle ni les appels RNG réels.
- **Cause confirmée :** Contrairement aux stubs autonomes G2–G5, les patchs 3DS/Switch modifient des compteurs de boucles dans le binaire natif du jeu (qui appelle des routines externes non présentes sans le binaire complet).
- **Conditions pour nouvelle tentative :** Mini-émulateur de boucle ciblée sur fixtures synthétiques représentatives ou validation émulateur documentée par titre.

## IMP-03 — Validation sur matériel réel (console / flashcart / CFW)
- **Date :** 2026-12-23
- **Fonctionnalité :** Toutes plateformes (G1 → G9)
- **Catégorie :** Impossible avec les ressources actuelles
- **Résultat observé :** 0 validation matériel réel enregistrée (toutes les validations réelles sont sur émulateurs + PKHeX).
- **Conditions pour nouvelle tentative :** Test manuel sur matériel d'origine (flashcart GB/GBA, TWiLight Menu++, Luma3DS, Atmosphère) avec backup `.sav`.

## IMP-04 — En-têtes HTTP de sécurité sur GitHub Pages
- **Date :** 2026-12-23
- **Fonctionnalité :** `public/_headers` (`frame-ancestors 'none'`, `COOP`, `COEP`, `X-Content-Type-Options`)
- **Catégorie :** Limitation connue de l'hébergeur
- **Cause confirmée :** GitHub Pages ignore le fichier `_headers` (convention Cloudflare Pages / Netlify). Seules la `<meta>` CSP et `<meta name="referrer">` sont appliquées en production GitHub Pages.
- **Solution alternative :** Déployer derrière Cloudflare Pages ou Netlify si ces en-têtes HTTP deviennent requis.

## IMP-05 — Tests E2E navigateur réel (Web Worker réel, File API, téléchargement)
- **Date :** 2026-12-23
- **Fonctionnalité :** Intégration UI `src/main.ts` + `src/workers/patch.worker.ts`
- **Catégorie :** Non testé en CI automatisée
- **Résultat observé :** `WorkerClient` est testé avec un `MockWorker` ; `src/main.ts` est vérifié par contrat d'IDs DOM (`tests/smoke.test.ts`), `tsc` et `vite build`, mais non exécuté dans un navigateur headless en CI.
- **Conditions pour nouvelle tentative :** Ajout d'une suite Playwright légère sur `vite preview` (hors dépendance runtime).

# ShinyForge — Plan de Tests & Stratégie QA (`TEST_PLAN.md`)

## 1. Pyramide de tests (100 % exécutable sans ROM commerciale)
1. **Tests unitaires & contrats binaires (`tests/patcher.test.ts`, `tests/architecture.test.ts`, `tests/features-v4.test.ts`, `tests/randomizer-v4.test.ts`)** :
   - Parsing d'en-têtes (GB/GBC, GBA, NDS, 3DS NCSD/NCCH/ExeFS, Switch NSO0).
   - Encodage/décodage IPS, IPS32, BPS v1, PCHTXT, ZIP stored, BLZ, LZ4.
   - Plugins ROM hacks (`gba-cfru`, `gba-pokeemerald`, `nds-boundless-bw2`, `nds-drayano`).
   - Randomiseur G1–G5, Settings String `SF4:v1` / `SF3`, validateur DFS anti-cycles.
2. **Tests d'intégrité, sécurité & régression (`tests/integrity-security.test.ts`)** :
   - Vérification différentielle (`verifyDifferentialPatch` / `assertDifferentialPatch`) et rollback déterministe (`revertPatchHunks`).
   - Rejet des écritures OOB IPS (RLE et normal), anti-OOM BLZ (`literalMap`), anti-stack-overflow NitroFS FNT (3 000 niveaux), rejet FAT NARC corrompu, anti-aliasing overlays/NSO, path traversal ZIP.
   - Régression NDS `trpoke` sous padding NARC 4 octets, round-trip `banBrokenAbilities: false`, bornes `SeededRng.nextInt`.
3. **Tests de propriétés (`tests/property-fuzz.test.ts`)** :
   - 200 jeux de hunks aléatoires IPS (non triés, contigus, frontière `0x454F46`).
   - 100 jeux de hunks BPS + détection corruption CRC-32.
   - 100 round-trips BLZ *in-place* et 120 round-trips LZ4 à back-references.
4. **Fuzzing structuré (`tests/property-fuzz.test.ts`, `tests/integrity-security.test.ts`)** :
   - 600 entrées mutées sur en-têtes valides (NSO0, 3DS, NDS, NARC, GBA, GBC) + 200 entrées mutées sur NitroFS FNT/FAT, Y9 overlays, corps `code.bin` 3DS, corps `.text` NSO0, et scanners randomiseur GB/GBC/GBA.
5. **Preuve machine par VMs zéro dépendance (`tests/vm-stubs.test.ts`)** :
   - `ThumbVm` (GBA + NDS G4/G5) : AAPCS, test différentiel 1 000 seeds vs `Method_1`, Monte-Carlo 80 000 tirages (`±3,5σ`).
   - `Sm83Vm` (GBC G2) : sauvages + œufs + Monte-Carlo 40 000 tirages (`±3,5σ`).
   - Décodeurs statiques ARM11 (3DS) et AArch64 (Switch 1).
6. **Contrats UI, Worker, i18n & Sécurité (`tests/smoke.test.ts`, `tests/i18n.test.ts`, `tests/worker-client.test.ts`)** :
   - CSP stricte, zéro `innerHTML`, contrat IDs DOM `main.ts` ↔ `index.html`, WCAG 2.2, parité FR/EN, `WorkerClient` (`AbortSignal`, progress watchdog, classification erreurs).

## 2. Fixtures & règle légale
- Toutes les fixtures en CI sont **synthétiques** (zéro ROM commerciale commise).
- La validation sur dumps personnels s'effectue localement en lecture seule via `scripts/validate-rom.ts` et `scripts/validate-all.ts`.

## 3. Commandes de vérification obligatoires
```powershell
node --test tests/*.test.ts
node --test --experimental-test-coverage tests/*.test.ts
node ./node_modules/typescript/bin/tsc --noEmit
node ./node_modules/vite/bin/vite.js build
```

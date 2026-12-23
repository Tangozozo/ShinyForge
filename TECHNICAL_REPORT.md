# ShinyForge — Rapport Technique de Mission (`TECHNICAL_REPORT.md`)

_Date : 2026-12-23 · Mission d'ingénierie binaire, sécurité, fiabilité et validation._

## 1. Synthèse exécutive
L'audit complet de ShinyForge (`v5.1.3`, 60 tests de référence) a confirmé une base solide (architecture client-side stricte, zéro `innerHTML`, VMs maison Thumb-1/SM83), tout en mettant en évidence **16 défauts concrets vérifiés dans le code** (dont plusieurs risques P0 de corruption binaire, OOM mobile, débordement de pile et failles de validation aux frontières plugins).

Tous les défauts P0 et les principaux défauts P1 ont été corrigés de manière ciblée et prouvés par une nouvelle suite dédiée (`tests/integrity-security.test.ts`), portant le projet à **67/67 tests verts**, **`tsc --noEmit` sans erreur** et **`vite build` propre**.

## 2. Corrections techniques appliquées et vérifiées

### Intégrité binaire & protection des données
- **Vérification différentielle & rollback (`src/core/patch-validator.ts`)** : ajout de `verifyDifferentialPatch`, `assertDifferentialPatch` (branché dans `patchGbcRom`, `patchGbaRom`, `patchNdsArm9` non compressé) et `revertPatchHunks` (annulation déterministe octet par octet). Rejet explicite des écritures IPS OOB (RLE et normal) dans `applyIpsBytes`.
- **Décompression BLZ anti-OOM (`src/core/nds/blz.ts`)** : `literalMap` n'est plus rempli que pour les offsets présents dans `trackOffsets` (évite l'allocation de millions d'entrées `Map` sur les `code.bin` 3DS de 6–32 Mo) ; rejet de `startOff < 0` dans `blzCompress`.
- **NitroFS / NARC / Overlays (`src/core/nds/narc.ts`, `overlays.ts`)** : conversion du parcours FNT récursif `walkDir` en pile itérative (anti-stack-overflow) ; rejet strict de `headerSize < 16`, `btafSize` tronqué, `end < start` et entrées OOB dans `parseNarc` (élimine les décalages silencieux d'index) ; élimination de l'aliasing sur overlays non compressés et rejet de `compressedSize > raw.length`.
- **En-têtes & encodeurs (`nds/patcher.ts`, `ctr/patcher.ts`, `nx/{nso,lz4,patcher}.ts`, `bps.ts`, `bytes.ts`, `zip.ts`)** : rejet de `arm9Offset < 0x200` et `headerBytes.length < 0x160` (NDS), `length < 0x400` et `exefsMediaOff === 0` (3DS NCCH), `textMemoryOffset !== 0` + anti-aliasing `.text` (Switch NSO0), `Number.isInteger` (LZ4), `normalizeHunks` + `offset >= 0x100` (PCHTXT), `source.length === patched.length` (BPS), `start < 0` (bytes), path traversal `..`/`\` et bornes ZIP32 (`zip.ts`).

### Randomiseur, Plugins, Scripts & UI
- **NDS `trpoke` stride (`src/core/randomizer/nds.ts`)** : lecture des flags `trdata[0]` (`8/10/16/18` octets) au lieu de `Math.floor(tp.size / partyCount)`, corrigeant une corruption réelle sous padding NARC 4 octets ; incrément exact de `trainerMonsChanged`.
- **Validation post-randomisation & `SF4:v1` (`gba.ts`, `nds.ts`, `types.ts`, `rng.ts`)** : appel de `validateEvolutionGraph()` après génération d'évolutions ; correction du round-trip `banBrokenAbilities: false` (bit 6 rétrocompatible) et bornage `trainerLevelBoostPct` ; gardes `nextInt`.
- **Frontières plugins (`gba/patcher.ts`, `nds/patcher.ts`)** : `validateGbaPluginData()` (alignement, bornes, non-chevauchement, `findRomPointerIntoRange`) ; bornage `isShinyOffset` Drayano ; copie défensive + `normalizeHunks` sur sortie plugin Boundless B2.
- **UI, Service Worker & CLI (`main.ts`, `ui/export-helpers.ts`, `public/sw.js`, `diagnostic.ts`, `scripts/validate-rom.ts`)** : garde `MAX_3DS_CODE_BYTES` sur `.3ds`, garde anti-race `fileLoadSeq` dans `handleFile`, reset `fileInput.value`, assainissement des noms de fichiers exportés, label honnête `SHA-256 (en-tête NSO 16 Ko)`, `event.waitUntil(...).catch(() => {})` dans `sw.js`, et correction du bug runtime `dec.code` → `dec.data` + appel `patch3dsCode` dans `scripts/validate-rom.ts`.

## 3. Ce qui reste hors preuve automatisée
Voir [`IMPOSSIBLE.md`](IMPOSSIBLE.md) : validation terrain Switch 1 hors PLZA, VM d'exécution dynamique 3DS/Switch, matériel réel, en-têtes HTTP sur GitHub Pages, et E2E navigateur réel.

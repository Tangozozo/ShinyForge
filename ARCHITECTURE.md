# ShinyForge — Architecture Logicielle (`ARCHITECTURE.md`)

_État vérifié sur le code source (v5.1.3 + durcissement intégrité binaire, 67/67 tests verts, `tsc --noEmit` OK, `vite build` OK)._

## 1. Principes directeurs
- **100 % client-side, zéro dépendance runtime** : toute la logique binaire, le patching, le randomiseur et l'assemblage s'exécutent localement dans le navigateur (`connect-src 'none'`).
- **Immutabilité des fichiers sources** : aucun fichier utilisateur n'est jamais modifié en place. Les patchers GBC/GBA travaillent sur un clone `Uint8Array`, NDS stream depuis `File.slice()` + hunks normalisés, 3DS/Switch émettent des patchs externes (`code.ips`, `<BUILD_ID>.ips`, `.pchtxt`).
- **Légalité native** : les seuils shiny natifs (`< 8` en G3–G5, `< 16` en G6–G9) restent intacts ; les boucles de relances PID/DV sont prouvées en VM pour G2–G5.

## 2. Organisation des couches

```
src/
├── core/
│   ├── bytes.ts, constants.ts, math.ts, legality.ts, storage.ts, result.ts, compat-db.ts
│   ├── hunks.ts              # Normalisation unique, tri, fusion contiguë, rejet chevauchements/OOB
│   ├── ips.ts, bps.ts, zip.ts# Encodeurs IPS (24-bit), BPS v1 (CRC-32), ZIP stored (anti-traversal)
│   ├── patch-validator.ts    # applyIpsBytes, verifyIpsRoundTrip, verifyDifferentialPatch, revertPatchHunks
│   ├── diagnostic.ts         # Rapports anonymes SHA-256 sans chemin local
│   ├── asm/                  # Assembleurs SM83 (GBC) et Thumb-1 ARMv4T (GBA/NDS)
│   ├── gbc/, gba/, nds/, ctr/, nx/  # Analyseurs, décompresseurs (BLZ, LZ4), patchers par plateforme
│   ├── plugins/              # 4 plugins ROM-hacks statiques intégrés + matcher wildcard
│   └── randomizer/           # PRNG Mulberry32/FNV-1a, SF4:v1, validateur DFS, moteurs GB/GBA/NDS
├── workers/
│   ├── patch.worker.ts       # Déchargement NDS BLZ et Switch LZ4/AArch64 hors thread UI
│   └── client.ts             # Timeout adaptatif, watchdog progress, AbortSignal, fallback strict
├── platforms/types.ts        # Types de plateformes et d'état
├── i18n/catalog.ts           # Dictionnaire FR/EN à parité stricte
├── ui/
│   ├── inspector.ts          # Rendu DOM sans innerHTML (table ASM, diff hexa, alertes)
│   └── export-helpers.ts     # Assainissement noms de fichiers & bundle ZIP SD 3DS
└── main.ts                   # Orchestrateur UI, garde anti-race fileLoadSeq & patchRenderSeq
```

## 3. Flux d'intégrité binaire
1. **Lecture bornée** : plafonds stricts avant lecture mémoire (`MAX_GB_GBA_BYTES = 32 Mo`, `MAX_NDS_ARM9_BYTES = 16 Mo`, `MAX_3DS_CODE_BYTES = 32 Mo` y compris sur `.3ds`, `MAX_NSO_FILE_BYTES = 96 Mo`).
2. **Analyse isolée** : scan de signatures et validation stricte des en-têtes/plugins (alignement, bornes, pointeurs ROM).
3. **Écriture contrôlée & diff** : normalisation des hunks (`normalizeHunks`), application sur copie, vérification différentielle (`assertDifferentialPatch` sur GBC/GBA/NDS non compressé ; round-trip `blzDecompressInPlace` sur NDS compressé et overlays Y9).
4. **Annulation déterministe** : `revertPatchHunks()` permet la restauration exacte octet par octet dès que `hunk.before` est complet.

## 4. Limites architecturales connues
- `src/main.ts` reste volumineux (~1 520 lignes) : l'extraction progressive a débuté avec `src/ui/inspector.ts` et `src/ui/export-helpers.ts` ; `rom-loader.ts` et `config-panel.ts` restent planifiés en P2 (`BACKLOG.md`).
- `src/core/result.ts` (`Result<T, AppError>`) et `src/core/compat-db.ts` ne sont pas encore branchés dans `src/main.ts` (les patchers lèvent encore des exceptions `Error`).

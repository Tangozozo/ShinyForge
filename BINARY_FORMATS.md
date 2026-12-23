# ShinyForge — Spécification des Formats Binaires (`BINARY_FORMATS.md`)

_Documentation strictement alignée sur les parseurs et encodeurs vérifiés dans `src/core/`._

## 1. Formats de ROM et exécutables

| Plateforme | Format | Magic / En-tête | Endianness | Checksums | Contraintes & limites vérifiées |
|---|---|---|---|---|---|
| **GB / GBC (G1–G2)** | `.gb`, `.gbc` | Logo Nintendo `CE ED 66 66 CC 0D 00 0B` à `0x0104` (taille `>= 0x8000`) | SM83 LE ; checksum global BE (`0x014E`) | Checksum global 16-bit BE recalculé (`0x014E..0x014F`) ; complément `0x014D` intact | Plafond 32 Mo ; allocation free-space dans la même banque `$0000–$7FFF` ; suppositions sur padding `0x00`/`0xFF` inutilisé. |
| **GBA (G3)** | `.gba` | Logo Nintendo `24 FF AE 51 69 9A A2 21` à `0x04` (taille `>= 0xC0`) | ARMv4T Thumb LE | Complément `0xBD` intact (`0xA0..0xBC` non modifiés) | Plafond 32 Mo ; `findRomPointerIntoRange` signale un pointeur ROM `0x08xxxxxx` vers la zone libre (y compris plugins) ; fenêtre hook `>= 8 o` vérifiée. |
| **NDS (G4–G5)** | `.nds` | En-tête `>= 0x160` (`arm9Offset >= 0x200`, `0 < arm9Size <= 16 Mo`), NitroSDK `moduleParams` (`21 06 C0 DE DE C0 06 21`) | ARM9/Thumb & en-têtes LE | Modbus CRC-16 (`0x000..0x15D -> 0x15E`) recalculé sur ARM9 BLZ | Lecture streaming `File.slice()` ; BLZ *in-place* vérifié par `blzDecompressInPlace` ; recompression doit tenir dans le slot original (`recomp.length <= arm9Raw.length`). |
| **NDS NitroFS / NARC / Y9** | Sous-structures `.nds` | `NARC` (`headerSize >= 16`), `BTAF`, `BTNF`, `GMIF` ; FNT/FAT (`<= 8 Mo`), Y9 (`% 32 == 0`) | LE | Aucun checksum NARC/FNT | Parcours FNT itératif (anti-stack-overflow) ; entrées NARC `end < start` ou OOB rejetées (plus de décalage silencieux d'index) ; stride `trpoke` lu via `trdata[0]` flags (`8/10/16/18 o`). |
| **3DS (G6–G7)** | `.3ds`, `code.bin` | `NCSD` (`0x100`), `NCCH` (`part0Off + 0x100`, `>= 0x400`, `exefsMediaOff != 0`), ExeFS `.code`, BLZ optionnel (`ExHeader[0x0D] & 1`) | ARM11 & conteneurs LE | **Aucun hash ExeFS SHA-256 vérifié** | Plafond `code.bin` 32 Mo appliqué aussi sur `.3ds` ; ROMs chiffrées (`!(flags[7] & 4)`) rejetées ; export `code.ips` limité aux offsets 24-bit (`<= 16 Mo`). |
| **Switch 1 (G8–G9)** | `exefs/main` (`NSO0`) | `NSO0` (`0x00`), en-tête `0x100`, Build ID (`0x40..0x5F`), `.text` LZ4 (`flags & 1`), `textMemoryOffset === 0` exigé | AArch64 & NSO0 LE ; IPS32 BE | **Hash SHA-256 `.text` (`0xA0..0xBF`) non vérifié** | Refuse `.nsp`/`.xci`/`.npdm` ; plafond NSO 96 Mo, plafond LZ4 128 Mo (64 Mo si `deviceMemory <= 4`) ; `.text` non compressé copié (zéro aliasing). |

## 2. Formats de patch et d'archive

| Format | Fichier | Structure & limites | Vérification d'intégrité |
|---|---|---|---|
| **IPS** | `src/core/ips.ts` | `"PATCH"` + records 24-bit BE offset / 16-bit BE size + `"EOF"`. Découpe `> 0xFFFF`, recul de 1 octet sur collision `0x454F46`, plafond `0xFFFFFF` (16 Mio). | `normalizeHunks` + `applyIpsBytes` (OOB RLE/normal rejetés) + `verifyIpsRoundTrip`. |
| **IPS32** | `src/core/nx/patcher.ts` | `"IPS32"` + records 32-bit BE offset / 16-bit BE size + `"EEOF"`. Rejette `> 0xFFFF` et collision `0x45454F46`. | `normalizeHunks(hunks, 0xffffffff)`. Aucun checksum dans le format. |
| **BPS v1** | `src/core/bps.ts` | `"BPS1"` + VLI sizes + `SourceRead`/`TargetRead` + 3× CRC-32 IEEE 802.3 (source, cible, self). Supporte `> 16 Mo`. | Vérifie `source.length === patched.length` + 3 CRC-32. |
| **PCHTXT** | `src/core/nx/patcher.ts` | `@nsobid-<BUILD_ID>`, `@flag offset_shift 0x100`, `@enabled`, `<offHex> <dataHex>`, `@stop`. | `normalizeHunks` + rejet `offset < 0x100`. Aucun checksum. |
| **ZIP (stored)** | `src/core/zip.ts` | Méthode 0 (stored), UTF-8 flag `0x0800`, CRC-32 par entrée, Local Header + Central Directory + EOCD. | Rejette traversal (`..`, `.`, vide), vérifie limites ZIP32 (`<= 65535` entrées, `<= 4 Gio`). |

## 3. Suppositions explicites
- **Switch 1** : suppose `textMemoryOffset === 0` (désormais validé explicitement dans `parseNsoHeader`). Les heuristiques AArch64 (`IsRareColor`, boucles LLVM PLA/SwSh/Dynamax) dépendent du compilateur du jeu et ne sont prouvées que sur PLZA en émulateur.
- **3DS** : l'export `code.ips` suppose que les sites patchés se situent sous `0xFFFFFF` (vérifié par `encodeIpsPatch`).
- **GB/GBC Randomizer** : les scans de tables G1/G2 reposent sur des motifs heuristiques sans table de pointeurs complète ; à valider en émulateur sur chaque variante régionale.

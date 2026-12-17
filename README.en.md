<p align="center">
  <img src="assets/logo.svg" alt="ShinyForge" width="840" />
</p>

<p align="center">
  <a href="README.md">🇫🇷 Français</a> · <strong>🇬🇧 English</strong> · <a href="https://tangozozo.github.io/ShinyForge/">🚀 Live App</a> · <a href="docs/validation.md">✅ Validation Matrix</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-5.1.3-E09132?style=flat-square" alt="Version 5.1.3" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/100%25_Client--Side-Zero_Backend-16181D?style=flat-square" alt="100% Client-Side" />
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml/badge.svg" alt="CI & Deploy" /></a>
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <img src="https://img.shields.io/badge/Tests-60%2F60_Passing-2EA043?style=flat-square" alt="60/60 Tests Passing" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-555555?style=flat-square" alt="License MIT" /></a>
</p>

**ShinyForge** is a **100% client-side** web application (TypeScript + Vite, **zero runtime dependencies**, strict `connect-src 'none'` CSP, installable offline PWA, **FR / EN UI**) combining:

1. **A legal shiny odds patcher (`Gen 2 → Gen 9`)** — GBC, GBA, NDS, 3DS, and *experimental* Switch 1 — via local assembly injection and binary patching **without ever altering native shiny thresholds** (Gen 2 DVs, `< 8` in Gen 3–5, `< 16` in Gen 6–9).
2. **A deterministic Randomizer & QoL engine (`Gen 1 → Gen 5`)** — 1-click Quick Profiles (*Legal Shiny Hunt · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON*), shareable versioned links (`#cfg=SF4:v1:...`), Spoiler Log `.txt`, trade-evo removal, wilds, starters, trainers, abilities, stats (BST preserved), types, and DFS-validated acyclic evolutions.

> **Exact guarantee:** ShinyForge only modifies PID/DV reroll loops (never visual recolors or lowered thresholds). Results respect each generation's native shiny threshold; full encounter legality depends on the game and encounter method (e.g. Gen 3 Synchronize/Cute Charm can be overwritten on `CreateBoxMon` rerolls), and is only claimed for builds documented in [`docs/validation.md`](docs/validation.md). Avoid using patched ROMs in online competitive play, GTS, or Pokémon HOME without verification.

---

## Supported Generations & Validation Status

| Gen | Platform & Games | Input File | Mechanism (native thresholds intact) | Output | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **G1** | **GB** — Red, Blue, Yellow | `.gb` | Randomizer & QoL (151 internal IDs without MissingNo, wilds, trade evos → Lv. 37, checksum `0x014E`) | `.gb` + `.ips` | Tested on fixtures |
| **G2** | **GBC** — Gold, Silver, Crystal | `.gbc` / `.gb` | SM83 hooks (`Random`, `BattleRandom`, `InitEgg`) + Randomizer (47 B grass & 9 B water) + checksum `0x014E` | `.gbc` + `.ips` | **Emulator validated** *(Crystal FR)* |
| **G3** | **GBA** — R/S/E, FR/LG (+ CFRU / `pokeemerald`) | `.gba` | ARMv4T v6 stub (inline LCG + post-VBlank `REG_VCOUNT` sync → `Method_1`, zero freeze) + Randomizer | `.gba` + `.ips` / `.bps` | **mGBA + PKHeX validated** *(Emerald FR, FireRed FR)* |
| **G4** | **NDS** — DPPt, HGSS | `.nds` *(streaming `File.slice`)* | `BoxPokemon_InitWith` hook + `*gSaveData → TrainerInfo` + in-place BLZ + NARC Randomizer | `.nds` | **Emulator validated** *(Platinum FR, SoulSilver FR)* |
| **G5** | **NDS** — B/W, B2/W2 (+ *Boundless Black 2*, *Drayano*) | `.nds` *(streaming `File.slice`)* | `CalcPID` hook (gender & ability preserved) + in-place BLZ + CRC-16 `0x15E` + NARC Randomizer | `.nds` | **Emulator + PKHeX validated** *(White FR, White 2 FR)* · verified *(Boundless B2)* |
| **G6–G7** | **3DS** — X/Y, ORAS, S/M, US/UM | Decrypted `.3ds` or `code.bin` | In-place ARM11 loop patch (`CoreData::Setup` & `CreateEgg`, `IsRareColor < 16` intact) | `code.ips` (26–30 B) + **SD ZIP** | **Emulator validated** *(X, OR, Sun)* · verified *(Ultra Moon)* |
| **G8–G9** | **Switch 1** — LGPE, SwSh, BDSP, PLA, SV, PLZA | **`exefs/main`** *(extracted NSO0, never `.nsp`/`.xci`)* | LZ4 decompression + AArch64 `IsRareColor < 16` scanner & in-place loop patch | `<BUILD_ID>.ips` (IPS32) + `.pchtxt` | **Experimental** *(unit & decoder tests green · real-dump calibration pending)* |

### Which file should I drop into ShinyForge?
- **GB / GBC / GBA / NDS:** drop your `.gb`, `.gbc`, `.gba`, or `.nds` ROM directly.
- **3DS:** drop a decrypted `.3ds` ROM or extracted `code.bin` (exports `code.ips` or a **1-click SD-ready ZIP** for Luma3DS / Azahar).
- **Switch 1:** drop **only the extensionless `main` file** from the extracted **`exefs/`** folder of your game (matching your active update) — never `.nsp`, `.xci`, `prod.keys`, `romfs/`, or `main.npdm`.
  - *Ryujinx / Eden / Citron:* right-click the game → **Extract Data → ExeFS** → drop `main`.
  - *Switch (Atmosphère):* **nxdumptool** → *ExeFS section data dump* → copy `exefs/main`.
  - *Installing the patch:* `/atmosphere/exefs_patches/ShinyForge/<BUILD_ID>.ips` (Switch) or `mods/contents/<TITLE_ID>/ShinyForge/exefs/<BUILD_ID>.ips` (emulator).

---

## Key Technical Highlights (v5.1)
- **Zero-copy streaming & resilient Web Worker:** `File.slice()` handles 512 MB NDS and 3.6 GB 3DS ROMs without full-file RAM copies; heavy NDS BLZ and Switch LZ4 tasks run off the main thread with adaptive timeouts, `AbortSignal`, and accessible progress reporting.
- **Freeze-free GBA v6 stub (`Method_1`):** inline CPU-register G3 LCG (~140× faster than calling `Random()`), single post-VBlank sync (`REG_VCOUNT ∈ [162..217]`), and atomic `gRngValue` write — eliminates `Method_2`/`Method_4` VBlank splits and FireRed wild-transition softlocks.
- **Machine-code proofs:** zero-dependency **Thumb-1 & SM83 test VMs** executing the actual emitted machine bytes (1,000-seed bit-exact differential test, 120,000-trial Monte-Carlo within `±3.5σ`), **property-based tests** (IPS/BPS/BLZ/LZ4), and a **600-case structured header fuzzer**.
- **Product UX:** Hunt Statistics Simulator (`p50` median & `p90`), 1-click SD-ready ZIP export for 3DS, shareable `#cfg=SF4:v1:...` links, FR/EN toggle, `prefers-color-scheme` / `prefers-reduced-motion`, and offline PWA support.

---

## Local Development

Requires **Node.js `>= 22.18`** (Node 24 recommended in [`.nvmrc`](.nvmrc)):

```bash
npm ci                                        # Reproducible install (zero runtime dependencies)
npm run dev                                   # Vite dev server
npm test                                      # Full suite (60/60: unit, VM, property/fuzz, i18n, smoke)
npm run test:coverage                         # Native Node coverage report (>92% line coverage in src/core)
npm run build                                 # Strict tsc --noEmit + Vite production build
npm run validate:rom -- path/to/rom.gba 100   # Local ROM validator (SHA-1 + VM, never uploads)
npm run validate:all -- path/to/folder        # Read-only batch validator for docs/validation.md
```

---

## Documentation & Governance

- **Validation Matrix & Reproducible Proofs:** [`docs/validation.md`](docs/validation.md)
- **Roadmap & Project Status (FR):** [`docs/audit_roadmap.md`](docs/audit_roadmap.md)
- **Technical Engineering Journal (FR):** [`docs/journal_technique.md`](docs/journal_technique.md) · [`PDF`](docs/ShinyForge_Journal_Technique.pdf)
- **Changelog:** [`CHANGELOG.md`](CHANGELOG.md)
- **Contributing & Security:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

---

## Legal Notice

This repository contains **no ROMs, no BIOS files, and no cryptographic keys**. All processing runs locally inside the user's browser on their own legally obtained backups.

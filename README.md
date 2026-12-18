<div align="center">

<img src="assets/logo.svg" alt="ShinyForge" width="840" />

**100% client-side Pokémon legal shiny odds patcher (`Gen 2–9`) & deterministic ROM randomizer (`Gen 1–5`).**

[![Live App](https://img.shields.io/badge/Live_App-GitHub_Pages-111111?style=flat-square&logo=githubpages&logoColor=white)](https://tangozozo.github.io/ShinyForge/)
[![Version](https://img.shields.io/badge/Version-5.1.3-E09132?style=flat-square)](CHANGELOG.md)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](#local-development)
[![Zero Runtime Deps](https://img.shields.io/badge/Runtime_Deps-0-10b981?style=flat-square)](#repository-structure)
[![CI & Deploy](https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml/badge.svg)](https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml)
[![CodeQL](https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml/badge.svg)](https://github.com/Tangozozo/ShinyForge/actions/workflows/codeql.yml)
[![Tests](https://img.shields.io/badge/Tests-60%2F60_Passing-2EA043?style=flat-square)](#local-development)
[![License: MIT](https://img.shields.io/badge/License-MIT-555555?style=flat-square)](LICENSE)

**🇬🇧 English** · [🇫🇷 Français](README.fr.md) · [Live App](https://tangozozo.github.io/ShinyForge/) · [Validation Matrix](docs/validation.md) · [Architecture](#architecture--engineering) · [Quick Start](#local-development)

<br />

<img src="docs/preview.jpg" alt="ShinyForge visual showcase" width="100%" />

</div>

---

## Overview

**ShinyForge** is a **100% client-side** web application built with strict TypeScript and Vite — featuring **zero runtime dependencies**, a strict `connect-src 'none'` Content Security Policy, installable offline PWA support, and a bilingual **EN / FR** interface. It unifies two binary-engineering engines directly inside the browser:

1. **Legal Shiny Odds Patcher (`Gen 2 → Gen 9`)** — Supports GBC, GBA, NDS, 3DS, and *experimental* Switch 1 via local assembly injection and binary patching **without ever altering native shiny thresholds** (Gen 2 DVs, `< 8` in Gen 3–5, `< 16` in Gen 6–9).
2. **Deterministic Randomizer & QoL Engine (`Gen 1 → Gen 5`)** — 1-click Quick Profiles (*Legal Shiny Hunt · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON*), shareable versioned config URLs (`#cfg=SF4:v1:...`), Spoiler Log `.txt`, trade-evolution removal, wilds, starters, trainers, abilities, BST-preserving stats, types, and DFS-validated acyclic evolutions.

> [!NOTE]
> **Exact legality guarantee:** ShinyForge only modifies PID/DV reroll loops (never visual recolors or lowered shiny thresholds). Every result respects the native shiny threshold of its generation; full encounter legality depends on the game and method (e.g., Gen 3 Synchronize / Cute Charm can be overwritten on `CreateBoxMon` rerolls) and is only claimed for builds documented in [`docs/validation.md`](docs/validation.md). Avoid using patched ROMs in online competitive play, GTS, or Pokémon HOME without prior verification.

---

## Supported Generations & Validation Status

| Gen | Platform & Games | Input File | Mechanism (Native Thresholds Intact) | Output | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **G1** | **GB** — Red, Blue, Yellow | `.gb` | Randomizer & QoL (151 internal IDs without MissingNo, wilds, trade evos → Lv. 37, checksum `0x014E`) | `.gb` + `.ips` | Fixture-tested |
| **G2** | **GBC** — Gold, Silver, Crystal | `.gbc` / `.gb` | SM83 hooks (`Random`, `BattleRandom`, `InitEgg`) + Randomizer (47 B grass & 9 B water) + checksum `0x014E` | `.gbc` + `.ips` | **Emulator validated** *(Crystal FR)* |
| **G3** | **GBA** — R/S/E, FR/LG (+ CFRU / `pokeemerald`) | `.gba` | ARMv4T v6 stub (inline LCG + post-VBlank `REG_VCOUNT` sync → `Method_1`, zero freeze) + Randomizer | `.gba` + `.ips` / `.bps` | **mGBA + PKHeX validated** *(Emerald FR, FireRed FR)* |
| **G4** | **NDS** — DPPt, HGSS | `.nds` *(streaming `File.slice`)* | `BoxPokemon_InitWith` hook + `*gSaveData → TrainerInfo` + in-place BLZ + NARC Randomizer | `.nds` | **Emulator validated** *(Platinum FR, SoulSilver FR)* |
| **G5** | **NDS** — B/W, B2/W2 (+ *Boundless Black 2*, *Drayano*) | `.nds` *(streaming `File.slice`)* | `CalcPID` hook (gender & ability preserved) + in-place BLZ + CRC-16 `0x15E` + NARC Randomizer | `.nds` | **Emulator + PKHeX validated** *(White FR, White 2 FR)* · verified *(Boundless B2)* |
| **G6–G7** | **3DS** — X/Y, ORAS, S/M, US/UM | Decrypted `.3ds` or `code.bin` | In-place ARM11 loop patch (`CoreData::Setup` & `CreateEgg`, `IsRareColor < 16` intact) | `code.ips` (26–30 B) + **SD ZIP** | **Emulator validated** *(X, OR, Sun)* · verified *(Ultra Moon)* |
| **G8–G9** | **Switch 1** — LGPE, SwSh, BDSP, PLA, SV, PLZA | **`exefs/main`** *(extracted NSO0, never `.nsp`/`.xci`)* | LZ4 decompression + AArch64 `IsRareColor < 16` scanner & in-place loop patch | `<BUILD_ID>.ips` (IPS32) + `.pchtxt` | **Experimental** *(unit & decoder tests green · real-dump calibration pending)* |

### Input File Quick Guide

- **GB / GBC / GBA / NDS:** Drop your `.gb`, `.gbc`, `.gba`, or `.nds` ROM directly.
- **3DS:** Drop a decrypted `.3ds` ROM or extracted `code.bin` (exports `code.ips` or a **1-click SD-ready ZIP** for Luma3DS / Azahar).
- **Switch 1:** Drop **only the extensionless `main` file** from your game's extracted **`exefs/`** folder (matching your active update) — never `.nsp`, `.xci`, `prod.keys`, `romfs/`, or `main.npdm`.
  - *Ryujinx / Eden / Citron:* right-click the game → **Extract Data → ExeFS** → drop `main`.
  - *Switch (Atmosphère):* **nxdumptool** → *ExeFS section data dump* → copy `exefs/main`.
  - *Install path:* `/atmosphere/exefs_patches/ShinyForge/<BUILD_ID>.ips` (Switch) or `mods/contents/<TITLE_ID>/ShinyForge/exefs/<BUILD_ID>.ips` (emulator).

---

## Architecture & Engineering

```mermaid
flowchart LR
    A[".gb / .gbc / .gba / .nds<br/>.3ds / code.bin / exefs/main"] --> B["Parser & Streaming<br/>(File.slice)"]
    B --> C["Multi-Language ASM Scanners<br/>+ ROM Hack Plugins"]
    C --> D["Shiny Patcher<br/>(SM83 / Thumb / ARM11 / AArch64)<br/>& Gen 1–5 Randomizer"]
    D --> E["Verifier<br/>(Checksum / BLZ In-Place /<br/>IPS & BPS Round-Trip)"]
    E --> F["ASM & Hex Diff Inspector<br/>+ Local Export<br/>(ROM / IPS / BPS / ZIP / PCHTXT)"]
```

### Technical Highlights

- **Zero-Copy Streaming & Resilient Web Worker:** `File.slice()` handles 512 MB NDS and 3.6 GB 3DS ROMs without full-file RAM copies; heavy NDS BLZ and Switch LZ4 codecs run off the main thread with adaptive timeouts, `AbortSignal`, and accessible progress reporting.
- **Pure-TypeScript BLZ (Backwards LZ77) & LZ4:** Optimal cutpoint $T = \arg\max(\text{rawSoFar} - \text{cmpSoFar})$ guarantees zero overlap during `MIi_UncompressBackward` on real hardware and emulators.
- **Freeze-Free GBA v6 Stub (`Method_1`):** Inline CPU-register Gen 3 LCG (~140× faster than `bl Random()`), single post-VBlank sync (`REG_VCOUNT ∈ [162..217]`), and atomic `gRngValue` write — eliminating `Method_2`/`Method_4` VBlank splits and FireRed wild-transition softlocks.
- **Automated Machine-Code Proofs:** Zero-dependency **Thumb-1 & SM83 test VMs** executing the actual emitted machine bytes (1,000-seed bit-exact differential tests + 120,000-trial Monte-Carlo within `±3.5σ`), **property-based tests** (IPS/BPS/BLZ/LZ4), and a **600-case structured header fuzzer**.

### PID Reroll Mathematics (Gen 3 → Gen 9)

For a target shiny rate $p = 1/K$ from native probability $p_0$ (`1/8192` in Gen 3–5, `1/4096` in Gen 6–9), the total number of rolls $R = N + 1$ is:

$$R = \text{round}\left(\frac{\ln(1 - 1/K)}{\ln(1 - p_0)}\right)$$

---

## Local Development

Requires **Node.js `>= 22.18`** (Node 24 recommended in [`.nvmrc`](.nvmrc) for native TypeScript type-stripping in `node --test`).

```bash
npm ci                                        # Reproducible install (zero runtime dependencies)
npm run dev                                   # Vite dev server
npm test                                      # Full suite (60/60: unit, VM, property/fuzz, i18n, smoke)
npm run test:coverage                         # Native Node coverage report (> 92% line coverage in src/core)
npm run build                                 # Strict tsc --noEmit + Vite production build
npm run validate:rom -- path/to/rom.gba 100   # Local ROM validator (SHA-1 + VM, never uploads)
npm run validate:all -- path/to/folder        # Read-only batch validator for docs/validation.md
```

---

## Repository Structure

```text
ShinyForge/
├── src/
│   ├── core/
│   │   ├── asm/          # ARMv4T Thumb (GBA v6) & Sharp SM83 (GBC) assemblers
│   │   ├── gba/          # Gen 3 parser & patcher (CreateBoxMon)
│   │   ├── gbc/          # Gen 2 parser & patcher (DVs + global checksum)
│   │   ├── nds/          # NitroFS, in-place BLZ, Y9/FAT overlays, NARC & Blob streaming
│   │   ├── ctr/          # 3DS NCSD/NCCH/ExeFS parser, ARM11 patcher -> code.ips
│   │   ├── nx/           # LZ4 decompressor, NSO0 parser (exefs/main), AArch64 -> IPS32 / .pchtxt
│   │   ├── plugins/      # Declarative ROM hack registry (CFRU, pokeemerald, Boundless B2, Drayano)
│   │   ├── randomizer/   # Deterministic SF4:v1 engine (G1/G2, G3, NDS, DFS anti-cycle validator)
│   │   ├── bps.ts        # Beat Patch System v1 encoder (> 16 MB, CRC-32)
│   │   ├── ips.ts        # Standard IPS encoder (multi-chunk EOF protection)
│   │   ├── hunks.ts      # Hunk normalization, merging & anti-overlap invariants
│   │   ├── legality.ts   # PKHeX RNG validators & simulators (G2–G9, Method 1, XORoshiro128+)
│   │   ├── math.ts       # Reroll math & hunt statistics simulator (p50 / p90)
│   │   ├── zip.ts        # Zero-dependency "stored" PKZIP writer (3DS SD pack)
│   │   └── ...           # diagnostic, patch-validator, compat-db, result, storage, bytes, constants
│   ├── i18n/             # Dependency-free FR / EN catalog
│   ├── platforms/        # Platform catalog & AppState state machine
│   ├── ui/               # DOM inspector renderers (zero innerHTML)
│   ├── workers/          # Typed Web Worker (BLZ / LZ4) & resilient client (AbortSignal, watchdog)
│   ├── main.ts           # WCAG 2.2 UI, File.slice() streaming & PWA registration
│   └── style.css         # Minimal design system (light/dark, prefers-reduced-motion)
├── tests/                # 9 test suites (patcher, VM stubs, property/fuzz, randomizer, smoke, i18n)
├── scripts/              # Local CLI ROM validators (validate-rom.ts, validate-all.ts)
└── docs/                 # Validation matrix, roadmap, technical engineering journal (MD & PDF)
```

---

## Documentation & Governance

- **Validation Matrix & Reproducible Proofs:** [`docs/validation.md`](docs/validation.md)
- **Technical Engineering Journal (FR):** [`docs/journal_technique.md`](docs/journal_technique.md) · [`PDF`](docs/ShinyForge_Journal_Technique.pdf)
- **Roadmap & Project Status (FR):** [`docs/audit_roadmap.md`](docs/audit_roadmap.md)
- **Changelog:** [`CHANGELOG.md`](CHANGELOG.md)
- **Contributing, Security & Conduct:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## Legal Notice

This repository contains **no ROMs, no BIOS files, and no cryptographic keys**. All processing runs locally inside the user's browser on their own legally obtained backups.

---

<div align="center">

Built by **[Tanguy Delalandre](https://tangozozo.github.io/portfolio/)** · [GitHub](https://github.com/Tangozozo)

</div>

<p align="center">
  <img src="assets/logo.svg" alt="ShinyForge" width="840" />
</p>

<p align="center">
  <a href="README.md">🇫🇷 Français</a> · <strong>🇬🇧 English</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/100%25_Client--Side-Zero_Backend-16181D?style=flat-square" alt="100% Client-Side" />
  <img src="https://img.shields.io/badge/Generations-Gen_1_→_Gen_9-E09132?style=flat-square" alt="Gen 1 to Gen 9" />
  <a href="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml"><img src="https://github.com/Tangozozo/ShinyForge/actions/workflows/ci-deploy.yml/badge.svg" alt="CI & Deploy" /></a>
  <img src="https://img.shields.io/badge/Tests-58%2F58_Passing-2EA043?style=flat-square" alt="Tests Passing" />
  <a href="https://tangozozo.github.io/ShinyForge/"><img src="https://img.shields.io/badge/Live_Demo-GitHub_Pages-16181D?style=flat-square" alt="Live Demo" /></a>
</p>

**ShinyForge** is a **100% client-side** web application (TypeScript + Vite, **zero runtime dependencies**, strict `connect-src 'none'` CSP, installable offline PWA) that adjusts Pokémon shiny encounter odds (**Gen 2 → Gen 9**: GBC, GBA, NDS, 3DS, and *experimental* Switch 1) and includes a deterministic **Randomizer & QoL engine (Gen 1 → Gen 5)** — **without ever altering native shiny thresholds** (Gen 2 DVs, `< 8` in Gen 3–5, `< 16` in Gen 6–9).

> **Exact guarantee:** ShinyForge only modifies PID/DV reroll loops (never visual recolors or lowered thresholds). Results respect each generation's native shiny threshold; full encounter legality depends on the game, encounter method (e.g. Gen 3 Synchronize/Cute Charm can be overwritten on `CreateBoxMon` rerolls), and is only claimed for builds documented in [`docs/validation.md`](docs/validation.md). Avoid using patched ROMs in online competitive play, GTS, or Pokémon HOME without verification.

---

## Key Features (v5.0)
- **Multi-generation Shiny Patcher (Gen 2 → Gen 9):**
  - **GBC (Gen 2):** Sharp SM83 hooks (`Random`, `BattleRandom`, `InitEgg`) + global checksum `0x014E`.
  - **GBA (Gen 3):** ARMv4T Thumb `CreateBoxMon` hook (stack-relative `otId`, zero `r9` dependency, `SFv1` magic) + fail-closed CFRU / `pokeemerald-decomp` plugins + `.ips` / `.bps` (>16 MB) export.
  - **NDS (Gen 4–5):** `File.slice()` streaming (never loads 512 MB in RAM), in-place BLZ codec with optimal cutoff `argmax(rawSoFar - cmpSoFar)`, `BoxPokemon_InitWith` (G4) and `CalcPID` (G5) hooks, optional shiny-lock toggle (off by default).
  - **3DS (Gen 6–7):** Streaming `.3ds` ExeFS or `code.bin` → lightweight `code.ips` (26–30 B) + **1-click SD-ready ZIP** (`luma/titles/<TID>/code.ips` & `load/mods/<TID>/code.ips`).
  - **Switch 1 (Gen 8–9, *experimental*):** NSO0 (`exefs/main`) LZ4 decompressor + AArch64 scanner → `<BUILD_ID>.ips` (IPS32) & `.pchtxt`.
- **Deterministic Randomizer & QoL (Gen 1 → Gen 5):**
  - 1-click Quick Profiles (*Legal Hunt · Vanilla+ Solo · Nuzlocke / SoulLink · Chaos Fun · Kaizo IronMON*), shareable versioned links (`#cfg=SF4:v1:...`), unbiased rejection-sampling PRNG, DFS acyclic evolution validator (zero self-loops or cycles), trade-evo removal, catch-rate floor, wilds (including NDS `encdata.narc` & G2 grass/water), starters, trainers, abilities, stats (BST preserved), types, and Spoiler Log `.txt`.
- **Machine-Code Proofs & Quality:**
  - Zero-dependency **Thumb-1 & SM83 test VMs** executing the actual emitted machine bytes (AAPCS register/stack checks, 1,000-seed bit-exact differential test, 120,000-trial Monte-Carlo within `±3.5σ`).
  - **Property-based tests** (IPS/BPS/BLZ/LZ4 round-trips) + **600-case structured header fuzzer**.
  - **Hunt Statistics Simulator** (`p50` median & `p90` encounters), resilient Web Worker with adaptive timeout & `AbortSignal`, FR/EN switcher, `prefers-color-scheme` / `prefers-reduced-motion`, and offline PWA support.

---

## Local Development
Requires **Node.js `>= 22.18`** (Node 24 recommended in `.nvmrc`):
```bash
npm ci
npm run dev            # Vite dev server
npm test               # Full suite (58 tests: unit, VM, property/fuzz, i18n, smoke)
npm run test:coverage  # Native Node coverage report (>92% line coverage in src/core)
npm run build          # Strict tsc --noEmit + Vite production build
npm run validate:rom -- path/to/rom.gba 100  # Local ROM validator (never uploads)
```

---

## Documentation & Governance
- **Validation Matrix & Reproducible Proofs:** [`docs/validation.md`](docs/validation.md)
- **Technical Engineering Journal (FR):** [`docs/journal_technique.md`](docs/journal_technique.md)
- **Changelog:** [`CHANGELOG.md`](CHANGELOG.md)
- **Contributing & Security:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## Legal Notice
This repository contains **no ROMs, no BIOS files, and no cryptographic keys**. All processing runs locally inside the user's browser on their own legally obtained backups.

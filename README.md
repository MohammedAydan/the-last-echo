# THE LAST ECHO

First-person psychological horror for Windows. Code-first: level manifests, story
data and asset manifests are the source of truth, and editors are used for
inspection only.

Specification: `docs/STORY_BIBLE.md` (narrative canon) and
`THE_LAST_ECHO_Hybrid_Technical_Production_Plan_AR.md` (engineering plan).
Read `AGENTS.md` before changing anything.

## Status — Phase 0

| Deliverable | State |
|---|---|
| Monorepo, pinned toolchains, committed lockfile | done |
| PlayCanvas + TypeScript runtime that boots a scene | done, verified in headless Chrome with a screenshot |
| Typed contracts: level manifest + JSON Schema, asset registry, story flags, dialogue | done, validated |
| Tests for schema validation and asset ID resolution | done, 45 tests |
| CI: typecheck, tests, glTF validator | done |
| Benchmark harness: average FPS, 1% low, frame times, memory | done, runs here and labels its own renderer |
| Tauri Windows bundle | compiled by CI on `windows-latest` in 9-11 minutes; installed and run on Windows is still open |
| Frame rate on the GTX 1650 | not measured, and not claimed |
| Phase 1 player controller, collision, footsteps, look/settings | done, verified by unit tests and a headless walk test |
| Save/load: versioned contract, autosave on interactions, host store | done, verified by unit tests and a headless save/load run |

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm dev            # http://127.0.0.1:5173
pnpm verify         # typecheck + tests + data + licences
pnpm smoke          # boot in Chrome, assert a drawn frame, save reports/smoke.png
pnpm bench          # 10-minute capture → reports/benchmark-<stamp>.json
```

On the Windows machine:

```powershell
pnpm windows:verify
```

That one command installs, verifies, builds the Tauri installer and runs the
benchmark. See `docs/WINDOWS_BUILD.md`.

## Layout

```
apps/desktop          Tauri 2 shell (TypeScript entry + Rust host)
packages/             shared-contracts, level-loader, narrative, gameplay,
                      audio-system, ui, game-runtime
crates/               native-core (saves/settings/diagnostics), reserved tools
assets/               source, runtime, manifests, licences, previews
levels/               one folder per chapter; *.level.json and *.dialogue.json
tools/                validation, asset checks, capture, build helpers
docs/                 architecture, budget, asset pipeline, level specs, ADRs
tests/                unit, integration, gameplay, assets
```

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | runtime dev server with the data plugin |
| `pnpm build` | production runtime build, data copied into `dist/data` |
| `pnpm preview` | serve the built runtime on :4173 |
| `pnpm typecheck` | project-reference typecheck across every package |
| `pnpm test` | contract, data, asset and gameplay tests |
| `pnpm validate:data` | every level and dialogue file against its schema |
| `pnpm validate:gltf` | Khronos validator over `assets/runtime` |
| `pnpm validate:licenses` | registry ↔ licence CSV audit |
| `pnpm generate:probe` | regenerate the pipeline probe GLB |
| `pnpm smoke` | boot in Chrome, screenshot, assert pixels |
| `pnpm walk` | drive the test course with real key events and assert movement |
| `pnpm save:check` | save, move, load in a real browser and assert the state came back |
| `pnpm bench` | frame-time capture and report |
| `pnpm capture:gpu` | capture the tent at viewpoint 21 on this machine's GPU and print the frame table |
| `pnpm windows:verify` | Windows: verify, package, benchmark |

## Capturing on a real GPU

CI captures run under a software rasteriser, so their frame numbers describe
SwiftShader and not the game. The same capture runs on a machine with a GPU, and
prints the same table, so the two can be compared directly:

```bash
pnpm capture:gpu
```

It builds nothing: it serves the production build and screenshots viewpoint 21,
the tent from the side its shadow falls on, then prints for that frame the mean
and standard deviation, the mean of the bottom half of the frame, the percentage
of pixels darker than 60, and the percentage darker than 24. The renderer string
and the device type are logged with it, so a software capture can never be
mistaken for a hardware one.

Point it at a specific Chrome with `ECHO_CHROME_PATH`:

```bash
ECHO_CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" pnpm capture:gpu
```

The same flags are used everywhere, so a GPU run needs no other change. If the
run has no GPU, `chrome://gpu` in that browser is the authority, not this tool.

## Contracts

Four JSON Schemas live in `packages/shared-contracts/src/schemas/`:
`level-manifest`, `asset-registry`, `dialogue`, `story-state`. They are strict
(no unknown fields) and are the normative definition; the TypeScript interfaces
mirror them and a test asserts the mirror holds.

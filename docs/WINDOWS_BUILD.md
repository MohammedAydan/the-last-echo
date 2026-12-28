# Windows: packaging and measurement

Everything below runs on the Windows development machine (Ryzen 5 5600H,
GTX 1650 4 GB, 24 GB RAM). None of it can run on the Linux build box.

## Prerequisites

- Node.js 22.24.0 and pnpm 12.31.0 (`corepack enable`)
- Rust stable 1.84+ with the MSVC toolchain (`rustup default stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools with the Desktop development with C++ workload
- WebView2 runtime (preinstalled on Windows 11; Evergreen installer otherwise)
- Chrome or Edge installed at the default location, for the benchmark runner

## The one command

```powershell
pnpm windows:verify
```

It runs, in order:

1. `pnpm install --frozen-lockfile`
2. `pnpm verify` — typecheck, 45 tests, level/dialogue validation, licence audit
3. `pnpm build` — production runtime build
4. `pnpm --filter @echo/desktop tauri:build` — NSIS installer and MSI
5. `pnpm bench --duration-ms 600000` — 10-minute capture at 1280×720

## Where the results land

| Artifact | Path |
|---|---|
| Installer | `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe` |
| MSI | `apps/desktop/src-tauri/target/release/bundle/msi/*.msi` |
| Benchmark report | `reports/benchmark-<timestamp>.json` |

## Reading the benchmark report

Check `environment.hardwareGpu` and `qualification.qualifiesAsTargetBenchmark`
before quoting anything.

- `true` — the capture ran on a GPU. `frames.avgFps` and `frames.low1PercentFps`
  are the numbers for that machine and that scene.
- `false` — the capture ran on a software rasteriser. The numbers prove the
  harness works and nothing else. The report says which renderer it saw.

VRAM and GPU frame time are not visible to a web page. Capture them with
PresentMon alongside the run:

```powershell
presentmon --process_name chrome.exe --output_file reports\presentmon.csv
```

## If the Tauri build fails

The three usual causes, in order of likelihood:

1. `webkit2gtk` / WebView2 headers missing — install the WebView2 runtime.
2. MSVC build tools not installed — `cargo build` fails in the `tauri` crate.
3. `frontendDist` mismatch — `pnpm --filter @echo/desktop build` must succeed
   before `tauri build`; the config points at `../dist`.

## Known gap

The Babylon comparison scene from plan Phase 0 has not been built. It needs the
same measurement this machine produces, so it belongs to the first session here
(see `docs/decisions/0001-phase-0-scope.md`).

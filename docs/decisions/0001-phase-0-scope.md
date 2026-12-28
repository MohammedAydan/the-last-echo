# ADR 0001 — Phase 0 scope and the environment boundary

Date: 2026-12-28
Status: accepted

## Context

The project is code-first and the plan gates all content production behind a
measured vertical slice. Phase 0 (plan section 12) is the repository and
technology spike: repo, pinned toolchains, Tauri host, PlayCanvas scene, Babylon
comparison scene, smoke tests, and a measurement report on the dev machine.

The build environment is Linux with no GPU, no Windows and no webkit2gtk-4.1
headers. It cannot produce a Tauri Windows bundle and cannot measure frame rate
on a GTX 1650.

## Decision

Build everything up to that boundary and stop there honestly:

1. The monorepo, toolchains, lockfile, contracts, validators, tests and CI are
   complete and runnable here.
2. The runtime boots and renders in headless Chrome; the smoke test asserts a
   non-blank canvas and saves a screenshot as evidence.
3. The benchmark harness is complete and runs here, but reports the renderer it
   measured and marks software-rendered captures as not qualifying.
4. The Tauri host (Rust commands, configuration, capabilities, icons) is written
   but not compiled here. The Windows machine compiles it with one command.
5. The Babylon comparison scene (plan Phase 0) is deferred: it needs a decision
   from a measured slice, and no measurement is possible in this environment.
   Recorded here rather than silently dropped.

## Consequences

- Nothing in this repository claims a performance number.
- `pnpm windows:verify` is the single command that finishes Phase 0 acceptance on
  the target machine: it verifies, packages and benchmarks.
- The Babylon comparison and the engine gate (plan section 2.6) remain open work
  for the first session on the Windows machine.

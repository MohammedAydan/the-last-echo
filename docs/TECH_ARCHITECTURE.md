# THE LAST ECHO — Technical Architecture

Status: Phase 0 (repository and technology spike). This document describes what
exists today, how the pieces fit, and what is deliberately not built yet.

The specification lives in `docs/STORY_BIBLE.md` (narrative canon) and
`THE_LAST_ECHO_Hybrid_Technical_Production_Plan_AR.md` (engineering plan). Where
this document and the plan disagree, the plan wins and this document is wrong.

## 1. Layers

| Layer | Technology | Responsibility |
|---|---|---|
| Game runtime | PlayCanvas Engine 2.25 + TypeScript | scene, camera, lighting, input, physics, spatial audio, level loading |
| Desktop host | Tauri 2 + Rust (`crates/native-core`) | window, saves, settings, diagnostics, content verification |
| Data contracts | TypeScript + JSON Schema | levels, assets, dialogue, story flags, benchmark reports |
| Tooling | Node 22 + pnpm 12 + tsx | validation, glTF checks, licence audit, capture |

The runtime never imports the Rust host directly. It talks to it through the
seven commands listed in plan section 3.4, each of which takes an identifier and
never a path.

## 2. Boot sequence

```
index.html
  └─ startRuntime()                      packages/game-runtime/src/start.ts
      └─ mountGame({ canvas })           packages/game-runtime/src/boot.ts
          1. fetch data/manifests/asset-registry.json
          2. validate it against asset-registry.schema.json
          3. fetch data/levels/<chapter>/<LEVEL>.level.json
          4. validate shape (JSON Schema) then references (asset registry,
             story triggers, interaction handlers, world bounds)
          5. build the scene from the manifest
          6. app.start()  → first frame
          7. publish window.__ECHO_APP__ status
```

Nothing renders before step 4 passes. A validation failure paints an error panel
listing every problem with its data path, and `window.__ECHO_APP__.state` becomes
`error` so the smoke test fails loudly.

## 3. Packages

| Package | Phase 0 contents |
|---|---|
| `@echo/shared-contracts` | branded IDs, level/asset/dialogue/story-flag/benchmark types, four JSON Schemas |
| `@echo/level-loader` | Ajv schema registry, asset resolver, two-stage level validation |
| `@echo/narrative` | registered story triggers, dialogue validation |
| `@echo/gameplay` | `IInteractable`, interaction registry, Phase 0 handler |
| `@echo/audio-system` | bus layout and mix profiles (no playback yet) |
| `@echo/ui` | subtitle cue model with RTL direction (no screens yet) |
| `@echo/game-runtime` | boot, scene builder, benchmark sampler and in-page API |

Dependencies point one way: runtime → loader/narrative/gameplay/ui → contracts.
`shared-contracts` depends on nothing.

## 4. Data, not code

Levels live in `levels/<chapter>/*.level.json` and the asset registry in
`assets/manifests/asset-registry.json`. They are fetched at runtime, not imported
into the bundle, so editing a manifest does not require a TypeScript change and
the browser build and the Tauri build serve byte-identical files. A small Vite
plugin (`tools/build/data-plugin.ts`) serves them at `/data/*` in development and
copies them into `dist/data/` at build time.

## 5. Coordinate convention

PlayCanvas is Y-up, right-handed, forward is −Z. Yaw is degrees clockwise around
+Y, so yaw 0 faces −Z and yaw −90 faces +X.

`worldBounds` in a manifest is the **full extent** of the play area on each axis,
centred on the origin, so a position is valid when `|x| ≤ x/2`, `|y| ≤ y/2`,
`|z| ≤ z/2`.

The plan's example manifest (section 5.4) uses `y: 700` for what reads as plan
depth. It is kept verbatim; the vertical extent is simply generous until the Giza
blockout is tuned. The example's `spawn.rotationY` was `90`, which under this
convention faces away from both placed entities; it is `-135` here so the example
level actually shows its contents. See `docs/LEVEL_SPECS/GIZA_FIELD_BASE.md`.

## 6. Contract rules

- Every ID that crosses a module boundary is a branded type (`LevelId`,
  `AssetId`, `EntityId`, …). `parseId` returns a `Result`, never throws.
- Schemas are strict: `additionalProperties: false`. A misspelled field is an
  error, not a silently ignored key.
- Asset runtime paths must match `assets/runtime/**.{glb,ktx2,ogg,wav,json}`;
  `..`, absolute paths and backslashes are rejected before any fetch.
- A level may only reference assets present in the registry. `requireReady`
  additionally refuses `pending` assets, which is what a release build uses.
- Story state has one write path: `applyStoryEvent`. Ending resolution is a pure
  function of that state (story bible section 10.8).

## 7. Save data

The shape comes from plan section 6.6 and lives in two places that agree:

- `packages/shared-contracts/src/schemas/save-game.schema.json` is the contract:
  a versioned envelope (`schemaVersion`, `savedAt`, `chapter`, `state`) around
  only the state worth keeping — player transform, story flags, recorder clips,
  the evidence log, the last safe point. Loose props and debris are rebuilt from
  the level file and never saved.
- `crates/native-core` owns the bytes: it validates the slot identifier, refuses
  a payload whose version it does not know, and writes with a temp file and a
  rename. Its JSON is camelCase, so one payload shape is read by Rust and by the
  TypeScript contract.

`packages/persistence` holds the parts that must not drift: `restoreSaveGame`
migrates an older payload (one registered step per version), validates it against
the schema, then against the rules a schema cannot state (the story block against
`story-state.schema.json`, unique clip ids, a selected clip that exists), and
refuses a save from a newer build rather than dropping fields it cannot see. A
save from another level is refused too: loading it would drop the player at
coordinates that mean nothing in this level.

`packages/game-runtime/src/save-runtime.ts` captures and applies state;
`save-stores.ts` picks the host store — the Tauri commands on desktop,
localStorage in a browser, memory in tests. A completed interaction is a safe
point and autosaves to the `auto` slot; `?load=<slot>` resumes at boot.
`pnpm save:check` proves the round trip in a real browser, including that a
corrupted slot is refused without moving the player.

Still open: save points at chapter ends, and the recorder's clips are carried in
the contract but the recorder runtime does not fill them yet.

## 7b. Sky and lighting

A level may name a sky in its optional `environment` block (`skyAsset`,
`skyIntensity`, `fallback`); the asset is an equirectangular `.hdr` in the
registry under `kind: "sky"`. The runtime generates the skybox cubemap and the
prefiltered lighting atlas from it with PlayCanvas `EnvLighting`, so PBR
materials get real image-based lighting instead of a gradient. Without the
block, or with `skyAsset: null`, the procedural sky is used.

`.exr` cannot be used: PlayCanvas 2.25 ships parsers for HDR, KTX2, Basis and
DDS, and no EXR parser.

## 8. Reserved crates

`crates/world-tools` and `crates/acoustic-tools` are empty on purpose. Plan
section 3.2 allows an offline generator only after a profiler shows the work does
not belong in TypeScript. Shipping an unused generator now would be noise.

## 8b. Player and camera (Phase 1)

`packages/gameplay/src/player/` holds the whole controller as pure logic:
movement speeds per stance and gait, acceleration, look with pitch clamping,
head bob, settings clamping, and collision. `packages/game-runtime/src/player-runtime.ts`
is the only file that touches the DOM: keyboard on window, mouse look only while
the canvas holds the pointer lock, and the lock released on blur so Alt+Tab never
leaves keys stuck down.

Collision is axis-aligned boxes behind a `CollisionWorld` interface. Ammo.js is
still the shipping backend per the plan; the controller talks to the interface,
so swapping in a physics-backed world later is a change in one file. Blockout
colliders live in the level manifest under `colliders`, are simpler than the
render meshes, and are validated (unique IDs, min below max, inside bounds).

`levels/test/TEST_COURSE.level.json` is the movement course: a clear lane to a
wall, a 0.2 m step, a 0.9 m platform that must block, and a low ceiling.
`pnpm walk` drives it in headless Chrome with real key events and asserts that
the camera moved, never crossed the wall, crouched, and stood back up.

## 9. What Phase 0 does not include

- No GLB assets beyond the generated pipeline probe. Placed entities render as
  stand-in volumes; the manifest, IDs and transforms are real.
- No player controller, interaction runtime, threat AI, recorder, audio playback
  or UI screens. Those are Phases 1–3.
- No Tauri build in this environment: the Linux side needs webkit2gtk-4.1
  headers, which are not installed. The Windows bundle is produced by
  `pnpm windows:verify` on the target machine.
- No performance numbers. Frame rate is measured only on the GTX 1650 machine;
  a software-rendered capture is recorded but marked as not qualifying.

## 10. Testing strategy

| Layer | Test | Command |
|---|---|---|
| Contracts | schema accept/reject, typed-vs-schema parity | `pnpm test` |
| Level semantics | unknown asset, out-of-bounds, duplicate IDs, unregistered triggers | `pnpm test` |
| Asset resolution | registry lookup, path traversal, pending assets | `pnpm test` |
| Dialogue | unique line IDs, unknown flags, echo speaker rules | `pnpm test` |
| Repository data | every manifest and dialogue file on disk | `pnpm test` |
| Assets | GLB container, Khronos validator, registry readiness | `pnpm test` |
| Runtime | boots in Chrome, draws frames, non-blank canvas, screenshot | `pnpm smoke` |
| Performance | 10-minute capture with GPU identification | `pnpm bench` |

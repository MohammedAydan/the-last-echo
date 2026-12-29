# ARCHITECTURE — THE LAST ECHO

How the codebase is built. It states the layers, what each one may and may not do,
and how a library is added. It is a working document: if a change contradicts it,
either the change is wrong or this file is out of date, and the pull request says
which.

## 1. The layers

| # | Layer | Language | May use | Must never use |
|---|---|---|---|---|
| 4 | The game — `apps/`, `levels/`, `assets/` | JSON + a thin TS entry | `@echo/kit`, `@echo/adapter-playcanvas` | a core library directly, the engine directly |
| 3 | Framework — `@echo/kit` | TypeScript | core libraries, the adapter | the engine |
| 2 | Adapter — `@echo/adapter-playcanvas` | TypeScript | the engine, core libraries | anything above it |
| 1 | Core libraries — `@echo/*`, `crates/*` | Rust→WASM or TypeScript | other core libraries, downward only | the engine, the adapter, the kit, the game |

What follows from the table:

- **A core library never imports the engine.** Not PlayCanvas, not Babylon, not a
  `canvas`. If a library needs to know what the engine thinks, the caller passes it
  in as plain data.
- **`@echo/adapter-playcanvas` is the only package that imports PlayCanvas.** CI
  enforces this; if the `lib boundary` job fails, the fix belongs in the library.
- **Dependencies point down only.** A library may not depend on something that
  depends on it, and a core library never depends on `kit`.
- **The game is data.** A new behaviour is a library change plus a manifest field,
  not a new function inside `apps/`. If a game fix needs code that no library owns,
  the library is what is missing.

## 2. The language rule

**Rust→WASM** where the work is compute: maths over many objects per frame, spatial
queries, terrain sampling, rule evaluation across a whole scene. One crate runs
natively in CI and as WASM in the browser, so the validator that checks a scene in
microseconds in CI is the same code the game runs at runtime. One implementation,
no drift.

**TypeScript** where the work is composition: describing a scene, wiring systems,
turning raw input into intent, save documents, UI models, state machines. There is
nothing to make fast, and a WASM boundary would only add serialisation and a build
step.

The test when choosing: *does this code touch numbers many times per frame, or walk
a whole scene?* Rust. Does it move data between things? TypeScript.

A package may land in TypeScript and be ported to Rust later. The port keeps the
test suite unchanged and has to pass against both, and the TypeScript version is
deleted in the pull request that makes the Rust one green. Moving working code is
not a rewrite, and the oracle must never change in the same commit as the thing it
checks. This is how `terrain` and `support` start.

### The WASM boundary

- Crates build for `wasm32-unknown-unknown` with `wasm-bindgen`, and declare
  `crate-type = ["cdylib", "rlib"]` — cdylib for the artifact, rlib so `cargo test`
  links the code natively.
- Crates are private to the workspace. Nothing is published.
- A wasm-backed library is the crate in `crates/<name>`. A thin `@echo/<name>`
  package is added only when the game needs a typed TypeScript API: it loads the
  artifact and re-exports it, and owns no logic the crate could own.
- Everything crossing the boundary is plain data: numbers, strings, `Float32Array`,
  and `serde` structs. No closures, no engine objects, no DOM nodes.

## 3. Build or reuse

Every package states the call. Rebuilding something that already exists well is
waste; being constrained by a library that does not fit is worse.

| Package | Lang | Owns | Never | Reuses | What we build |
|---|---|---|---|---|---|
| `geometry` | Rust | hot-path vector/matrix/transform maths, AABB and OBB, BVH build, ray and overlap queries, frustum tests | scene graph, asset formats, engine objects | `glam` for linear algebra, `parry3d` for BVH and shape queries | the wasm ABI and the query surface the game needs |
| `support` | Rust | "what is under this point": resting height and orientation, stack settling for a placement pass | a physics world, its own colliders, engine raycasts | `parry3d` queries over a snapshot passed in | the rule itself |
| `terrain` | Rust | heightfield sampling, clipmap and LOD selection, detail density distribution, slope and normals | mesh upload, textures, materials | `noise` for the field, `glam` | clipmap, density policy, LOD policy |
| `validate` | Rust | authoring rules — scale, support, licence, material-on-surface, duplicate ids — each returning an issue with a data path | JSON Schema validation, mutating or "fixing" data | `serde_json`; issues mirror `ContractIssue` | the rules |
| `physics` | Rust | a narrow deterministic layer over Rapier: fixed-step config, character controller, collision layers, world snapshot export | a second engine, engine objects, gameplay decisions | `rapier3d` | the API surface, determinism, the snapshot format |
| `scene` | TS | the declarative scene description and its resolver: nodes, world transforms, groups, ordering | rendering, loading, engine types, anything else | nothing exists | the format and the resolver |
| `assets` | TS | asset ids, registry lookup, licence records, LOD choice, manifest diffing | fetching, decoding, uploading, runtime network | glTF Transform offline (already a dependency), ajv for the registry schema | registry and policy |
| `input` | TS | action maps, rebinding, deadzones, axis and gesture composition | engine input, DOM listeners | nothing engine-neutral that is good | the mapping layer |
| `ui` | TS | subtitle, HUD and diegetic state models | layout, DOM, CSS, engine UI nodes | grows out of the current `packages/ui` | the models |
| `save` | TS | save document, versioning, the migration chain | file IO, crypto primitives | grows out of the current `packages/persistence`; `native-core` does the IO | migrations |
| `audio` | TS | buses, mix policy, ducking, cue scheduling, occlusion policy | decoding, playback nodes, the engine | grows out of the current `packages/audio-system` | the policy layer |
| `loop` | TS | fixed-step accumulator, system order, time scale, pause | rendering, engine callbacks | nothing | the loop |
| `material` | TS | material descriptors, surface assignment policy, texture channel intent | creating engine materials, sampling textures | nothing | the descriptors |
| `lighting` | TS | sun, ambient and exposure model, and the shadow budget: which lights cast, texel density, extent and cascade policy | creating lights, shadow maps | nothing | the policy |
| `kit` | TS | the declarative game definition, systems, lifecycle, wiring | engine imports, business rules | the core libraries and the adapter | the framework |
| `adapter-playcanvas` | TS | every engine object: materials, lights, cameras, meshes, input events, audio nodes | rules, validation, gameplay decisions | PlayCanvas | the binding |

Packages that stay as they are: `shared-contracts` (types and JSON Schema),
`level-loader`, `narrative`, `gameplay`. `apps/desktop` keeps the Tauri host;
`crates/native-core` keeps filesystem and save IO.

Two packages were folded into others rather than created. `shadows` goes into
`lighting`: a shadow budget without the light that casts it is an artificial split,
and the shadow bugs so far have all been sun, extent and texel-density problems.
A separate `events` package is not worth having until a second consumer exists;
`kit` owns the bus for now. There is deliberately no `math` package: `glam` is the
maths, and `geometry` is the part the game calls.

## 4. Adding a library

1. Copy `packages/_template` (TypeScript) or `crates/_template` (Rust→WASM).
2. Rename the package and the directory.
3. Write the README first: the one problem it solves, and what it explicitly does
   not do. If the second list is empty, the library is too broad.
4. Write the test before the implementation. Every rule in the library gets a test
   that fails without it, and every edge case that has bitten the game — a zero
   vector, a NaN, a boundary that only touches — gets its own.
5. Mark it `"library": true` in its `package.json`. That one flag is what the
   matrix guard, the root `vitest` config and this document all read: a library is
   typechecked and tested by its own named job, and the root aggregate excludes it,
   so nothing runs twice. Do **not** add it to `tsconfig.build.json`; `lib matrix`
   fails if you do. `packages/_template` already carries the flag.
6. Add it to the `libraries` workflow matrix. The `lib matrix` job fails until you
   do, so a new library cannot arrive untested.
7. If the library takes a dependency, the README says what it is, what it replaces,
   and why we are not writing that part ourselves. No dependency arrives silently.

## 5. What a library ships

- `package.json` (TS) or `Cargo.toml` (Rust) with a test that runs on its own.
- A README that states the problem, the non-goals, the test command, and the
  dependency call.
- Strict tests, runnable alone:
  - TypeScript — `pnpm --filter @echo/<name> test`
  - Rust — `cargo test -p <name>` and `wasm-pack test --node crates/<name>`
- Types on every exported value. `any` is not exported from a library.
- No engine import, no `@echo/kit` import, no `@echo/adapter-*` import.

## 6. Order of work

Libraries land bottom-up, because each one is tested against the ones below it:

`geometry` → `support`, `terrain`, `physics`, `validate` → `scene`, `assets`,
`material`, `lighting`, `input`, `audio`, `ui`, `save`, `loop` →
`adapter-playcanvas` → `kit` → the game.

A library is finished when its own tests pass, its README is true, and nothing above
it is needed to test it.

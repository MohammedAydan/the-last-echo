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
| `terrain` | Rust | heightfield sampling, noise, the relief and cut-floor heights | mesh upload, textures, materials, tessellation (see section 7) | `noise` for the field, `glam` | the height functions and, later, CDLOD |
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
| `kit` | TS | conventions first: the scene schema, the validation contract, and a runner that wires one slice (section 5) | engine imports, business rules, a general framework before a second slice needs one | the core libraries and the adapter | the wiring one slice needs, and no more |
| `adapter-playcanvas` | TS | every engine object: materials, lights, cameras, meshes, input events, audio nodes | rules, validation, gameplay decisions, and everything in the never-wrap list (section 6) | PlayCanvas | the binding |

Packages that stay as they are: `shared-contracts` (types and JSON Schema),
`level-loader`, `narrative`, `gameplay`. `apps/desktop` keeps the Tauri host;
`crates/native-core` keeps filesystem and save IO.

Two packages were folded into others rather than created. `shadows` goes into
`lighting`: a shadow budget without the light that casts it is an artificial split,
and the shadow bugs so far have all been sun, extent and texel-density problems.
A separate `events` package is not worth having until a second consumer exists;
`kit` owns the bus for now. There is deliberately no `math` package: `glam` is the
maths, and `geometry` is the part the game calls.

## 4. The scene format — the only thing designed up front

Everything else here waits for a second consumer. The scene format is the
exception, because its invariants are cheap now and expensive to retrofit. They
come from decisions other engines got wrong once and paid for: Godot replaced
integer ids with string UIDs in 4.0, and Frostbite's "three schemas" talk is the
reference for keeping storage and runtime forms apart.

1. **Stable string ids** for every object and every reference. Never an array index.
2. **Defaults omitted**, so a diff shows intent rather than noise.
3. **Storage form separate from runtime form**, with a deterministic bake between
   them. Storage is mergeable and versioned; runtime is flat and packed.
4. **A schema version and a migration path from day one.**
5. **References validated at author time and at build time** — never at load time in
   a shipped build.
6. **Merge granularity smaller than the file.**

### Where the current level format stands

Audited on `GIZA_FIELD_BASE.level.json`:

| Invariant | Today |
|---|---|
| 1 stable string ids | **holds** — 119 entities, every id a string, branded types in `shared-contracts` |
| 2 defaults omitted | **fails** — 350 optional fields written out across the entities, including `"interactive": false` on props that are not interactive |
| 3 storage vs runtime, with a bake | **fails** — the manifest is parsed at boot; there is no bake step and no separate runtime form |
| 4 version and migration | **half** — `schemaVersion: 1` is required and validated; there is no migrator |
| 5 validated before load | **half** — CI runs `validate:data`, and the shipped runtime validates again at load |
| 6 merge granularity | **fails** — one 36 KB file holds entities, structures, audio zones, triggers and colliders |

The gap list is recorded here. It is not authorisation for a rewrite: each of the
four failures needs its own decision, and two of them (3 and 6) change the authoring
workflow, not just the file.

The pipeline that closes 2, 3 and 4 is designed in `docs/LEVEL_DATA.md`: migrate,
validate, bake, load. Two of the six are recorded as decisions rather than work.
Invariant 5 stays as it is — the shipped runtime re-validates on load, and a game
that loads one level once pays a millisecond for a check that would otherwise be a
crash on a player's machine. Invariant 6 is deferred because the team size does not
justify it yet: one 36 KB file is a real problem when two people edit the same level
in the same week, and that is not today. Revisit it then.

## 5. The framework is conventions first

`@echo/kit`'s first release is not a framework. It is the scene schema, the
validation contract, and a small runner that wires the libraries in the order one
vertical slice needs. It becomes a framework when a second slice forces the same
wiring twice.

The failure mode this avoids is specific. A general engine built ahead of the game
that needs it has no forcing function, and the tools end up beautiful and unused:
Our Machinery shut down a well-engineered general engine for exactly that. Sandi
Metz's rule holds at the library level too — duplication is cheaper than the wrong
abstraction, and two call sites that look alike are not yet one abstraction.

## 6. The adapter's non-goals

One module imports PlayCanvas; everything else talks to our types. The adapter does
not wrap:

- entity and transform lifetime,
- the renderer,
- asset loading and decoding,
- the render loop.

These are where a shim is full of incorrect assumptions about data structures,
calling conventions and lifetime, and where those assumptions propagate — Bungie's
GDC 2015 account of leaky shims is the reference, and the point is the cost of
removing one late. A library that needs the engine in order to be tested means the
seam is in the wrong place. That is the test; the fix is in the library.

## 7. Terrain: decided, not yet built

Terrain is noise and relief today. When it becomes more, the technique is **CDLOD**
(Strugar 2010): a quadtree of regular grids, one mesh, displacement in the vertex
shader from a heightmap, and LOD transitions handled by morphing in the vertex shader
rather than swapping meshes.

Not a geometry clipmap. Clipmap levels are square and concentric, and this world is a
long thin strip — 800 × 120 m — so large levels would spend half their area on empty
space beyond the short axis. A quadtree subdivides only where the camera is, and the
morph closes the crack between rings by construction, so there are no skirts; skirts
show as a visible line when the camera is near the ground.

For this world: heightmap 3200 × 480 at 0.25 m per texel (about 3 MB at 16-bit),
leaves of 8 × 8 m with 32 × 32 quads, quadtree depth 7, morph band 15% of the LOD
distance, one chunk per visible node. Below a 10% band you get popping; well above it
you lose detail.

Two risks, recorded rather than discovered later. The morph needs a **custom vertex
shader**, which PlayCanvas does not give us for free, so this is the first place we
write a shader chunk and that is a decision, not an accident. And popping returns if
the band is tuned too narrow. Two things to measure before implementing: the real
height range of the terrain, which sets near and far and the morph distances, and
whether the 120 m width has a slope, which affects how the tree is oriented.

## 8. What this is not

Two things the research confirmed rather than changed. Content validation in CI is
standard practice, not excess — Splash Damage run naming, blueprint and asset
validation in CI, and Epic ship a headless Data Validation plugin — so `@echo/validate`
being first was right. And we are extracting these libraries from a working game
rather than designing them from nothing. That is the defensible position, and it is
not permission to design ahead of the game.

## 9. Adding a library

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

## 10. What a library ships

- `package.json` (TS) or `Cargo.toml` (Rust) with a test that runs on its own.
- A README that states the problem, the non-goals, the test command, and the
  dependency call.
- Strict tests, runnable alone:
  - TypeScript — `pnpm --filter @echo/<name> test`
  - Rust — `cargo test -p <name>` and `wasm-pack test --node crates/<name>`
- Types on every exported value. `any` is not exported from a library.
- No engine import, no `@echo/kit` import, no `@echo/adapter-*` import.

## 11. Order of work

Libraries land bottom-up, because each one is tested against the ones below it:

`geometry` → `support`, `terrain`, `physics`, `validate` → `scene`, `assets`,
`material`, `lighting`, `input`, `audio`, `ui`, `save`, `loop` →
`adapter-playcanvas` → `kit` → the game.

A library is finished when its own tests pass, its README is true, and nothing above
it is needed to test it.

## 7. The merge gate

`main` is protected. A merge needs every required check green **on the current
tree**: the protection is strict, so a branch that is behind `main` is rebased
first and its checks run again. Admins are included, which is the point — a gate
the person merging can walk through has never been trusted.

Required contexts, by name:

- `typecheck, tests, data and assets`
- `lib matrix`, `lib boundary`
- one `lib ts @echo/<name>` per TypeScript library, one `lib rust`/`lib wasm` per crate

`build the web bundle` and `deploy to Pages` are not required: they only report on
`main` pushes, and a required check that never reports on a pull request blocks
every pull request forever.

**The Windows bundle is not required and does not run on pull requests.** It
takes nine to eleven minutes and it blocked the work, so it runs on `main` after
a merge and on demand. Its own concurrency group means the next merge cannot
cancel a run in flight: a cancelled run is a break nobody sees.

That leaves one hole, and it is a process rule rather than a setting: **a red
`Tauri Windows bundle` on `main` stops the queue.** It is reported the moment it
is seen, it is fixed before the next merge, and it runs manually before any
release. A Windows break that rides along unnoticed across several merges is the
failure this rule exists to prevent.

Two habits that keep the gate honest:

- Rebase onto `main`; do not merge `main` into a branch. Never hand-merge
  `pnpm-lock.yaml` — regenerate it with `pnpm install --lockfile-only`, then
  prove it with `--frozen-lockfile`. A hand-merged lockfile takes down every job
  in both workflows.
- A fuzzy patch that "applies" is not a patch that landed. `patch -F` can drop a
  hunk into a place that compiles and does not work; apply strictly, and when a
  patch conflicts, resolve it by hand against what it meant.

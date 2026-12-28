# AGENTS.md — THE LAST ECHO

## Project intent
Build a Windows-first, first-person psychological horror game. The project is code-first. Source files, JSON level manifests, story data, and asset manifests are the source of truth. Editors are used for inspection and controlled asset authoring, not as the only place where game logic or level layout exists.

## Frozen technical direction (provisional until the vertical-slice gate)
- Game runtime: PlayCanvas Engine + TypeScript.
- Desktop shell: Tauri 2.
- Native host: Rust.
- Rendering baseline: WebGL2. WebGPU is optional and capability-gated.
- Physics: PlayCanvas built-in Ammo.js physics for the initial build. Do not add Rapier/Havok as a second physics engine unless the technical lead approves a migration.
- Assets: GLB/glTF 2.0.
- DCC: Blender + Python automation.
- Asset optimization: glTF Transform CLI.
- Asset validation: Khronos glTF Validator.
- Asset source formats must be preserved in `assets/source`; runtime versions go in `assets/runtime`.

## Required reading
Before changing anything, read:
- `docs/STORY_BIBLE.md`
- `docs/TECH_ARCHITECTURE.md`
- relevant `docs/LEVEL_SPECS/*`
- `assets/licenses/ASSET_LICENSES.csv`

## Non-goals for version 1
- No 50x50 km open world.
- No multiplayer.
- No full survival crafting/economy simulation.
- No runtime model downloads from third-party websites.
- No unlicensed scans or ripped assets.
- No duplicate physics engines.
- No custom Rust renderer.
- No external analytics or telemetry uploads.

## Story canon
- The Archive, Listener, secret fictional rooms, and incidents are fictional.
- Do not claim that the game depicts a discovered tunnel network under real pyramids or temples.
- Do not invent historical translations or attribute fictional curses/rituals to Ancient Egyptians.
- Do not change character ages, motivations, timeline, endings, or the canonical truth without a documented narrative proposal.
- Dialogue is modern, natural Egyptian Arabic. Do not write accents phonetically in a way that harms readability.

## Architecture rules
- Keep gameplay logic out of the rendering bootstrap.
- Use stable IDs for levels, assets, interactables, audio events, and story flags.
- Use TypeScript interfaces and JSON Schema for data exchanged between modules.
- Keep Rust IPC commands narrow, typed, and capability-limited.
- Do not accept arbitrary absolute paths from the frontend.
- Do not move a performance-critical function to Rust/WASM unless a profiler identifies it as a bottleneck and a benchmark demonstrates improvement.
- Avoid per-frame allocations in hot paths.
- Every runtime asset must have a manifest entry and a successful validation report.

## Asset licensing rules
- Every third-party asset must have a completed license record before it enters the runtime build.
- Record source URL, creator, license, license URL, download date, proof file, modifications, and attribution text.
- Prefer CC0 for shared/common assets.
- CC BY requires attribution.
- Do not use NC, ND, Editorial, or unclear licenses in a commercial build without explicit legal review.
- Fab assets may be embedded in the game under the applicable license, but must not be redistributed as standalone source files.
- Never infer a license from the fact that a download button exists.

## Level authoring rules
- All placement is described in a level manifest.
- Each placed object has a unique ID and known asset ID.
- Every story trigger is registered in narrative data.
- Do not put essential quest logic in an editor-only object with no source representation.
- Use colliders simpler than render meshes.
- Use LODs and instancing for repeated environment assets.

## AI agent workflow
1. Read source and related specs.
2. Write a short plan and list files to change.
3. Implement only the assigned scope.
4. Add/adjust tests.
5. Run typecheck, unit tests, and relevant asset validators.
6. Report exactly what changed and what was not tested.
7. Request review; do not self-approve licensing or performance claims.

## Git rules
- One feature/agent per branch.
- Do not modify the same core files from two agents concurrently.
- No force-push to shared branches.
- No merge while checks are failing.
- Keep large binary files out of normal Git history; use the agreed asset storage/Git LFS process.

## Definition of Done
A task is complete only when:
- expected behavior is implemented;
- code is typed and formatted;
- tests pass and their actual output is reported;
- errors and null cases are handled;
- asset IDs and licenses are valid if applicable;
- no unexplained performance regression exists;
- affected documentation is updated;
- no unsupported feature or fake test result is claimed.

## Performance rules
- Target 60 FPS at 1080p is a measurement target, not a guarantee.
- GTX 1650 4GB is the baseline development GPU.
- Every new effect or asset batch must be profiled in a representative scene.
- Record average FPS, 1% low, CPU/GPU frame time, RAM, and VRAM.
- Prefer baked lighting, modest texture sizes, LOD, instancing, and culling.
- Do not enable ray tracing or high-cost volumetrics as defaults.

## Task template

```yaml
id: GAME-000
owner: gameplay-agent
objective: "One observable outcome"
inputs:
  - docs/TECH_ARCHITECTURE.md
outputs:
  - packages/gameplay/example.ts
acceptance:
  - "A reproducible behavior"
tests:
  - "Relevant test command"
constraints:
  - "No unrelated dependencies"
```

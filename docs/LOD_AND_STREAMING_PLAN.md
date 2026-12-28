# THE LAST ECHO — LOD, streaming and draw-cost plan

Status: plan for approval. Nothing here is built yet.
Author: technical lead. Numbers marked "measured" come from this Linux box with no GPU
(SwiftShader). They describe the shape of a change, not the GTX 1650.

---

## 1. What we are building, and in what order

Four systems, each useful alone, each cheaper to build once the one before it exists:

1. **Per-object LOD** — full detail near, reduced mid, billboard far, switched on
   screen-space size.
2. **Zone streaming** — ground and props load and unload by player position.
3. **Shadow distance and effect tiers** — shadows, SSAO and post effects fade with
   distance instead of running at full cost over the whole scene.
4. **Occlusion culling** — what is not visible is not drawn.

The order above is also the build order, and it is deliberate: LOD is what makes
streaming affordable (a streamed zone is only cheap if its far objects are cheap), and
both are what make effect tiers worth having. Occlusion comes last because it needs the
zone grid to have something to cull against.

**Before any of it: instrument.** The first pull request is telemetry only — draw calls,
triangles submitted, resident asset bytes, and frame time, recorded per frame and dumped
by the harness. Optimising without those numbers is guessing, and the four systems above
can each be made to look good or bad depending on which number you stare at.

## 2. What the scene costs today (measured on main, `c3b6330`)

| Thing | Number |
|---|---|
| Runtime binaries in the repo | 113 files, 81 MB |
| — environment (`env/`, incl. 4 skies at 5–6 MB each) | 38 MB |
| — materials (10 GLBs, 2k textures) | 30 MB |
| — props | 8.7 MB |
| — audio | 5.1 MB |
| Triangle count across all 43 modelled assets | 102k total; largest single asset 29.8k (`env.boulder.desert`) |
| Props | 29 assets, 62k tris total, 2.1k average, 4.1k max |
| Entities in the Giza level | 71, each naming one `asset` |
| Frame time here (software renderer, 1280×720, post forced on) | ~2.7 s/frame |

Two conclusions fall out of that table and they set the whole plan:

- **The triangles are not the problem.** 102k triangles is nothing for a 1650. What costs
  is the number of draw calls, the material count, and the texture memory behind them.
- **The materials are the resident floor.** 10 material GLBs carry 2k textures that every
  zone shares. 2048×2048 RGBA decodes to 16 MB each in VRAM; ten of them is 160 MB before
  a single prop is drawn. This is the single largest cost in the project and streaming
  cannot touch it, because the textures are shared by everything.

So the plan has a fifth, unglamorous item that outranks the other four:
**drop material textures to 1k except the sand and the ground detail** (16 MB → 4 MB per
material, 160 MB → 40 MB of VRAM). That is one build flag in the library pipeline and it
buys more than LOD will.

## 3. LOD: tiers and the switch metric

### Tiers

Per asset, four tiers, each with a triangle budget rather than a ratio, so the cost of a
tier is known before it is built:

| Tier | Budget | Used for |
|---|---|---|
| L0 | the asset's own triangle count (props ≤ 4.1k, env ≤ 29.8k) | near, full PBR |
| L1 | 50% of L0, floor 600 | mid |
| L2 | 25% of L0, floor 300 | far, flat-ish shading still reads |
| L3 | 2 triangles (billboard impostor) | distance |

A prop whose L0 is already under 600 triangles skips L1 and goes straight from L0 to L2.
Nothing in the library is currently that small, but the hero prop will be.

### Switch metric: projected screen height, not distance

The switch value is the object's bounding-sphere diameter projected to pixels:

```
pixels = (diameter / distance) * (viewportHeight / (2 * tan(fov / 2)))
```

Thresholds, in pixels of projected diameter:

| Switch | Threshold |
|---|---|
| L0 → L1 | 220 px |
| L1 → L2 | 90 px |
| L2 → L3 | 30 px |

Why screen-space and not distance: a 30 cm trowel at 3 m and a 5 m boulder at 50 m should
both be at full detail, and a raw distance switch cannot express that. Screen-space size
also survives a change of field of view or aspect ratio, which the capture harness varies.

Two guards against flapping, both required:

- **Hysteresis**: each threshold has a 12% band — switch up at 220 px, back down at 194 px.
- **Dwell**: a tier cannot change again for 250 ms, so a player walking along a boundary
  cannot make the same object swap every frame.

### Where LOD variants come from

Generated at build time from the source GLB, in the library pipeline that already exists
(`tools/assets/src/build-library.ts`, gltf-transform already a dependency):

- L1 and L2 by `simplify` with an error tolerance and the triangle budget above, then
  `weld` and the same texture cap as L0. Deterministic: same input, same output, recorded
  in the asset catalog with the resulting triangle count.
- L3 is an impostor: the asset is rendered offline from 8 yaw angles at a fixed pitch by
  the capture tool, into a single atlas PNG per asset, drawn as one camera-facing quad.
  The offline render uses the same lighting profile as the level, so the billboard is
  baked warm; it is then tinted per frame by ambient intensity so it does not stay warm at
  noon. Billboards are unlit — an unlit impostor cannot disagree with the tone curve.

Authored override: the registry entry may carry an explicit `lod` block with its own
paths, for anything where generated decimation reads badly. The generator writes the
generated ones; the manifest wins when both exist.

### What the registry gains

```json
"lod": {
  "l1": { "runtimePath": "...", "triangles": 2050 },
  "l2": { "runtimePath": "...", "triangles": 1024 },
  "l3": { "runtimePath": "...", "atlas": true, "angles": 8 }
}
```

Additive and optional. A registry entry without `lod` simply never switches, which is the
correct behaviour for the sky, the materials and anything still pending.

## 4. Zone streaming

### Zones in the level manifest

```json
"zones": [
  {
    "id": "cut-north",
    "bounds": { "center": [0, 0, -18], "size": [40, 12, 30] },
    "loadRadius": 45,
    "unloadRadius": 62,
    "entities": ["crate-01", "crate-02", "ladder-01"],
    "audioZones": ["dig-floor"]
  }
]
```

- Every entity belongs to exactly one zone. The validator enforces it: an entity named by
  no zone, or by two, fails `validate:data` with its own error code. That check is the
  reason this schema change is mine to write.
- `bounds` is an axis-aligned box. `loadRadius`/`unloadRadius` are horizontal distances
  from the player to the box, with a gap between them for hysteresis. Defaults if omitted:
  box diagonal × 1.2 and × 1.6.
- Zones are authored, not computed. A dig site has a shape a level designer knows; a
  clustering algorithm will cut a trench in half.

### Residency rules

- A zone is **resident** when the player is inside `loadRadius`; it is **dropped** beyond
  `unloadRadius`.
- At most **one zone load in flight** at a time, and at most **8 MB of decoded asset per
  frame** from the streamer, so a load can never become a frame spike. A load that cannot
  fit is queued, not skipped.
- The **next zone along the player's heading** is prefetched when the player is within
  `loadRadius + 25 m` of it. Prefetch is what keeps a boundary crossing invisible.
- Colliders for a dropped zone are **kept as data** (they are a few hundred bytes each),
  so physics does not change under the player's feet and the recorder cannot fall through
  a floor that unloaded.

### What happens at a boundary so nothing pops

Three things, in order of importance:

1. The thing being loaded is at the far end of the view, where LOD has already reduced it
   to a billboard or an L2. A zone appearing at 45 m does not appear at full detail.
2. The incoming zone's materials are the shared library materials, already resident, so
   the load is geometry only — no texture hitch, no shader compile.
3. Anything that must still fade (a prop that has no LOD because it is authored) fades in
   over 0.4 s from the billboard that was already standing in for it.

If a load is late — disk slow, decoder busy — the billboard stays up. That is the failure
mode we want: a slightly flat object, not a hole.

## 5. Shadow distance and effect tiers

- **Shadows**: only casters within 45 m of the camera are submitted to the shadow pass.
  Beyond that the shadow map has no resolution to show anything anyway; the cost is pure
  waste. The distance is a quality setting, defaulting to 45 m.
- **SSAO**: screen-space, so it is already distance-independent in cost, but its radius
  contributes nothing past ~25 m. Disable it when the camera is above a threshold height
  or when the quality tier is below "high".
- **Post (bloom, TAA)**: a quality tier, and the tier is chosen by an **auto** mode that
  reads the measured frame time over the last 120 frames: under 16 ms stays high, 16–24 ms
  drops to medium (TAA off, bloom on), over 24 ms drops to low (post off, shadows at 30 m).
  Auto is a setting, not a surprise: the HUD can show which tier is active, and the
  harness records the tier with every frame.
- A **software renderer never enters auto-tiering**: it is pinned to the capture tier, so
  a SwiftShader run stays comparable between builds.

## 6. Occlusion culling

Frustum culling already happens and is free. The real win is not drawing what is behind
the trench wall, and there is no hardware occlusion query exposed in this engine version,
so:

- The zone grid doubles as a visibility cell grid. At build time, each cell records which
  zones and which entity groups are visible from it (rays from a 3×3×1 sample grid inside
  the cell to the bounding box of each candidate, against the level's collider geometry).
- At runtime the player's cell selects a precomputed visibility set; anything outside it
  is not submitted, on top of frustum culling.
- Baked, so it costs one lookup per frame. It goes stale only when the level geometry
  changes, which is a build-time concern and lands in the same validator pass that checks
  zones.

This is the last system to build, and the one I would cut first if the schedule tightens:
LOD plus streaming plus the material fix is most of the win.

## 7. What it costs in memory

Current, all resident: 81 MB of files, of which 30 MB is shared material textures that
stay resident no matter what.

| Configuration | Files resident | Decoded texture VRAM (est.) |
|---|---|---|
| Today | 81 MB (everything) | ~160 MB (10 × 2k) |
| Materials at 1k, nothing else changed | 81 MB | ~40 MB |
| Materials at 1k + zones (one zone + prefetch) | ~52 MB | ~40 MB |
| Above + LOD variants on disk | ~58 MB on disk (LOD adds ~7 MB of decimated geometry and impostor atlases) | unchanged at runtime; LOD tiers are smaller than L0 |

LOD variants cost disk, not memory: only the tier in use is decoded, and L1/L2/L3 are
smaller than L0 by construction. The billboard atlases are the one new runtime cost —
eight angles at 256 px is 0.5 MB per asset decoded, and only for assets actually in a
resident zone.

## 8. What we measure, and what we will not claim

Extend the harness (it already records frame time, 1% low, memory and the renderer
string):

- draw calls, triangles submitted, resident asset bytes, resident zone count, active LOD
  tier histogram — per frame.
- a **tier sweep**: one camera path that walks from 5 m to 80 m, capturing the same object
  at each LOD boundary, so the switch is visible in pixels and not only in a log.
- a **zone crossing**: a walk from one zone to the next with the streamer log, proving the
  load happened behind a billboard and never in front of the player.

All of it runs on SwiftShader here. The numbers will be terrible in absolute terms — about
2.7 s per frame today — and they are still useful: the ratio between "everything resident"
and "streamed, LOD'd, shadow-limited" is what tells us whether the design works. What we
will not do is present a SwiftShader number as a hardware figure, and the harness already
refuses to: every report carries the renderer string and `hardwareGpu: false`.

He tests on the 1650. What I would ask him to run, when there is something to run:
the tier sweep and the zone crossing, with the harness reporting the tier histogram
alongside frame time, so a regression in the look is distinguishable from a regression in
the cost.

## 9. Risks

| Risk | What we do about it |
|---|---|
| LOD pop reads as a glitch to him, who judges by the frame | Switch thresholds are tuned against captures at the boundary, not in the abstract; billboards are lit to match, not left unlit-warm |
| Impostor lighting disagrees with the dawn | Per-frame ambient tint on the billboard; a capture at three times of day proves it |
| Streaming causes a hitch at a boundary | One load in flight, 8 MB/frame budget, prefetch ring, billboard stays until the real thing is up |
| Zone authoring is tedious and gets skipped | The validator fails a level with unzoned entities, so it cannot be skipped |
| Shadow distance visibly cuts shadows | 45 m is beyond the point where the shadow map has resolution; a capture at the limit proves it |
| Auto-tiering makes his frames inconsistent between sessions | Auto is opt-in per session, the active tier is recorded, and the harness pins the tier so captures stay comparable |

## 10. Not in this plan

- No change to the renderer's look. The post pipeline, the sky and the materials stay with
  the visuals agent.
- No new asset pulls. LOD variants are derived from assets already licensed and in the
  repo; anything new still goes through the licence and validator pipeline.
- No GPU measurement from this box, ever.

## 11. Sequencing

| Step | Owner | Deliverable |
|---|---|---|
| 0 | technical lead | telemetry: draw calls, triangles, resident bytes, tier histogram |
| 1 | technical lead | manifest: `zones`, registry `lod` block, validator errors, tests |
| 2 | asset library | build-time L1/L2 by decimation and L3 impostor atlases; material textures to 1k except sand |
| 3 | technical lead | runtime: screen-space switch with hysteresis and dwell, residency manager, prefetch |
| 4 | visuals | shadow distance and effect tiers, auto mode wired to measured frame time |
| 5 | technical lead | occlusion bake and per-cell visibility |
| 6 | technical lead | harness: tier sweep, zone crossing, per-frame cost table |

Steps 0 and 1 are mine and can start immediately. Step 2 is the library's and is the long
pole. Steps 3 and 5 are mine and depend on 1 and 2.

---

## Corrections from the renderer research (applied after the plan was approved)

These supersede the sections they touch. Evidence and URLs are in the research
brief; the claims below were checked against the engine's own documentation.

1. **There is no engine LOD and no engine occlusion culling.** PlayCanvas 2.25's
   migration guide lists "LOD Group: none for meshes" and "Occlusion culling:
   none". The switch in section 3 is therefore our code, not a feature we
   enable, and the per-cell visibility bake in section 6 is the only occlusion
   we will have.
2. **Per-object LOD and hardware instancing cannot both apply.** Instancing
   submits every instance in one draw with no per-instance culling, and one mesh
   per draw, so repeated props get their tier decided per spatial chunk
   (mesh + tier + chunk = one draw), in chunks of 100-200 instances. Per-object
   tiers are for separate mesh instances only.
3. **Draw calls are the budget, not triangles.** About 4.5 microseconds per draw
   on WebGL2 means roughly 700-1,100 draws per frame inside a 3-5 ms submission
   budget. The Giza level already measures 1,144 draws (555 forward, 589
   shadow), so shadow casters and draw batching come before any further detail
   work.
4. **Absolute triangle caps replace the ratios.** L1 is 1,200 triangles or fewer
   and L2 is 300 or fewer, because half of a 6,000-triangle asset is still
   3,000. The half and quarter ratios in section 3 are withdrawn.
5. **The switch swaps `meshInstance.mesh` on the same instance** rather than
   enabling and disabling sibling entities, and the thresholds are fractions of
   the viewport height: L0 above 12 percent, L1 from 3 to 12 percent, L2 below
   3 percent, with 20 percent hysteresis. Shadow casters follow the same tier.
6. **Texture memory is the binding constraint on a 4 GB laptop**, not triangles:
   2048x2048 RGBA8 is 21.3 MB against 2.7 MB for KTX2 ETC1S. Compression is a
   bigger lever than geometry and belongs in the same work.
7. **Loading 218 MB before the first frame is a streaming failure**, not an LOD
   problem, and it is part of this work rather than a separate ticket.

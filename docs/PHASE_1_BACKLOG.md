# Phase 1 backlog

Items found during the Phase 0 vertical slice that are real, measured, and not
in scope for closing Phase 0. Each one names the number that found it, so it can
be picked up without re-deriving the problem.

## Rendering

1. **The bed joints read 84, not 115.** The joint tint is 0.26 against beds of
   0.36 to 0.94, which puts the line at 84 luminance - darker than the chert bed
   at 133. It reads as a clear divider, so it was left alone, but the intended
   value was 115. Raise the joint tint if a softer line is wanted.

2. **The brightest point on the face is 223.** The tint ceiling is 0.90, which
   should land near 201. The 223 is a sunlit corner of a plateau, not a bed.
   Chase it only if the highlight is judged too hot.

3. **The far ground has no macro colour.** The ground tile is 1.2 m, which is
   smaller than a pixel at 150 m, so the plateau reads as one flat plane at
   distance. Needs macro variation at 30 to 80 metres. Deferred before the
   Phase 0 render because it changes the look.
   *Closed:* both the plateau and the far ground now carry `groundMacro` at 40 m
   in their vertex colour, one field and one multiply on both sides of the join
   (`ground: the far ground carries the plateau's tone`).

3a. **The clipmap draws the ground about a grade brighter than the slab did.**
   At viewpoint 06 the clipmap reads +6/+10/+13 at the join, y 400-420, and
   +17/+25/+26 at y 470-520, with the horizon identical at 136,111,81 against
   135,111,80. It is not a seam: the two paths agree to 0.0000 m on the boundary
   and to 3 degrees of normal. It is not a second colour field either: the tone
   was rewritten to one field for both and the gap did not move. It is the two
   paths drawing the same surface differently, and it belongs to the ground's
   material pass, not to the clipmap. Do not chase it by matching the slab, which
   is a before-reference and not a shipping path.

4. **The IBL comes from a different sky than the one drawn.** The level draws
   `sky.dawn.desert_01_groundclamp` and lights with `sky.sunrise.qwantani_sunrise_puresky`.
   `sky.dawn.desert_01_ibl` exists (the dawn map at 1024x512, made for the
   atlas). Switching needs a full recalibration of every measured value.

5. **The sky gradient bands.** `EnvLighting.generateSkyboxCubemap` emits RGBA8
   with no resolution parameter, so a smooth sky gradient quantises into about
   nine steps across 1600 pixels. A sphere-mesh sky was tried and measured:
   72.1 percent of pixels moved more than two levels, because an emissive dome
   does not follow the same tone curve as the lit materials. Engine limit.

## Content

6. **25 of the 26 interactive candidates are not wired.** Only
   `recorder_case_01` carries an interaction, which is what Phase 0 needs to
   prove the system. The rest are Phase 1 content: 6 tools, 6 crates and a
   chest, 5 containers, 7 site equipment pieces, and the compass.

7. **Sandbags.** The scan assets were replaced with `prop.sandbag.filled_01..04`
   (972, 250 and 80 triangles, real hessian). Remaining: one bag in the last row
   stands proud of the row, and the bag UVs stretch at the corners.

8. **The asset pipeline strips nothing.** Measured across all 154 GLB assets:
   133 carry base colour, metallic-roughness and normal maps (25 also carry AO),
   9 sourced assets carry scalar factors only, and 3 project originals are flat
   by design. No asset that had maps lost them. The flat look of the wall came
   from `diffuseVertexColor` being false, which was fixed in Phase 0.

## Rendering, found in the final Phase 0 render

9. **The sandbags cast no shadow at all.** Measured in frame 20: the stack sits
   at p25-p75 = 155-162 luminance, a 7-level spread across 86 bags, where a real
   stack varies far more because the bags touch. The cause is the shadow budget,
   not ambient occlusion. The four filled bag assets measure 0.50x0.15x0.30,
   0.48x0.14x0.31, 0.52x0.16x0.29 and 0.50x0.13x0.30 metres, so their thinnest
   axis is 0.13-0.16 m against the level's `shadowMinExtent` of 0.25 m, and
   `createShadowBudget` clears `castShadows` on anything smaller
   (`packages/game-runtime/src/visuals/shadow-budget.ts`, the size rule). The
   render says the same thing from the other side: frame 20 reports 76 visible
   casters in total, fewer than the 86 bags alone. AO is not the cause and there
   is none to wire - the four bag GLBs ship base colour, metallic-roughness and
   normal only (three images each, no `occlusionTexture`), and the registry's 25
   AO-carrying assets are not sandbags. The mechanism to fix it already exists:
   a per-asset `shadowCaster: true`, which the registry currently sets on
   `prop.sandbag.scan_01..04` - the scans, not the assets the level places.
   Setting it on `prop.sandbag.filled_01..04`, or lowering `shadowMinExtent`,
   would take the visible casters in frame 20 from 76 to 162, so it is not a
   free fix. Whoever picks this up measures FPS on the GTX 1650 first, with the
   flag off and on, and reports the delta before the flag is flipped.

10. **Every sandbag is one colour.** Real hessian varies with age, damp and dirt;
    all 86 bags in frame 20 render at a 7-level luminance spread (p25-p75
    155-162), which is that baseline to beat. Cheap fix is a per-instance tint
    or a UV-varied grime pass over the generated hessian. Not started.

## Terrain

11. **The terrain cannot carry local detail.** The plateau ground is one
   tensor-product grid: a set of x values crossed with a set of z values, one
   slab per cell. That representation cannot be locally refined. Adding
   half-metre lines inside a 26 m radius around the camp does not cut a 52 m
   patch, it cuts every slab in the 800 x 120 m plateau at half a metre -
   1,600 by 240 cells, each one an entity with its own mesh and material. Two
   capture runs died before producing a frame.

   The consequence is that the near ground cannot carry detail the far ground
   does not pay for: ripples at 0.1 to 2 m, grit, small stones. Shading does not
   substitute - with the sand normal at bumpiness 2.6 plus a second normal
   sample at 0.45 m rotated 27 degrees, the near ground's local sd moved 24.24
   to 25.20 and crest count along a row 31 to 33, with no visible ripples in a
   1:1 crop.

   **Requirement for `@tle/terrain`:** variable detail density - a separately
   tessellated near patch or a clipmap - so that adding vertices in one place
   does not add them everywhere. The clipmap is the first design problem of that
   crate, not a level tweak.
eb5bbf9 (Docs: the terrain cannot carry local detail, and why)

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

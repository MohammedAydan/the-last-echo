# Overdraw ranking at spawn, and the measurements that were wrong first

This records what the frame actually rasterises, in what order, and the three
numbers that were produced on the way and had to be withdrawn. The withdrawn
ones are here on purpose: each of them looked reasonable and each was built on a
tool that measured something adjacent to the question.

Measured on the public build (`index-DLwszSeY.js`), 1600x813, device pixel ratio
1, renderer `ANGLE (NVIDIA Corporation, NVIDIA L40S-2Q/PCI/SSE2, OpenGL 4.5.0)`.
The card is a shared cloud GPU, so absolute milliseconds from it do not transfer
to a real machine. Counts and rankings do.

## The method

Bounding boxes were tried first and were wrong (see below). What is recorded
here comes from rasterising the real triangles in the page:

- walk the scene graph from the root, take every visible `meshInstance` with a
  vertex buffer (391 of them at spawn);
- lock its vertex and index buffers, read positions, apply the node's world
  transform;
- project every triangle with the camera's own `projectionMatrix * viewMatrix`;
- rasterise into a 160x81 grid over the frame, testing each cell's centre
  against the triangle's edges;
- count, per cell, how many triangles cover it.

303,116 triangles reach the camera pass. The 177 shadow draws and the post
stack are a separate pass and are not in these numbers.

## The numbers

| | raw geometry | with each material's own cull mode |
| --- | --- | --- |
| mean triangle layers per cell | 46.21 | 36.97 |
| cells covered | 12,960 of 12,960 (100%) | 12,960 (100%) |
| worst single cell | 1,591 triangles | 1,327 |

Distribution of the 12,960 cells by layer count (raw):

| layers | cells | share |
| --- | --- | --- |
| 0-1 | 0 | 0.0% |
| 2 | 113 | 0.9% |
| 3 | 1,168 | 9.0% |
| 4-7 | 4,015 | 31.0% |
| 8-15 | 4,086 | 31.5% |
| 16+ | 3,578 | 27.6% |

**36.97 is the number to build on.** 46.21 counts faces the GPU already
discards; the materials' cull modes are applied in the right-hand column.

## The ranking

Screens = cell-triangle pairs divided by the 12,960 cells, so 1.0 means the mesh
rasterises one screen's worth of fragments.

| mesh | triangles | screens |
| --- | --- | --- |
| merged:structure:trench_west:2 | 3,500 | 11.16 |
| merged:structure:trench_west:3 | 3,500 | 8.89 |
| merged:structure:trench_west:6 | 1,440 | 5.74 |
| ground-level-1-ripples | 4,280 | 3.81 |
| ground-level-2-gravel | 1,006 | 2.95 |
| merged:structure:trench_west:4 | 770 | 1.84 |
| ground-level-1-gravel | 1,865 | 1.22 |
| merged:structure:trench_shoring_s:13 | 664 | 1.22 |
| merged:structure:trench_west:0 | 276 | 1.19 |
| merged:structure:trench_shoring_n:13 | 664 | 1.18 |
| ground-level-2-ripples | 4,013 | 1.17 |
| merged:structure:canopy_mess:1 | 552 | 1.05 |
| contact-patches | 34,395 | 0.36 |

The trench meshes together are about 23.8 screens. The ground clipmap, all 17
levels, is about 10. Everything else in the scene is small. `scatter-twig_01`,
which a bounding-box pass had ranked at 41% of the frame, does not appear at all.

## Why the trench is first

It is not duplicated geometry. Every trench mesh has zero duplicate index
triples, zero degenerate triangles, and at most 180 of 1,440 triangles whose
corners repeat within a centimetre.

It is the shape of the surface. `cutFace` in
`packages/game-runtime/src/visuals/structures.ts` builds each wall face as a
subdivided sheet at twenty centimetres a quad (line 188), and `strataRing`
(line 407) puts four of those sheets round every pit. The normals face into the
pit ([0,1], [0,-1], [1,0], [-1,0] at lines 449-452), so each face is a single
surface, not a solid with thickness.

That is why these meshes carry `cull = 0`. One single-sided sheet has to be
visible from the rim and from the floor, and back-face culling cannot serve
both. The setting is deliberate and correct; the cost is real and comes from the
tessellation density and from merged sections that overlap on screen.

## The levers, in order of what they cost

1. **Coarser quads on far sections.** The comment above `cutFace` already
   argues that the rock's gouges and drag lines are the normal map's and the
   baked occlusion's job, and that the face is "seen from the rim or from the
   floor, never from ten centimetres away". Twenty centimetres was chosen for a
   player who can walk up to a wall; a section twenty metres away does not need
   it. This is a level-of-detail decision.
2. **Do not merge sections that overlap.** Two merged meshes of 3,500 triangles
   covering eleven screens between them is sections stacking in screen space.
   Deduplicating at merge time is a level decision.

Neither is a rendering change, and neither is safe to take without looking at
the result from the floor of the pit.

## Withdrawn, and why

**"The ground clipmap costs 2.36 screens."** Measured with axis-aligned bounding
boxes. The clipmap levels are annuli - `packages/terrain/src/clipmap.ts` line 11
says the inner quarter is dropped because the level below covers it - and a
ring's bounding box is its outer square, hole included. The box cannot see
inside itself. The clipmap is about 10 screens, second, not first.

**"The twig scatter covers 41% of the frame."** Same method, same defect. It is
not in the top fifteen.

**"Closed shells wound outward, so CULL_BACK is safe."** Derived from an
edge-sharing count: 97% of edges shared by exactly two triangles, none by more
than two. That measures topology - whether a sheet of triangles is stitched
together - and not volume. Four open sheets joined along their edges read
exactly as manifold as a closed box. The trench walls are single-sided; culling
them punches holes in the pit.

The pattern in all three: the tool measured a property adjacent to the question,
and the number looked like an answer. Bounding boxes measure rectangles, edge
counts measure stitching.

## Numbers that did not survive the night

Do not build on these:

- 2.36 screens of ground overdraw;
- a 20.7x brightness ratio that was 1.63x once the scrim was off the screen;
- "the boot got 2.3x slower", which compared two different runs.

## Numbers that are solid

- **The fill split.** At 1/16 the pixels the frame goes from 767 ms to 353 ms,
  so 55% of the frame is pixel work and 343 ms is fixed cost. Measured by
  viewport bisect, no bounding boxes involved.
- **The box price list** (same L40S, 1600x813): a bare clear 40 ms; 21
  full-screen passes with one texture fetch 110 ms (3.3 ms a pass); 310 trivial
  draws 102 ms (0.2 ms a draw). The box inflates everything 15-30x uniformly,
  which is why only the counts above are quoted as findings.
- **The ranking table**, and 36.97 layers.

## Re-running it

The probe is the rasteriser described under "The method". In the page, from
`window.__ECHO_CLIPMAP__.entity`, walk to the root, collect visible mesh
instances, lock each mesh's vertex and index buffers, project with
`camera.projectionMatrix * camera.viewMatrix`, and rasterise into a 160x81
grid. PlayCanvas primitives of type 4 are triangles; index format 2 is 32-bit.
Both of those cost a wrong first run.

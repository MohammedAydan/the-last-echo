# The far proxy for structures

A merged, single-draw stand-in per structure, swapped in past a distance, so the
shadow pass and the draw count come down without touching the near geometry.

**Status: parked, documented, not built.** At the viewpoints the game actually
uses the proxy is worth **6 to 9 draws of 257**. Of the 25 viewpoints in
`tools/capture/src/shots.ts`, 13 save nothing: three of those see no structure at
all, and ten because every structure in frame sits inside its switch distance.
The camp is inside 35 m of spawn and the pit is 18 m wide.
At the rim camera (16-rim-camera, 120 m out) it is worth 51 draws and 17,607
triangles, and at the seam camera 42 draws and 10,971. The sandbag rows are worth
172 draws, and the LOD wiring recovers 137,268 triangles of variants that are
currently dead weight. This becomes worth building the day the game has a view
that looks at the plateau from the rim.

## The three rules

1. **A budget is measured, not a percentage.** Simplify the piece until the gate
   first fails at that piece's own switch distance, then back off one step. A
   fixed 25% was 2.7x too generous for planar pieces and about right for organic
   ones by luck.
2. **`r/50` is the starting switch distance, not the final one.** It puts every
   switch at 100 px of bounding sphere (`d = 667 x deviation`, at 1600x900 and
   68 degrees). The proxy's own measurement then sets the real distance, which
   was about 1.4x closer on the heap: 69 m offered against ~50 m needed.
3. **Gate on depth as well as silhouette.** Silhouette alone passes a heap at 300
   triangles that is visibly lumpy. What fails is the surface sitting more than a
   pixel off, not the outline.

## The gate

`proxy-gate.mjs` rasterises the near mesh and the proxy from one camera into
coverage masks and judges three separate things:

| Gate | Tolerance | Catches |
|---|---|---|
| thickness | <= 2 px | the disagreement survives an erosion pass: the shape moved |
| fringe | <= 1.5 x the near silhouette's perimeter | a fringe thin everywhere but covering too much outline; scale-free, so a 20 px structure and a 400 px one get the same rule |
| depth | <= 1 px at the 99.9th percentile | right outline, wrong surface. Interior pixels only: a silhouette-edge pixel spans metres of depth and its delta is aliasing |

A failure names the gate and the number:

```
disagreement 3 px thick (784 px of it), tolerance 2 px
disagreement is 3.32x the silhouette's 236 px perimeter, tolerance 1.5x
surfaces 1.98 px apart at the 99.9th percentile (worst interior pixel 2.64 px), tolerance 1 px
```

## Worked example, on stand-ins

Two meshes built to match how the runtime constructs these structures: a ring of
2.4 m wall pieces around the 18 x 12 m cut plus a slab floor (3,888 triangles),
and a lumpy heap 8 x 6 m and 2.6 m high (3,200 triangles). **They are stand-ins,
not the real meshes.** The real ones come out of the runtime and go through the
same two commands.

Planar pieces, where simplification is exact rather than approximate:

```
pit-like, 3,888 tris welded
  target  actual  @10 m        @25 m        @50 m
     300     432  PASS 0 px    PASS 0 px    PASS 0 px
    1200    1172  PASS 0 px    PASS 0 px    PASS 0 px
```
The simplifier removes redundant coplanar vertices and the surface does not move,
so every budget down to 432 triangles is identical at every distance. For these
pieces the budget is set by something else entirely, and the switch distance can
come in close.

The organic piece, where the gate bites:

```
heap-like, 3,200 tris welded
  tris   @10 m        @25 m        @50 m
   640   FAIL depth   FAIL depth   FAIL depth
   800   FAIL depth   FAIL depth   PASS
  1500   FAIL depth   PASS         PASS
  1900   PASS         PASS         PASS
```
Silhouette fringe stays at 0.00-0.02x perimeter even at 300 triangles. At 25 m
the heap needs about 1,500 triangles; at 50 m about 800.

## Run it

```
node proof.mjs            # red then green for all three gates, including the depth case
node measure.mjs pit      # the budget sweep on the planar stand-in
node measure.mjs heap     # the budget sweep on the organic stand-in
```

`proof.mjs` and `measure.mjs` need `meshoptimizer`, which the repo already
depends on. The box cases in `proof.mjs` need nothing.

## On the real meshes

1. Extract, per structure entity (`structure:*`), the merged mesh's positions and
   indices from the running scene, to `reports/proxy/<structure>.json`.
2. Weld, simplify toward the gate, and record the triangle count where it first
   fails at that piece's switch distance.
3. Run the gate from all 25 viewpoints in `tools/capture/src/shots.ts`. A
   structure that fails any of them keeps its near geometry, and the failing
   viewpoint and number are printed. That is 27 x 25 = 675 comparisons.

## What the proxy is, when it is built

One mesh per structure, one material (a shared 512² atlas plus vertex tint), one
draw. 83 forward draws become 27 and 24,972 triangles become about 4,900; the 35
merged structure shadow casters become 27. At the switch the piece spans 100 px
and the atlas carries 8 texels per screen pixel, so the texture cannot pop; the
shading change (PBR to flat albedo) is the one to watch, and hysteresis at 0.85x
the switch distance stops the boundary flickering.

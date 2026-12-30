# masonry-checker

The masonry kit's CI assertions, as code. Nine guards, one function each, every
one proved red against a deliberately broken input before it goes green.

Nothing here reads or edits a geometry generator. The assertions take the output
a generator produced plus the parameters it was given and check the relationship
between the two.

## Run it

```
npm install
npm test          # 35 vitest cases: every assertion red, then green
npm run evidence  # prints the real failure message for each broken input
```

## The nine

| # | Assertion | Function | Fails with |
|---|-----------|----------|-----------|
| 1 | Manifold: every edge exactly two faces | `assertManifold(pieceId, mesh)` | edge id, face count |
| 2 | Normals outward: positive signed volume | `assertNormalsOutward(pieceId, mesh)` | the volume in m3 |
| 3 | Per-face UV density | `assertUvDensityPerFace(pieceId, mesh)` | triangle, face group, mm off, tile size; or a missing tile size |
| 4 | Determinism: same (params, seed) twice, byte-identical | `assertDeterministic(pieceId, generate)` | which buffer, which byte |
| 5 | Budget ceiling, kit total | `assertBudget(piece)`, `assertKitTotal(pieces)` | triangles, % over, limit |
| 6 | LOD1 40% ±3, LOD2 15% ±2 | `assertLodRatios(piece)` | measured ratio, expected |
| 7 | Footprint matches params within 2 mm | `assertFootprint(piece)` | axis, measured mm, param mm |
| 8 | Foundation label from `FOUNDATION_KINDS` | `assertFoundationLabel(piece, kinds)` | bad label + valid set; empty set |
| 9 | No carved detail | `assertNoCarvedDetail(pieceId, mesh)` | face group, mm off plane; material; null amplitude |

`assertPiece(piece, kinds)` runs 1, 2, 3, 5, 6, 7, 8, 9 and returns the results.
Assertion 4 is separate because it needs the generator, not the mesh.

## The enum is an argument, not a copy

This package holds no list of foundation labels. `FOUNDATION_KINDS` lives in
`@echo/shared-contracts` (`level-manifest.ts`) and is re-exported from the
`@echo/masonry` package root. The call site supplies it:

```ts
import { FOUNDATION_KINDS } from "@echo/masonry";
assertPiece(piece, FOUNDATION_KINDS);
```

A copy here would be a copy that goes stale, which is exactly what happened when
the set grew its fifth value. An empty set fails loudly rather than passing every
label.

## Bounds-checked reads

The assertions index typed arrays positionally by design, and the package
typechecks under the workspace's `noUncheckedIndexedAccess`. Every positional
read goes through `at()`, which throws rather than returning `undefined`:

```
index 7935 out of bounds (length 7935)
```

A short buffer is a broken mesh, and a checker that reads `undefined` there and
compares it to nothing is a checker that passes the mesh it exists to reject.
The red evidence carries that case permanently.

## The input contract

```ts
interface PieceMesh {
  indices: Uint32Array;
  positions: Float32Array;   // metres, xyz
  uvs: Float32Array;         // metres (or tiles if uvTileSize != 1)
  faceGroup: Int32Array;     // per triangle: which flat face of the solid
  faceTag: ('plain'|'carved')[];  // per triangle
  faceMaterial: string[];    // per triangle
  /** Metres of surface noise allowed. `null` = not measured, and the check
   *  refuses to pass it rather than reading null as zero. */
  amplitude: number | null;
  /** Metres per UV tile, from the piece's own SURFACES row. No default. */
  uvTileSize: number;
}
```

The generator has to emit `faceGroup`, `faceTag`, `faceMaterial`, `amplitude` and
`uvTileSize`. Assertions 3 and 9 cannot run without them: 3 needs to know which
triangles form one face and at what real-world tile rate, 9 needs to know which
faces are allowed to be flat and how far off plane they may sit.

## What is decided, and what a red proof holds it to

| Decision | Where it lives | Red proof |
|---|---|---|
| Enum imported from the package root, five values: `cut-edge`, `cut-floor`, `sampled`, `fallback-0.44`, `stacked` | call site | `"ground" is not in FOUNDATION_KINDS` |
| Empty set is a failure, not a pass | `assertFoundationLabel` | `no valid foundation set was supplied` |
| Tile size is a per-piece SURFACES column, no default | `PieceMesh.uvTileSize` | `uvTileSize is missing or not positive` |
| Budget is a ceiling: over 10% fails, under reports | `assertBudget` | `40.0% over its row budget`; `-50.0%` passes |
| `amplitude: null` means unmeasured and must not pass | `assertNoCarvedDetail` | `amplitude is null: this mesh has not been measured` |

## The per-face point, demonstrated

The test suite carries a stepped fixture (L profile 2 x 2 x 0.5 m, 1.5 m3, all
planar faces). Shrinking one short wall's UVs by half leaves the object's whole
UV bounding box unchanged, so an object-level check reports nothing at all while
the per-face check names the wall: `triangle 16 (face group 3) has UV length
838.53 mm off`. That false pass is a permanent test case.

Assertion 3 checks every triangle's three edges, not just the face's extents.
Edge lengths are invariant to UV rotation, mirroring and translation, so it does
not false-fail on atlas offsets, and it catches shear an extent comparison misses.

## Evidence

`npm run evidence`, 17 red proofs:

```
RED    [manifold] edge 19:20 is shared by 1 faces, expected 2
RED    [normals-outward] signed volume -0.400000 m3 is not positive
RED    [uv-density] triangle 672 (face group 0) has UV length 55.90 mm off 1.000 x its 3D length (tile 1 m)
RED    [uv-density] uvTileSize is missing or not positive, so the expected UV scale is unknown
RED    [determinism] positions byte 0 differs between two runs of the same seed
RED    [budget] 4800 triangles is 40.0% over its row budget of 3429
RED    [kit-total] kit: 43200 triangles is at or over the kit limit of 40000
RED    [lod-ratios] LOD1 is 100.0% of LOD0, expected 40% ±3
RED    [footprint] axis x measures 1000.0 mm but param "length" says 1200.0 mm (tolerance 2 mm)
RED    [foundation-label] "rock" is not in FOUNDATION_KINDS (cut-edge, cut-floor, sampled, fallback-0.44, stacked)
RED    [foundation-label] "ground" is not in FOUNDATION_KINDS (...)
RED    [foundation-label] no valid foundation set was supplied, so nothing can be checked
RED    [no-carved-detail] face group 0 has a vertex 4.93 mm off its plane, allowed 3.00 mm
RED    [no-carved-detail] triangle 10 binds carving material "relief"
RED    [no-carved-detail] amplitude is null: this mesh has not been measured
RED    [uv-density] block.stepped: triangle 16 (face group 3) has UV length 838.53 mm off
```

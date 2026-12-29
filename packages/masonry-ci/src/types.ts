// Shared types for the masonry kit assertions.
//
// A piece is a set of LOD meshes plus the parameters that produced it. The
// assertions never read the generator: they take the output and the inputs and
// check the relationship between them.

/**
 * A foundation label. This package deliberately holds no list of them: the set
 * lives in `@echo/shared-contracts` (`level-manifest.ts`), re-exported from the
 * `@echo/masonry` package root, and it grew a fifth value once already. A copy
 * here is a copy that goes stale, so the set is passed in by the caller and
 * `src/index.ts` is the one line that imports it.
 */
export type FoundationKind = string;

/** Materials that carry carved detail. A kit piece may not bind any of these. */
export const CARVING_MATERIALS = ['carved', 'relief', 'hieroglyph', 'inscription', 'decorated'] as const;

export interface PieceMesh {
  /** Triangle indices into `positions` / `uvs`. */
  indices: Uint32Array;
  /** xyz per vertex, metres. */
  positions: Float32Array;
  /** uv per vertex, in metres (world-scale UV, not 0..1). */
  uvs: Float32Array;
  /** Per triangle: which flat face of the solid it belongs to. */
  faceGroup: Int32Array;
  /** Per triangle: 'plain' faces must stay flat, 'carved' faces are allowed relief. */
  faceTag: ('plain' | 'carved')[];
  /** Per triangle: material id bound to that triangle. */
  faceMaterial: string[];
  /** Surface noise amplitude this mesh is allowed, metres. `null` means nobody
   *  measured it: the checker refuses to pass such a mesh rather than reading
   *  null as zero, which would green a face it should reject. */
  amplitude: number | null;
  /** Real-world size of one UV tile, metres, from the piece's own SURFACES row.
   *  No default: the checker refuses to guess a tiling rate. */
  uvTileSize: number;
}

export interface PieceLod {
  level: 0 | 1 | 2;
  mesh: PieceMesh;
}

export interface Piece {
  id: string;
  seed: number;
  params: Record<string, number>;
  /** Dimension keys the footprint assertion compares against the bounding box. */
  footprintKeys: [string, string, string];
  foundation: string;
  /** Triangle budget for this piece's row in the spec. */
  budget: number;
  lods: PieceLod[];
}

export class AssertionError extends Error {
  constructor(
    readonly pieceId: string,
    readonly assertion: string,
    readonly detail: string
  ) {
    super(`[${assertion}] ${pieceId}: ${detail}`);
    this.name = 'AssertionError';
  }
}

export function fail(pieceId: string, assertion: string, detail: string): never {
  throw new AssertionError(pieceId, assertion, detail);
}

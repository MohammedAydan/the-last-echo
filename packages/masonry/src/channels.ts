/**
 * What the generator must emit per triangle, and the tile it authors UVs against.
 *
 * The kit's nine checks are computed from the mesh, not from this file, so the
 * mesh has to carry four things per triangle that a plain vertex buffer does not:
 *
 * - `faceGroup` — which planar face the triangle belongs to. Without it a check
 *   cannot tell one face from another, and that is not a theoretical worry: on a
 *   stepped L-profile, halving one short wall's UVs leaves the object's UV
 *   bounding box exactly unchanged, so an object-level check passes while the
 *   face is visibly wrong.
 * - `faceTag` — `plain` or `carved`. Only a carved face may leave its plane.
 * - `faceMaterial` — the material the triangle is drawn with, so the chert block
 *   in a run is a property of the geometry rather than of a second draw call.
 * - `amplitude` — per mesh, how far the surface is allowed to sit off its face
 *   plane. A `plain` face fails when any vertex is further than this from the
 *   plane fitted to that face.
 *
 * The tile is declared per piece and read from the texture that owns it, never
 * assumed. `@echo/material`'s `MASONRY_TEXTURES` carries `tilingMetres` for both
 * kit textures (1.2 m); a sourced piece drawn with a different scan texture has
 * a different tile, and the row says which.
 */

/**
 * What a face may be. `plain` is flat to the mesh's amplitude, `carved` is the one
 * thing allowed off its plane, and `strip` is a chamfer band: a ring, not a face,
 * whose UVs measure the face it was projected from while its geometry measures
 * the band. A strip owes a different check, which is why it is a kind and not a
 * tolerance on the other two.
 */
export const FACE_TAGS = ["plain", "carved", "strip"] as const;
export type FaceTag = (typeof FACE_TAGS)[number];

/**
 * The per-triangle channels, in the order the generator writes them and the
 * checker reads them. Exported so neither side spells the names out again.
 */
export const TRIANGLE_CHANNELS = ["faceGroup", "faceTag", "faceMaterial"] as const;
export type TriangleChannel = (typeof TRIANGLE_CHANNELS)[number];

/** The channel that rides on the mesh rather than on each triangle. */
export const MESH_CHANNELS = ["amplitude"] as const;
export type MeshChannel = (typeof MESH_CHANNELS)[number];

/** A planar face of a generated piece, named the way a box is. */
export const FACE_NAMES = ["front", "back", "left", "right", "top", "bottom"] as const;
export type FaceName = (typeof FACE_NAMES)[number];

export interface PieceSurface {
  /** The asset id the placement names. */
  readonly asset: string;
  /** Kit stone is generated; a sourced piece carries its scan's own material. */
  readonly origin: "generated" | "sourced";
  /** The texture this piece draws with, as `@echo/material` names it. */
  readonly texture: string;
  /** Metres of world per UV unit. Authored, not normalised per object. */
  readonly uvTileM: number;
  /** Where that tile figure comes from, so it is not tidied into a default. */
  readonly tileSource: string;
  /**
   * How far a `plain` face may sit off its fitted plane, in metres. `null` means
   * nobody has measured this mesh yet, and the check must not pass it.
   */
  readonly amplitudeM: number | null;
  /** Planar faces the generator must write, or `null` where a scan has no faces. */
  readonly faces: readonly FaceName[] | null;
  /** Faces allowed to leave their plane. Empty on every generated piece. */
  readonly carvedFaces: readonly FaceName[];
  readonly note?: string;
}

/**
 * A box: six planar faces, weathered by up to 6 cm, which is the displacement
 * `@echo/material`'s `WEATHERING.displacement.max` already asks for. The tile is
 * the texture's own `tilingMetres`, not a normalised 1.
 */
const BOX = FACE_NAMES;

const KIT_TILE = 1.2;
const KIT_TILE_SOURCE = "MASONRY_TEXTURES[stone.limestone.ashlar].tilingMetres";

export const SURFACES: readonly PieceSurface[] = [
  {
    asset: "env.masonry.casing_block",
    origin: "generated",
    texture: "stone.limestone.ashlar",
    uvTileM: KIT_TILE,
    tileSource: KIT_TILE_SOURCE,
    amplitudeM: 0.06,
    faces: BOX,
    carvedFaces: [],
    note: "The wedge is cut, not carved: its slope is a face, and no face may leave its plane by more than the weathering amplitude.",
  },
  {
    asset: "env.masonry.ashlar_wall",
    origin: "generated",
    texture: "stone.limestone.ashlar",
    uvTileM: KIT_TILE,
    tileSource: KIT_TILE_SOURCE,
    amplitudeM: 0.06,
    faces: BOX,
    carvedFaces: [],
  },
  {
    asset: "env.masonry.stairs_stone",
    origin: "generated",
    texture: "stone.limestone.ashlar",
    uvTileM: KIT_TILE,
    tileSource: KIT_TILE_SOURCE,
    amplitudeM: 0.06,
    faces: BOX,
    carvedFaces: [],
    note: "Twelve steps, each its own box, so the stair's wear reads per step rather than across the flight.",
  },
  {
    asset: "env.masonry.mastaba_corner",
    origin: "generated",
    texture: "stone.limestone.ashlar",
    uvTileM: KIT_TILE,
    tileSource: KIT_TILE_SOURCE,
    amplitudeM: 0.06,
    faces: BOX,
    carvedFaces: [],
  },
  {
    asset: "env.masonry.chapel_wall",
    origin: "generated",
    texture: "stone.limestone.ashlar",
    uvTileM: KIT_TILE,
    tileSource: KIT_TILE_SOURCE,
    amplitudeM: 0.06,
    faces: BOX,
    carvedFaces: [],
    note: "Reisner's 3.6 x 1.2 m chapel, laid as courses of the same block.",
  },
  {
    asset: "env.masonry.mudbrick_wall",
    origin: "generated",
    texture: "mat.mudbrick.wall_01",
    uvTileM: 1.0,
    tileSource: "mat.mudbrick.wall_01: one brick per tile, 26-28 x 14 cm laid, so the tile is the brick's bed",
    amplitudeM: 0.02,
    faces: BOX,
    carvedFaces: [],
    note: "Hand-made brick: 2 cm off-plane is the mortar course, not damage. The wall's own amplitude is smaller than the stone's for that reason.",
  },
  {
    asset: "env.masonry.relief_panel",
    origin: "sourced",
    texture: "mat.relief.hiero_panel_a",
    uvTileM: 1.0,
    tileSource: "unverified: the panel's own UV scale is set by the scan, not by the kit",
    amplitudeM: null,
    faces: null,
    carvedFaces: ["front"],
    note: "Sunk relief is the one place a face may leave its plane, and it is the reason faceTag exists.",
  },
  {
    asset: "env.masonry.column_hathor",
    origin: "sourced",
    texture: "mat.limestone.block_01",
    uvTileM: 2.0,
    tileSource: "library-sources.json: box-projected at a 2 m tile, as every scan in the library is",
    amplitudeM: null,
    faces: null,
    carvedFaces: ["front", "back", "left", "right"],
    note: "Met 28.9.7, 1.02 x 0.343 x 0.343 m. A photogrammetry drum is not flat on any side.",
  },
  {
    asset: "env.masonry.gate_dendur",
    origin: "sourced",
    texture: "mat.limestone.block_01",
    uvTileM: 2.0,
    tileSource: "library-sources.json: box-projected at a 2 m tile, as every scan in the library is",
    amplitudeM: null,
    faces: null,
    carvedFaces: ["front", "back", "left", "right"],
    note: "Met 547802, 8.08 x 3.66 x 3.35 m. The gate is the spawn view, so its faces are the ones most looked at and least flat.",
  },
];

/** The surface for an asset, or a throw: a piece with no row would draw untagged. */
export const surfaceFor = (asset: string): PieceSurface => {
  const found = SURFACES.find((surface) => surface.asset === asset);
  if (found === undefined) {
    throw new Error(`surfaceFor: no surface row for ${asset}; a piece without one cannot be checked`);
  }
  return found;
};

/** True when a face may leave its plane. Everything else must be flat to `amplitudeM`. */
export const isCarved = (surface: PieceSurface, face: FaceName): boolean =>
  surface.carvedFaces.includes(face);

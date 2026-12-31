/**
 * The kit, drawn.
 *
 * `@echo/masonry` decides every dimension: what a course is, where a joint sits,
 * how many risers a flight has. This file only carries the answer into the
 * scene. That is the whole reason it is small — a hook that also decided a
 * height would be a second author of the same number, and the two would drift.
 *
 * Two facts about the handoff are worth stating, because both were bugs once:
 *
 * The kit emits typed arrays (`Float32Array`, `Uint32Array`) because it builds
 * them by the tens of thousands. `MeshData` takes plain number arrays. Handing a
 * `Float32Array` where a `number[]` is declared does not compile, and casting it
 * through would leave `mesh.setPositions` reading the wrong view on a device
 * that wants a copy — so the conversion is `Array.from`, per buffer, once, at
 * the seam.
 *
 * The kit bakes its tint per vertex (a merged mesh cannot carry per-instance
 * uniforms), and it spells the channel the British way. The material has to say
 * it is reading vertex colour, and it has to say three components, or the
 * renderer treats the third as alpha and every stone goes translucent.
 */
import type { Application, Entity, StandardMaterial } from "playcanvas";
import { entityPiece, type GroupPiece } from "@echo/masonry";
import type { ResolvedEntity } from "@echo/level-loader";
import { meshEntity, type MeshData } from "./mesh.js";
import type { MaterialLibrary } from "./materials.js";

export interface MasonryContext {
  readonly app: Application;
  readonly lib: MaterialLibrary;
}

/**
 * Limestone reading the kit's baked tint.
 *
 * A clone, not the library's own material: the library's limestone is shared
 * with the ground and the cut faces, and turning vertex colour on for it would
 * tint every surface that never wrote a colour buffer.
 */
export const stoneMaterial = (lib: MaterialLibrary): StandardMaterial => {
  const material = lib.limestone.clone() as StandardMaterial;
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.update();
  return material;
};

/** One piece's buffers, in the shape the renderer's mesh takes. */
export const pieceMeshData = (piece: GroupPiece): MeshData => ({
  positions: Array.from(piece.mesh.positions),
  normals: Array.from(piece.mesh.normals),
  uvs: Array.from(piece.mesh.uvs),
  colors: Array.from(piece.mesh.colours),
  colorComponents: 3,
  indices: Array.from(piece.mesh.indices),
});

/**
 * The placed pieces, in the order the level lists them.
 *
 * A level entity naming a kit id is a placement the kit already computed; an
 * entity naming anything else belongs to whoever owns that asset. The kit is
 * authoritative about which ids are its own, so the question is asked of the
 * kit rather than re-derived from a prefix here.
 */
export const kitPieces = (entities: readonly ResolvedEntity[]): readonly GroupPiece[] => {
  const pieces: GroupPiece[] = [];
  for (const entity of entities) {
    const piece = entityPiece(entity.id);
    if (piece !== undefined) pieces.push(piece);
  }
  return pieces;
};

/**
 * Draw every kit piece the level places. Returns the node count.
 *
 * Each piece keeps its own node so a draw call can be traced back to a measured
 * piece — the same reason the kit keys a piece by id. Merging them into one
 * buffer is a later trade, and it costs that traceability, so it is not made
 * here on speculation.
 */
export const buildMasonry = (
  ctx: MasonryContext,
  parent: Entity,
  entities: readonly ResolvedEntity[],
): number => {
  const pieces = kitPieces(entities);
  if (pieces.length === 0) return 0;
  const material = stoneMaterial(ctx.lib);
  for (const piece of pieces) {
    meshEntity(ctx.app, parent, `masonry:${piece.id}`, pieceMeshData(piece), material);
  }
  return pieces.length;
};

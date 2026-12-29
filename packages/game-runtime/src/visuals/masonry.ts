/**
 * The masonry kit, built from the level's entities.
 *
 * A generated piece has no file, so it cannot come through the asset loader: the
 * level names it by id, the kit answers with the mesh and the colliders it
 * measured, and this file is the only place that turns one into engine objects.
 * It is a thin caller of `meshEntity` on purpose. Two ways to build a mesh from
 * buffers in one runtime is how a fix lands in one of them and not the other.
 *
 * Everything geometric lives in `@echo/masonry` and is tested there. What is here
 * is the seam: a mesh, a material, a node.
 */
import type { Application, Entity, StandardMaterial } from "playcanvas";
import { entityPiece } from "@echo/masonry";
import type { ResolvedEntity } from "@echo/level-loader";
import { meshEntity } from "./mesh.js";
import type { MaterialLibrary } from "./materials.js";

export interface MasonryContext {
  readonly app: Application;
  readonly lib: MaterialLibrary;
}

/**
 * The material a kit piece draws with.
 *
 * The meshes carry a per-block tint in vertex colour. A material that does not
 * ask for vertex colours drops it without a word: every block becomes the same
 * stone and nothing in the suite notices, because nothing reads pixels. The flag
 * belongs in the material factory, where every material is made; this clone sets
 * it so the kit is not the one caller that silently loses its tint while that
 * lands.
 */
const stoneMaterial = (lib: MaterialLibrary): StandardMaterial => {
  const material = lib.limestone.clone();
  // diffuseVertexColor, not useVertexColors: the second name does not exist in
  // this engine, so setting it compiles and does nothing. The flag is false by
  // default and the shader then ignores the COLOR stream entirely, which is how
  // nine tints in the dig once came out as one flat cream colour.
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.update();
  return material;
};

/**
 * Build every kit piece the level names, and return how many nodes were added.
 *
 * Entities that are not the kit's are skipped without a word: this runs over the
 * whole list, and a prop is not an error.
 */
export const buildMasonry = (
  ctx: MasonryContext,
  parent: Entity,
  entities: readonly ResolvedEntity[],
): number => {
  let nodes = 0;
  for (const entity of entities) {
    const piece = entityPiece(entity.id);
    if (piece === undefined) continue;

    const node = meshEntity(
      ctx.app,
      parent,
      `masonry:${piece.id}`,
      {
        positions: piece.mesh.positions,
        normals: piece.mesh.normals,
        uvs: piece.mesh.uvs,
        indices: piece.mesh.indices,
        // Three components per vertex, which is what the kit writes and what
        // `setColors` has to be told, since it defaults to four.
        colors: piece.mesh.colours,
      },
      stoneMaterial(ctx.lib),
    );
    // The placement is already in world space: the kit measured it against the
    // ground, so the node sits where the level says and asks the terrain nothing.
    node.setPosition(entity.position[0], entity.position[1], entity.position[2]);
    node.setLocalEulerAngles(0, entity.yaw ?? 0, 0);
    nodes += 1;
  }
  return nodes;
};

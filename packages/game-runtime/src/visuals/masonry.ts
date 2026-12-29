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

    // The kit builds typed arrays and this runtime's `MeshData` takes number
    // arrays, which is what `structures.ts` hands it: every other mesh in the
    // scene is assembled as a plain array. Converted here, at the seam, rather
    // than widening `MeshData` or casting, so the one place that bridges the two
    // representations is the one place that has to know about both.
    meshEntity(
      ctx.app,
      parent,
      `masonry:${piece.id}`,
      {
        positions: Array.from(piece.mesh.positions),
        normals: Array.from(piece.mesh.normals),
        uvs: Array.from(piece.mesh.uvs),
        indices: Array.from(piece.mesh.indices),
        // Three components per vertex, which is what the kit writes and what
        // `setColors` has to be told, since it defaults to four.
        colors: Array.from(piece.mesh.colours),
      },
      stoneMaterial(ctx.lib),
    );
    // The mesh arrives already placed: the kit measured every vertex against the
    // ground and turned it by the placement's yaw, so the node stays at the
    // origin. Setting the node to the entity's position as well would apply the
    // same offset twice and float the piece 2.6 m out of the pit; a kit piece must
    // not go through restingY(..., heightAt(...)) either, because its placements
    // are already measured against the ground and re-resting moves the base.
    nodes += 1;
  }
  return nodes;
};

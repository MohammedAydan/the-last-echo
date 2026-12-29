/**
 * The plateau ground drawn as a clipmap instead of a grid of slabs.
 *
 * One mesh per clipmap level, so the ground is one draw call per level rather
 * than one per cell. The material is the ground set the slabs use, with the same
 * world-metre UVs, so the grain is continuous across levels and a cell edge
 * cannot show as a change of scale.
 *
 * This is the ground the level draws. The slab grid it replaced is still built
 * behind `?ground=slab`, so a before and after frame come from the same build
 * and the same camera.
 *
 * Following the viewer is the part that has to be got right. Each level is
 * snapped to its own cell grid and the mesh is translated by the remainder, so
 * the surface moves smoothly; a level is rebuilt only when its snap actually
 * moves. Rebuilding everything on every cell crossing would rebuild the whole
 * surface thirty-three times a second at walking pace.
 */
import { Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, Vec2, type Application } from "playcanvas";
import {
  buildClipmapLevel,
  clipmapStats,
  DEFAULT_CLIPMAP,
  levelLayout,
  placeLevels,
  type ClipmapConfig,
  type ClipmapStats,
  type LevelPlacement,
  type Rect,
} from "@echo/terrain";
import type { Cut } from "@echo/terrain";

export interface ClipmapGroundOptions {
  readonly bounds: Rect;
  readonly cuts: readonly Cut[];
  readonly height: (x: number, z: number) => number;
  /** The ground material. It is cloned once per level. */
  readonly material: StandardMaterial;
  /** World metres one repeat of the material's maps covers. */
  readonly tileMetres: number;
  readonly centre: readonly [number, number];
  readonly config?: ClipmapConfig;
}

export interface ClipmapGround {
  readonly entity: Entity;
  readonly stats: ClipmapStats;
  /** Levels rebuilt since construction, so a test can see the update cost. */
  readonly rebuildCount: number;
  /** Re-centres the levels on a new viewer position. Buffers move, not rebuild. */
  recentre(centre: readonly [number, number]): void;
}

/** Face normals accumulated to vertices, so the surface shades as one skin. */
const computeNormals = (positions: Float32Array, indices: Uint32Array): Float32Array => {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = (indices[i] as number) * 3;
    const b = (indices[i + 1] as number) * 3;
    const c = (indices[i + 2] as number) * 3;
    const ux = (positions[b] as number) - (positions[a] as number);
    const uy = (positions[b + 1] as number) - (positions[a + 1] as number);
    const uz = (positions[b + 2] as number) - (positions[a + 2] as number);
    const vx = (positions[c] as number) - (positions[a] as number);
    const vy = (positions[c + 1] as number) - (positions[a + 1] as number);
    const vz = (positions[c + 2] as number) - (positions[a + 2] as number);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const base of [a, b, c]) {
      normals[base] = (normals[base] as number) + nx;
      normals[base + 1] = (normals[base + 1] as number) + ny;
      normals[base + 2] = (normals[base + 2] as number) + nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i] as number, normals[i + 1] as number, normals[i + 2] as number) || 1;
    normals[i] = (normals[i] as number) / length;
    normals[i + 1] = (normals[i + 1] as number) / length;
    normals[i + 2] = (normals[i + 2] as number) / length;
  }
  return normals;
};

export const buildClipmapGround = (app: Application, parent: Entity, options: ClipmapGroundOptions): ClipmapGround => {
  const config = options.config ?? DEFAULT_CLIPMAP;
  const root = new Entity("ground-clipmap");
  parent.addChild(root);

  const entries = new Map<number, { entity: Entity; mesh: Mesh }>();
  const builtAt = new Map<number, readonly [number, number]>();
  let placements: readonly LevelPlacement[] = [];
  let stats = clipmapStats([]);
  let rebuilds = 0;

  const upload = (index: number, centre: readonly [number, number]): void => {
    const level = buildClipmapLevel(
      { centre, bounds: options.bounds, cuts: options.cuts, config, height: options.height },
      index,
    );
    if (level === null) return;
    let entry = entries.get(index);
    if (entry === undefined) {
      const mesh = new Mesh(app.graphicsDevice);
      const material = options.material.clone();
      // World-metre UVs, so one repeat is `tileMetres` across every level.
      material.diffuseMapTiling = new Vec2(1 / options.tileMetres, 1 / options.tileMetres);
      material.normalMapTiling = new Vec2(1 / options.tileMetres, 1 / options.tileMetres);
      material.diffuseMapOffset = new Vec2(0, 0);
      material.normalMapOffset = new Vec2(0, 0);
      material.update();
      const entity = new Entity(`ground-level-${index}`);
      entity.addComponent("render", { meshInstances: [new MeshInstance(mesh, material)] });
      const render = entity.render;
      if (render !== undefined) {
        render.castShadows = false;
        render.receiveShadows = true;
      }
      root.addChild(entity);
      entry = { entity, mesh };
      entries.set(index, entry);
    }
    entry.mesh.clear(true, false);
    entry.mesh.setPositions(level.positions, 3, level.positions.length / 3);
    entry.mesh.setUvs(0, level.uvs, 2, level.uvs.length / 2);
    entry.mesh.setNormals(computeNormals(level.positions, level.indices), 3, level.positions.length / 3);
    entry.mesh.setIndices(level.indices);
    entry.mesh.update(PRIMITIVE_TRIANGLES);
    rebuilds += 1;
  };

  const pending = new Set<number>();
  const recentre = (centre: readonly [number, number]): void => {
    const placed = placeLevels(config, centre, placements);
    placements = placed.placements;
    // Sub-cell movement is a translation, not a rebuild: it costs nothing and it
    // is what keeps the surface under the viewer between snaps.
    for (const [index, offset] of placed.offsets.entries()) {
      const entry = entries.get(index);
      if (entry !== undefined) entry.entity.setPosition(offset[0], 0, offset[1]);
    }
    for (const index of placed.dirty) pending.add(index);
    // One rebuild per update, innermost first. On a frame where several levels
    // cross their snap together the rest wait a frame each, which is the
    // difference between a bounded per-frame cost and a spike.
    const next = [...pending].sort((a, b) => a - b)[0];
    if (next === undefined) return;
    pending.delete(next);
    const placement = placements[next];
    if (placement === undefined) return;
    upload(next, centre);
    builtAt.set(next, [placement.snapX, placement.snapZ]);
  };

  for (const [index] of levelLayout(config).entries()) {
    upload(index, options.centre);
    const placed = placeLevels(config, options.centre, placements);
    placements = placed.placements;
    const placement = placed.placements[index];
    if (placement !== undefined) builtAt.set(index, [placement.snapX, placement.snapZ]);
  }
  stats = clipmapStats(
    levelLayout(config)
      .map((_, index) => buildClipmapLevel({ centre: options.centre, bounds: options.bounds, cuts: options.cuts, config, height: options.height }, index))
      .filter((level) => level !== null),
  );

  return {
    entity: root,
    get stats() {
      return stats;
    },
    get rebuildCount() {
      return rebuilds;
    },
    recentre,
  };
};

/**
 * The plateau ground drawn as a clipmap instead of a grid of slabs.
 *
 * One mesh per clipmap level, so the ground is one draw call per level rather
 * than one per cell. The material is the ground set the slabs use, with the same
 * world-metre UVs, so the grain is continuous across levels and a cell edge
 * cannot show as a change of scale.
 *
 * This is a second path, not a replacement: `?ground=clipmap` selects it and the
 * slab path stays for comparison, so a before and after frame come from the same
 * build.
 */
import { Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, Vec2, type Application } from "playcanvas";
import { buildClipmap, clipmapStats, DEFAULT_CLIPMAP, type ClipmapConfig, type ClipmapStats, type Rect } from "@echo/terrain";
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
  /** Re-centres the levels on a new viewer position. Buffers move, not rebuild. */
  recentre(centre: readonly [number, number]): void;
}

export const buildClipmapGround = (app: Application, parent: Entity, options: ClipmapGroundOptions): ClipmapGround => {
  const config = options.config ?? DEFAULT_CLIPMAP;
  const root = new Entity("ground-clipmap");
  parent.addChild(root);

  const levels: { entity: Entity; mesh: Mesh; material: StandardMaterial }[] = [];
  // One build per construction. The geometry is the expensive part and it used
  // to be generated twice, once to draw and once to count.
  let stats = clipmapStats([]);
  const build = (centre: readonly [number, number]): void => {
    const geometry = buildClipmap({ centre, bounds: options.bounds, cuts: options.cuts, config, height: options.height });
    stats = clipmapStats(geometry);
    for (const level of geometry) {
      const existing = levels[level.level];
      const material = existing?.material ?? (() => {
        const cloned = options.material.clone();
        // World-metre UVs, so one repeat is `tileMetres` across every level.
        cloned.diffuseMapTiling = new Vec2(1 / options.tileMetres, 1 / options.tileMetres);
        cloned.normalMapTiling = new Vec2(1 / options.tileMetres, 1 / options.tileMetres);
        cloned.diffuseMapOffset = new Vec2(0, 0);
        cloned.normalMapOffset = new Vec2(0, 0);
        cloned.update();
        return cloned;
      })();

      const mesh = existing?.mesh ?? new Mesh(app.graphicsDevice);
      mesh.clear(true, false);
      mesh.setPositions(level.positions, 3, level.positions.length / 3);
      mesh.setUvs(0, level.uvs, 2, level.uvs.length / 2);
      mesh.setNormals(computeNormals(level.positions, level.indices), 3, level.positions.length / 3);
      mesh.setIndices(level.indices);
      mesh.update(PRIMITIVE_TRIANGLES);

      if (existing !== undefined) continue;
      const entity = new Entity(`ground-level-${level.level}`);
      entity.addComponent("render", { meshInstances: [new MeshInstance(mesh, material)] });
      const render = entity.render;
      if (render !== undefined) {
        render.castShadows = false;
        render.receiveShadows = true;
      }
      root.addChild(entity);
      levels[level.level] = { entity, mesh, material };
    }
  };

  build(options.centre);

  return {
    entity: root,
    get stats() {
      return stats;
    },
    recentre: (centre) => build(centre),
  };
};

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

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
 * snapped to its own cell grid and drawn at that snap, so the ground stays
 * where it is while the window over it moves; a level is rebuilt only when its
 * snap actually moves. Rebuilding everything on every cell crossing would
 * rebuild the whole surface thirty-three times a second at walking pace.
 */
import { Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, type Application } from "playcanvas";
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
import { isTwoSetGround, setSurfaceMetres } from "./materials.js";
import type { MacroTone } from "./ground-tone.js";
import type { GroundSurface } from "./site.js";

export interface ClipmapGroundOptions {
  readonly bounds: Rect;
  readonly cuts: readonly Cut[];
  readonly height: (x: number, z: number) => number;
  /**
   * Which ground set covers a world point. One mesh instance per set per level,
   * so the camp clearing stays dust and the apron round a cut stays gravel
   * instead of the whole plateau being drawn in whichever set came first.
   */
  readonly surface: (x: number, z: number) => GroundSurface;
  /**
   * Colour variation at the scale of tens of metres, as a multiplier at a world
   * point. The ground tile is 1.2 m, so past about 150 m a tile is smaller than
   * a pixel and the field averages to one flat brown; this is what keeps the
   * distance from doing that, and it is what the far ground's macro texture
   * carries on the other side of the plateau edge. Without it the plateau ends
   * in a flat tone against a varied one.
   */
  readonly tone: (x: number, z: number) => MacroTone;
  /**
   * How much of the nearer ground set covers a point, 0 to 1, written into the
   * vertex colour's alpha for the ground material to mix by. It is inert until
   * a material reads it: the colour's rgb is already the tone, and alpha is the
   * one channel left that nothing else uses.
   */
  readonly blend?: (x: number, z: number) => number;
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

/** One level drawn with one ground set. A level carries as many as it covers. */
interface SubMesh {
  readonly kind: string;
  readonly entity: Entity;
  readonly mesh: Mesh;
}

export const buildClipmapGround = (app: Application, parent: Entity, options: ClipmapGroundOptions): ClipmapGround => {
  const config = options.config ?? DEFAULT_CLIPMAP;
  const root = new Entity("ground-clipmap");
  parent.addChild(root);

  const entries = new Map<number, SubMesh[]>();
  const materials = new Map<string, StandardMaterial>();
  let placements: readonly LevelPlacement[] = [];
  let stats = clipmapStats([]);
  let rebuilds = 0;

  /**
   * The material for one ground set: the set's own maps, tiled at the set's own
   * metres, cloned once and shared by every level that covers that set. Two
   * sets that differ only in tiling still get their own clone, so a change to
   * one cannot leak into the other.
   */
  const materialFor = (surface: GroundSurface): StandardMaterial => {
    const found = materials.get(surface.kind);
    if (found !== undefined) return found;
    const material = surface.material.clone();
    // The set's metres go through the one function that sets them, which is what
    // the plateau's own material uses. It carries the gloss tiling, the 0.324 m
    // detail normal and the nine-tile second colour sample with it. Setting the
    // two map tilings by hand here was a second answer to the same question and
    // it had drifted: this copy had a 2.7-tile rotated second sample where the
    // plateau has nine tiles square, so the two ground paths drew different sand.
    // The clone is not in the two-set WeakSet, so the guard inside
    // setSurfaceMetres cannot see that this material's detail slot carries the
    // camp's dust. The original is in hand here, so the answer is passed in.
    setSurfaceMetres(material, surface.tileMetres, { band: !isTwoSetGround(surface.material) });
    // The tone rides in the vertex colour, which only ever darkens: the engine
    // clamps the attribute at 1.0, so the field runs from 1.0 down.
    material.diffuseVertexColor = true;
    material.update();
    materials.set(surface.kind, material);
    return material;
  };

  const upload = (index: number, centre: readonly [number, number]): void => {
    const level = buildClipmapLevel(
      { centre, bounds: options.bounds, cuts: options.cuts, config, height: options.height },
      index,
    );
    if (level === null) return;
    const normals = computeNormals(level.positions, level.indices);
    // One tone per vertex, the same field the slab path multiplied each slab by,
    // so the plateau and the far ground vary at the same scale across the join.
    const vertices = level.positions.length / 3;
    const colours = new Float32Array(vertices * 4);
    for (let v = 0; v < vertices; v += 1) {
      const tone = options.tone(level.positions[v * 3] as number, level.positions[v * 3 + 2] as number);
      // Three channels, because the field is three channels: two-sided around
      // MACRO_BASE, with a hue swing and a trodden zone under the camp. Spending
      // it as one number and re-applying a fixed 1.2% warm cast, which is what
      // this line used to do, throws away the part a player walks over.
      colours[v * 4] = tone.r;
      colours[v * 4 + 1] = tone.g;
      colours[v * 4 + 2] = tone.b;
      // Inverted here, and only here. The field runs 1 in the middle of the
      // clearing to 0 outside it, and three consumers read it that way: surfaceAt,
      // the footstep model's groundKindAt, and the comment on clearingAt itself.
      // The shader's setWeight runs the other way: mix(albedoSecond, albedoTexture,
      // setWeight) makes 1.0 the material's own map, which is sand, and 0.0 the
      // second set, which is dust. Feeding the field in directly drew the camp as
      // sand and the open plateau as dust.
      colours[v * 4 + 3] = options.blend === undefined ? 1 : 1 - options.blend(level.positions[v * 3] as number, level.positions[v * 3 + 2] as number);
    }

    // Which ground set each triangle is in, decided at the triangle's own centre
    // so a set's edge falls on a cell boundary instead of on whichever corner
    // happened to be tested first.
    const buckets = new Map<string, { surface: GroundSurface; indices: number[] }>();
    for (let i = 0; i < level.indices.length; i += 3) {
      const a = level.indices[i] as number;
      const b = level.indices[i + 1] as number;
      const c = level.indices[i + 2] as number;
      const cx = ((level.positions[a * 3] as number) + (level.positions[b * 3] as number) + (level.positions[c * 3] as number)) / 3;
      const cz = ((level.positions[a * 3 + 2] as number) + (level.positions[b * 3 + 2] as number) + (level.positions[c * 3 + 2] as number)) / 3;
      const surface = options.surface(cx, cz);
      const bucket = buckets.get(surface.kind);
      if (bucket === undefined) buckets.set(surface.kind, { surface, indices: [a, b, c] });
      else bucket.indices.push(a, b, c);
    }

    const previous = entries.get(index) ?? [];
    const kept: SubMesh[] = [];
    for (const [kind, bucket] of buckets) {
      const existing = previous.find((candidate) => candidate.kind === kind);
      const mesh = existing?.mesh ?? new Mesh(app.graphicsDevice);
      // `clear` destroys the vertex buffer, so the setters below allocate a new
      // one - and a buffer the frame in flight may still be reading is the one
      // thing that costs far more than the bytes it carries. The ground rebuilds
      // its finest level every 15 cm of walking (the snap is the cell), so this
      // ran on most frames a moving player drew. PlayCanvas allocates a larger
      // buffer by itself when the data does not fit, so the clear is only needed
      // when the level genuinely grew - which is when the geometry, not the
      // viewer, changed.
      const vertexCount = level.positions.length / 3;
      const capacity = existing?.mesh.vertexBuffer?.numVertices ?? 0;
      if (existing === undefined || vertexCount > capacity) mesh.clear(true, false);
      mesh.setPositions(level.positions, 3, vertexCount);
      mesh.setUvs(0, level.uvs, 2, level.uvs.length / 2);
      mesh.setNormals(normals, 3, level.positions.length / 3);
      mesh.setColors(colours, 4, vertices);
      mesh.setIndices(new Uint32Array(bucket.indices));
      mesh.update(PRIMITIVE_TRIANGLES);
      let sub = existing;
      if (sub === undefined) {
        // The buffers go in before the mesh instance is made. An instance built
        // on an empty mesh takes its shader variant from a vertex buffer that
        // has no colour attribute yet, and filling one in afterwards does not
        // give the colours back: the ground renders at full brightness with the
        // tone sitting unused in the buffer.
        const entity = new Entity(`ground-level-${index}-${kind}`);
        entity.addComponent("render", { meshInstances: [new MeshInstance(mesh, materialFor(bucket.surface))] });
        const render = entity.render;
        if (render !== undefined) {
          render.castShadows = false;
          render.receiveShadows = true;
        }
        root.addChild(entity);
        sub = { kind, entity, mesh };
      }
      kept.push(sub);
    }
    // A set that no longer covers this level leaves nothing behind to draw.
    for (const sub of previous) {
      if (kept.includes(sub)) continue;
      sub.entity.destroy();
      sub.mesh.destroy();
    }
    entries.set(index, kept);
    rebuilds += 1;
  };

  const pending = new Set<number>();
  const recentre = (centre: readonly [number, number]): void => {
    const placed = placeLevels(config, centre, placements);
    placements = placed.placements;
    // Nothing is translated here on purpose. The geometry is built at the snap,
    // so the snap is where it is drawn; moving the mesh by the sub-cell
    // remainder would drag the ground along with the viewer, and at the outer
    // levels that remainder is up to half a 19.2 m cell.
    for (const index of placed.dirty) pending.add(index);
    // More than one level dirty means the viewer did not walk, it moved: a
    // spawn, a fast travel, a capture camera being placed. Then every dirty
    // level is rebuilt in this update, because one-per-update is a steady-state
    // budget and a discontinuity is not steady state. With the budget applied
    // to a 42 m jump, 11.0% of the plateau had no level drawn on it four
    // updates later — a band of nothing between the rebuilt near ground and the
    // far ground still sitting where the viewer used to be.
    if (placed.dirty.length > 1) {
      for (const index of [...pending].sort((a, b) => a - b)) {
        pending.delete(index);
        upload(index, centre);
      }
      return;
    }
    // One rebuild per update, innermost first. On a frame where two levels cross
    // their snap together while walking, the second waits a frame, which is the
    // difference between a bounded per-frame cost and a spike.
    const next = [...pending].sort((a, b) => a - b)[0];
    if (next === undefined) return;
    pending.delete(next);
    upload(next, centre);
  };

  const built: ReturnType<typeof buildClipmapLevel>[] = [];
  for (const [index] of levelLayout(config).entries()) {
    upload(index, options.centre);
    placements = placeLevels(config, options.centre, placements).placements;
    built.push(buildClipmapLevel({ centre: options.centre, bounds: options.bounds, cuts: options.cuts, config, height: options.height }, index));
  }
  // What each cloned set is actually wired with, readable from the page. The
  // clone is the material that draws most of the frame, and three of these
  // fields decide whether the detail slot can reach a pixel: the map in it, the
  // mode, and whether the custom chunk is installed at all. A frame cannot tell
  // "the dust is in the slot and mixed out" from "the dust is not in the slot",
  // and those two have different fixes.
  (globalThis as { __ECHO_GROUND_MATERIALS__?: unknown }).__ECHO_GROUND_MATERIALS__ = () =>
    [...materials.entries()].map(([kind, material]) => ({
      kind,
      detailMap: material.diffuseDetailMap?.name ?? null,
      detailMode: material.diffuseDetailMode,
      detailTiling: [material.diffuseDetailMapTiling.x, material.diffuseDetailMapTiling.y],
      // The weight map is built from a canvas and has no name, so a name reports
      // "" for present-and-unnamed and null for absent - two different states that
      // read alike. The size cannot be misread: the bake is 256 square, the
      // `?weight=white` probe is 1 square, and absent is null. If pinning the
      // weight changes no pixel, this says whether the map reached the set or
      // whether the shader ever sampled it.
      aoMap: material.aoMap === null ? null : {
        name: material.aoMap.name,
        size: [material.aoMap.width, material.aoMap.height],
      },
      aoChannel: material.aoMapChannel,
      aoIntensity: material.aoIntensity,
      // Read raw, not through `isTwoSetGround`: this dump has to run on a tree
      // that predates the marker it is meant to inspect, or it is a check that
      // cannot fire on the very arm it exists to diagnose.
      twoSetParameter: material.getParameter("twoSetGround") !== undefined,
      customDiffuse: material.shaderChunks.glsl.get("diffuse") !== undefined,
      gravelAlbedo: (material.getParameter("gravelAlbedo") as { name?: string } | undefined)?.name ?? null,
    }));
  const measured = clipmapStats(built.filter((level) => level !== null));
  // One draw per level per ground set, not one per level: the split is what
  // keeps the camp dust and the apron gravel, and this is what it costs.
  stats = { ...measured, drawCalls: [...entries.values()].reduce((total, subs) => total + subs.length, 0) };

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

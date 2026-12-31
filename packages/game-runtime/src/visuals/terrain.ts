/**
 * The far ground: three concentric rings that start where the plateau ends.
 *
 * `worldBounds` is a flat 800 x 120 m plateau the level owns. Everything
 * outside it is this mesh: real relief out to 2 km, a hole exactly the size of
 * the plateau, and a rim at y = 0, so the two meet without a step.
 *
 * The rings are disjoint: each one has a hole where the finer ring sits, so
 * there is nothing to swap and nothing to cull. Turning one off would open a
 * hole in the world, which is why all three stay in the scene and only their
 * vertex spacing changes with distance:
 *
 *   plateau_lod0   860 x 500 m    2 m      88,616 tris
 *   plateau_lod1  1400 x 1400 m   7 m      64,808 tris
 *   plateau_lod2  4000 x 4000 m  35 m      24,024 tris
 *
 * The height fields are the same relief quantised to int16 centimetres, so
 * anything placed on the ground asks `heightAt` instead of guessing y = 0.
 */
import { Entity, StandardMaterial, Vec2, type Application, type Mesh, type Texture } from "playcanvas";
import { setSurfaceMetres, isTwoSetGround } from "./materials.js";
import { VALLEY, displaceFarGround, displaceHeightFields, type GlbGeometry, type ValleyProfile } from "./valley.js";
import { colourTexture } from "./textures.js";
import { toneTileValue } from "./tone-tile.js";

export interface HeightField {
  /** Samples along x. */
  readonly nx: number;
  /** Samples along z. */
  readonly nz: number;
  /** Distance between samples, in metres. */
  readonly step: number;
  /** World x of sample 0. */
  readonly x0: number;
  /** World z of sample 0. */
  readonly z0: number;
  /** Row-major, x fastest, in metres. */
  readonly heights: Float32Array;
}

interface HeightFieldJson {
  readonly nx?: unknown;
  readonly nz?: unknown;
  readonly step_m?: unknown;
  readonly origin?: unknown;
  readonly b64?: unknown;
}

/** Decodes the registry's height field: int16 centimetres in base64. */
export const decodeHeightField = (raw: unknown): HeightField | null => {
  if (raw === null || typeof raw !== "object") return null;
  const data = raw as HeightFieldJson;
  const nx = Number(data.nx);
  const nz = Number(data.nz);
  const step = Number(data.step_m);
  const origin = Array.isArray(data.origin) ? data.origin : null;
  if (!Number.isInteger(nx) || !Number.isInteger(nz) || !Number.isFinite(step) || origin === null) return null;
  if (typeof data.b64 !== "string") return null;
  const binary = atob(data.b64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const counts = new Int16Array(bytes.buffer, 0, bytes.length / 2);
  if (counts.length !== nx * nz) return null;
  const heights = new Float32Array(counts.length);
  for (let index = 0; index < counts.length; index += 1) heights[index] = (counts[index] as number) / 100;
  return { nx, nz, step, x0: Number(origin[0]), z0: Number(origin[1]), heights };
};

/** Bilinear height at a world x/z, or null outside the grid. */
export const sampleHeight = (field: HeightField | null, x: number, z: number): number | null => {
  if (field === null) return null;
  const fx = (x - field.x0) / field.step;
  const fz = (z - field.z0) / field.step;
  if (!(fx >= 0) || !(fz >= 0) || fx >= field.nx - 1 || fz >= field.nz - 1) return null;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const h = field.heights;
  const stride = field.nx;
  const a = h[iz * stride + ix] as number;
  const b = h[iz * stride + ix + 1] as number;
  const c = h[(iz + 1) * stride + ix] as number;
  const d = h[(iz + 1) * stride + ix + 1] as number;
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
};

/**
 * Ground height in world metres. The fine field covers the plateau, its rim
 * band and the near dunes; the coarse one covers the rest of the 4 km. Outside
 * both, the answer is the plateau level, which is what the horizon does anyway.
 */
export const groundHeight = (fields: readonly (HeightField | null)[], x: number, z: number): number => {
  for (const field of fields) {
    const height = sampleHeight(field, x, z);
    if (height !== null) return height;
  }
  return 0;
};

/** What the boot step hands the scene: loaded rings and their height fields. */
export interface TerrainAssets {
  readonly rings: readonly Entity[];
  readonly fields: readonly (HeightField | null)[];
  /** Each ring's own vertex data, read from the GLB before the engine uploaded it. */
  readonly geometry?: readonly (GlbGeometry | null)[];
}

export interface TerrainOptions {
  /**
   * Colour variation at the scale of tens of metres, the same field the plateau
   * carries, baked into a tile and multiplied per pixel from the detail slot.
   *
   * Per pixel and not per vertex, because this mesh's vertices are 107 m apart
   * on its first ring: a vertex colour across that is a hundred metre ramp, and
   * a hundred metre ramp beside the plateau's 40 m one is a visible line at the
   * join. The texture does not care how far apart the vertices are.
   */
  readonly tone: (x: number, z: number) => number;
  /** World metres one repeat of the tone covers, so the bake tiles on the field's own period. */
  readonly toneMetres: number;
  /** Material carrying the ground PBR set; cloned once per ring. */
  readonly material: StandardMaterial;
  /** World metres one repeat of the material's maps covers. */
  readonly tileMetres: number;
  /** The play area: the valley's fall starts at its edge and never crosses it. */
  readonly bounds: { readonly x: number; readonly z: number };
  /** The valley cut. Off by `enabled: false` and the bake's own surface is back. */
  readonly valley?: ValleyProfile;
  /** The rings' vertex data, from the GLB. Without it the valley is not cut. */
  readonly geometry?: readonly (GlbGeometry | null)[] | undefined;
}

/** What a far-ground node carries whichever component kind the loader gave it. */
interface RenderablePart {
  material?: StandardMaterial;
  castShadows: boolean;
  receiveShadows: boolean;
  meshInstances: { material: StandardMaterial }[];
}

export interface TerrainHandle {
  readonly root: Entity;
  heightAt(x: number, z: number): number;
  /** The drawn rings, so a caller can bake into their vertices once the ground is known. */
  readonly rings: readonly Entity[];
  /** The one material every ring draws with. */
  readonly material: StandardMaterial;
  dispose(): void;
}

/**
 * The plateau's tone, baked so it can be sampled per pixel.
 *
 * The bake is made periodic rather than trusting the field to be: each texel
 * blends the field at its own position with the field one period back in each
 * axis, weighted by where it sits in the tile, so the value at u = 1 is the
 * value at u = 0 by construction. A tiled field that is not periodic shows a
 * crease every period, and at 400 m a crease is a line.
 *
 * Values are the multiplier itself, so the far ground multiplies by the number
 * the plateau multiplies by rather than by something that merely looks similar.
 */
export const terrainToneTexture = (
  app: Application,
  tone: (x: number, z: number) => number,
  metres: number,
): Texture => {
  // 512 across 1280 m is 2.5 m per texel, sixteen texels across a 40 m feature:
  // the same density the 256 over 320 m had, spread over four field periods so
  // the far ground shows under four repeats instead of fifteen.
  const size = 512;
  const value = toneTileValue(tone, metres);
  const values = new Float32Array(size * size);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) values[j * size + i] = value(i / size, j / size);
  }
  const scaled = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) scaled[i] = Math.max(0, Math.min(255, (values[i] as number) * 255));
  return colourTexture(app, size, scaled, (level) => [level, level, level]);
};

/** The ground material with the two-sample tiling a ring needs. */
const ringMaterial = (source: StandardMaterial, tileMetres: number, tone?: Texture, toneMetres = 1): StandardMaterial => {
  const material = source.clone();
  // The far ground is the same sand continuing, so its metres come from the one
  // function the plateau uses: the gloss tiling, the detail normal and the
  // nine-tile second colour sample come with it.
  setSurfaceMetres(material, tileMetres);
  // The distance variation, per pixel, from the plateau's own field: a multiply,
  // the same operation the plateau's vertex colour performs. It takes the detail
  // slot, so the far ground gives up the plateau's nine-tile second colour
  // sample: at four hundred metres a 10.8 m band is four pixels of a field that
  // is already varying at 1280 m, and the tone is the layer that still has
  // something to say at that distance.
  //
  // Not on a two-set material: that chunk reads the detail texture as the second
  // set's albedo, so the tone would be sampled as sand. The scene hands the far
  // ground the library's sand for exactly this reason, and the guard is here so a
  // later caller cannot quietly get it wrong. Same rule the slab builder follows.
  if (tone !== undefined && !isTwoSetGround(material)) {
    material.diffuseDetailMap = tone;
    material.diffuseDetailMapTiling = new Vec2(1 / toneMetres, 1 / toneMetres);
    material.diffuseDetailMapRotation = 0;
    material.diffuseDetailMode = "mul";
  }
  material.update();
  return material;
};

/**
 * Bake a shadow term into the far ground's vertex colours.
 *
 * The rings arrive as containers with their own vertex buffers, so the colours go
 * on the mesh itself; the material then has to be told to read them, which is the
 * one line that decides whether any of this reaches the frame. The count of
 * shadowed vertices is published so a frame can say whether the bake did
 * anything rather than being argued about.
 */
export const bakeGroundShadow = (
  rings: readonly Entity[],
  material: StandardMaterial,
  term: (x: number, y: number, z: number) => number,
  level: number,
): { vertices: number; shadowed: number } => {
  let vertices = 0;
  let shadowed = 0;
  for (const ring of rings) {
    ring.forEach((node) => {
      const render = (node as Entity & { render?: { meshInstances: { mesh: Mesh; material: StandardMaterial }[] } }).render;
      if (render === undefined) return;
      for (const instance of render.meshInstances) {
        const count = instance.mesh.vertexBuffer?.numVertices ?? 0;
        if (count === 0) continue;
        const positions = new Float32Array(count * 3);
        instance.mesh.getPositions(positions);
        const colours = new Float32Array(count * 4);
        for (let index = 0; index < count; index += 1) {
          const shade = term(positions[index * 3] as number, positions[index * 3 + 1] as number, positions[index * 3 + 2] as number);
          if (shade < 1) shadowed += 1;
          const value = 1 + (level - 1) * shade;
          colours[index * 4] = value;
          colours[index * 4 + 1] = value;
          colours[index * 4 + 2] = value;
          colours[index * 4 + 3] = 1;
        }
        instance.mesh.setColors(colours, 4, count);
        instance.material = material;
        vertices += count;
      }
    });
  }
  material.diffuseVertexColor = true;
  material.update();
  return { vertices, shadowed };
};

/**
 * Parents the loaded rings and hands out ground queries. The ring entities
 * arrive from the boot step, already instantiated from their containers.
 */
export const buildTerrain = (
  app: Application,
  parent: Entity,
  rings: readonly Entity[],
  fields: readonly (HeightField | null)[],
  options: TerrainOptions,
): TerrainHandle => {
  const root = new Entity("far-ground");
  parent.addChild(root);
  // Where the far ground's time goes, published the moment each part finishes.
  // The scene's own marks say the ground stage costs seconds; this says which of
  // the four parts of it does.
  const started = performance.now();
  const marks: Record<string, number> = {};
  const mark = (name: string): void => {
    marks[name] = Math.round(performance.now() - started);
    (globalThis as { __ECHO_TERRAIN_MARKS__?: Record<string, number> }).__ECHO_TERRAIN_MARKS__ = marks;
  };
  // The valley, before anything is measured or drawn: the height fields and the
  // mesh are one surface, and both have to carry the fall or `heightAt` puts a
  // prop on ground that is not there.
  const valley = options.valley ?? VALLEY;
  const cut = displaceFarGround(rings, options.geometry ?? [], options.bounds, valley);
  mark("valley-mesh");
  // The height fields move only when the drawn mesh moved with them. A ring that
  // could not be cut keeps the height the file baked; cutting the fields anyway
  // would put every prop in the valley on ground that is not drawn, which is the
  // two-answers defect this path exists to prevent. Degrading together is the
  // answer, and it is logged rather than thrown: the far ground at its baked
  // height is a surface, not a stopped game.
  const meshCut = cut.rings > 0 && cut.ringsDisplaced === cut.rings;
  const samples = meshCut ? displaceHeightFields(fields, options.bounds, valley) : 0;
  mark("valley-fields");
  const tone = terrainToneTexture(app, options.tone, options.toneMetres);
  mark("tone-texture");
  const material = ringMaterial(options.material, options.tileMetres, tone, options.toneMetres);
  mark("material");
  for (const ring of rings) {
    ring.forEach((node) => {
      // Both component kinds, because a glTF instantiation is not guaranteed to
      // hand back the one this loop was written against: an instantiated
      // container can arrive with model components, and a walk that only reads
      // `render` reports nothing for the whole far ground and then sets no
      // material on it either. The pixel walk in the capture tool learned the
      // same lesson the same way.
      const renderable = node as Entity & {
        render?: RenderablePart;
        model?: RenderablePart;
      };
      const part = renderable.render ?? renderable.model;
      if (part === undefined) return;
      // The GLB carries no material, so an instantiated ring arrives with the
      // engine's default white one. Setting the component's material is not
      // enough: the mesh instances are what the renderer draws.
      if (part.material !== undefined) part.material = material;
      for (const meshInstance of part.meshInstances) meshInstance.material = material;
      // The far ground receives the sun's shadow but never casts one: it is
      // below every caster and a 4 km shadow caster would only cost fill.
      part.castShadows = false;
      part.receiveShadows = true;
    });
    root.addChild(ring);
  }
  (globalThis as { __ECHO_VALLEY__?: unknown }).__ECHO_VALLEY__ = {
    enabled: valley.enabled,
    depth: valley.depth,
    run: valley.run,
    sector: [valley.fromBearing, valley.toBearing],
    rings: cut.rings,
    ringsDisplaced: cut.ringsDisplaced,
    meshVertices: cut.vertices,
    meshVerticesMoved: cut.moved,
    heightSamplesMoved: samples,
    meshCut,
    ringsWithoutMesh: cut.ringsWithoutMesh,
  };
  return {
    root,
    heightAt: (x: number, z: number): number => groundHeight(fields, x, z),
    rings,
    material,
    dispose: () => {
      root.destroy();
      material.destroy();
    },
  };
};

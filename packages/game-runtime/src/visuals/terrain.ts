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
import { Entity, StandardMaterial, Vec2, type Application, type Texture } from "playcanvas";
import { fbm } from "@echo/terrain";
import { colourTexture, sampleField } from "./textures.js";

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
}

export interface TerrainOptions {
  /** Macro map stretched over the far ground, so distance is not one value. */
  readonly macro?: Texture;
  /** Material carrying the ground PBR set; cloned once per ring. */
  readonly material: StandardMaterial;
  /** World metres one repeat of the material's maps covers. */
  readonly tileMetres: number;
}

export interface TerrainHandle {
  readonly root: Entity;
  heightAt(x: number, z: number): number;
  dispose(): void;
}

/** Period of the terrain's macro layer: large enough to survive at 2 km. */
export const TERRAIN_MACRO_METRES = 60;

/**
 * A map made to be stretched over sixty metres.
 *
 * The sand albedo cannot do this job: it was authored to tile at 1.2 m, so its
 * own contrast is a few units out of 255, and overlay mode modulates by the
 * contrast of the map it is given. Frequency was never the problem. This map is
 * built from the same fbm the ground uses, with its value range spread across
 * most of the byte range on purpose, so the overlay has something to say at a
 * distance where every metre of texture has averaged itself away.
 */
export const terrainMacroTexture = (app: Application): { texture: Texture; min: number; max: number } => {
  const size = 256;
  const values = sampleField(size, (u, v) => {
    const broad = fbm(u, v, 4, 4, 91.7);
    const mid = fbm(u, v, 12, 3, 33.1);
    const fine = fbm(u, v, 32, 2, 7.9);
    return broad * 0.62 + mid * 0.28 + fine * 0.1;
  });
  let min = 1;
  let max = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = Math.max(1e-6, max - min);
  const scaled = new Float32Array(values.length);
  let byteMin = 255;
  let byteMax = 0;
  for (let i = 0; i < values.length; i += 1) {
    const t = ((values[i] as number) - min) / span;
    const byte = 40 + t * 175;
    scaled[i] = byte;
    if (byte < byteMin) byteMin = byte;
    if (byte > byteMax) byteMax = byte;
  }
  const texture = colourTexture(app, size, scaled, (level) => [level, level, level]);
  return { texture, min: byteMin, max: byteMax };
};

/** The ground material with the two-sample tiling a ring needs. */
const ringMaterial = (source: StandardMaterial, tileMetres: number, macro?: Texture): StandardMaterial => {
  const material = source.clone();
  material.diffuseMapTiling = new Vec2(1 / tileMetres, 1 / tileMetres);
  material.normalMapTiling = new Vec2(1 / tileMetres, 1 / tileMetres);
  // A second sample of the same map, rotated 90 degrees and 2.7x larger, is what
  // stops the ring reading as a grid: the two periods never line up.
  if (material.diffuseMap !== null) {
    material.diffuseDetailMap = macro ?? material.diffuseMap;
    // The second sample is the macro layer, not a second grain. At 2.7 tiles it
    // was a 3.2 m pattern, which minifies to its own mean past about a hundred
    // metres and left the far ground one flat value; at sixty metres it is a
    // variation the distance cannot average away.
    material.diffuseDetailMapTiling = new Vec2(1 / TERRAIN_MACRO_METRES, 1 / TERRAIN_MACRO_METRES);
    material.diffuseDetailMapRotation = 90;
    material.diffuseDetailMode = "overlay";
  }
  material.update();
  return material;
};

/**
 * Parents the loaded rings and hands out ground queries. The ring entities
 * arrive from the boot step, already instantiated from their containers.
 */
export const buildTerrain = (
  parent: Entity,
  rings: readonly Entity[],
  fields: readonly (HeightField | null)[],
  options: TerrainOptions,
): TerrainHandle => {
  const root = new Entity("far-ground");
  parent.addChild(root);
  const material = ringMaterial(options.material, options.tileMetres, options.macro);
  for (const ring of rings) {
    ring.forEach((node) => {
      const renderable = node as Entity & {
        render?: { material: StandardMaterial; castShadows: boolean; receiveShadows: boolean; meshInstances: { material: StandardMaterial }[] };
      };
      if (renderable.render === undefined) return;
      // The GLB carries no material, so an instantiated ring arrives with the
      // engine's default white one. Setting the component's material is not
      // enough: the mesh instances are what the renderer draws.
      renderable.render.material = material;
      for (const meshInstance of renderable.render.meshInstances) meshInstance.material = material;
      // The far ground receives the sun's shadow but never casts one: it is
      // below every caster and a 4 km shadow caster would only cost fill.
      renderable.render.castShadows = false;
      renderable.render.receiveShadows = true;
    });
    root.addChild(ring);
  }
  return {
    root,
    heightAt: (x: number, z: number): number => groundHeight(fields, x, z),
    dispose: () => {
      root.destroy();
      material.destroy();
    },
  };
};

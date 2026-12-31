/**
 * What one clipmap rebuild costs, in CPU, with no browser and no GPU.
 *
 * A frame budget cannot see this. The ground is rebuilt inside the update
 * handler, synchronously, and the only place it shows up is a frame that took
 * forty milliseconds instead of sixteen - which a mean hides and a software
 * renderer's two-second frames hide completely. So the work is timed on its own,
 * here, where a number in milliseconds means something.
 *
 * What is real and what is not:
 *
 * - The mesh builder is the shipped one (`buildClipmapLevel`) and the height
 *   function is the shipped one - `supportContext` and `groundSurface` from
 *   @echo/support, with the level's own cuts and the same ripple and edge ridge
 *   the scene builds. This is the geometry the player walks on, sampled through
 *   the same relief the runtime samples.
 *
 * An earlier version of this file passed a stand-in height function built on
 * `fbm(x, z, octaves)`. `fbm` takes five arguments - `fbm(u, v, baseFrequency,
 * octaves, seed)` - so the octave loop never ran, the relief contributed zero,
 * and the rebuild measured at 40 ms instead of the 90 it costs. A stand-in that
 * silently does nothing is worse than no measurement.
 * - The normals, the tone loop and the surface bucketing are copied from
 *   `packages/game-runtime/src/visuals/clipmap-ground.ts` and are the same work.
 * - The tone and surface *functions* are stand-ins: the real ones live in the
 *   runtime and reach the renderer. The loops they run inside are the real cost;
 *   the per-call cost of the tone field is not.
 * - The GPU buffer writes (`mesh.clear`, `setPositions`, `setIndices`, ...) are
 *   not here at all, so every number below is a floor.
 *
 * Run: pnpm rebuild-cost
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_CLIPMAP,
  DEFAULT_RIPPLES,
  buildClipmapLevel,
  createEdgeRidge,
  createRipples,
  levelLayout,
  type Bounds,
  type Rect,
} from "@echo/terrain";
import { groundSurface, supportContext } from "@echo/support";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
/** Where the camp is: the same constant the scene uses for its ripple field. */
const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];

/** The manifest's own structure list, as `supportContext` takes it. */
type Structures = Parameters<typeof supportContext>[0];

interface LevelFile {
  readonly worldBounds: { readonly x: number; readonly z: number };
  readonly structures?: Structures;
  readonly spawn: { readonly position: readonly [number, number, number] };
}

const level = JSON.parse(readFileSync(resolve(REPO_ROOT, "levels/giza/GIZA_FIELD_BASE.level.json"), "utf8")) as LevelFile;
// Two shapes, not one: `Bounds` is the level's extent, which the support
// surface and the edge ridge take, and `Rect` is the world rectangle a clipmap
// level is built over.
const bounds: Bounds = { x: level.worldBounds.x, z: level.worldBounds.z };
const rect: Rect = {
  x0: -level.worldBounds.x / 2,
  x1: level.worldBounds.x / 2,
  z0: -level.worldBounds.z / 2,
  z1: level.worldBounds.z / 2,
};

// The scene's own construction, in the same order: the support surface from the
// level's cuts, the ripple field that the plateau carries and a cut floor does
// not, and the edge ridge that benches the escarpment.
const support = supportContext(level.structures ?? [], bounds);
const rippleOnly = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: CAMP_CENTRE });
const surfaceHeight = groundSurface(support, rippleOnly);
const edgeRidge = createEdgeRidge(bounds);
const height = (x: number, z: number): number => surfaceHeight(x, z) + edgeRidge(x, z);

/**
 * The two functions that reach the renderer are stand-ins: the real tone field
 * lives in `visuals/ground-tone.ts` and the real surface in `visuals/site.ts`,
 * and both are cheap per call compared with the relief. The loops they run
 * inside are the real cost.
 */
const tone = (_x: number, _z: number): { r: number; g: number; b: number } => ({ r: 0.5, g: 0.45, b: 0.4 });
const surfaceKind = (x: number, z: number): string => (Math.abs(x) + Math.abs(z) < 40 ? "dust" : "sand");

/** Copied verbatim from clipmap-ground.ts: the same normals the ground is drawn with. */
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

const layout = levelLayout(DEFAULT_CLIPMAP);
const centre: readonly [number, number] = [level.spawn.position[0], level.spawn.position[2]];
const rows: string[] = [];
let total = 0;

for (const [index, { cell }] of layout.entries()) {
  const startedAt = performance.now();
  const built = buildClipmapLevel({ centre, bounds: rect, config: DEFAULT_CLIPMAP, height }, index);
  const builtAt = performance.now();
  if (built === null) {
    rows.push(`level ${index} (cell ${cell} m): nothing to build at this reach`);
    continue;
  }
  const normals = computeNormals(built.positions, built.indices);
  const normalsAt = performance.now();
  const vertices = built.positions.length / 3;
  const colours = new Float32Array(vertices * 4);
  for (let v = 0; v < vertices; v += 1) {
    const value = tone(built.positions[v * 3] as number, built.positions[v * 3 + 2] as number);
    colours[v * 4] = value.r;
    colours[v * 4 + 1] = value.g;
    colours[v * 4 + 2] = value.b;
    colours[v * 4 + 3] = 1;
  }
  const toneAt = performance.now();
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < built.indices.length; i += 3) {
    const a = built.indices[i] as number;
    const b = built.indices[i + 1] as number;
    const c = built.indices[i + 2] as number;
    const cx = ((built.positions[a * 3] as number) + (built.positions[b * 3] as number) + (built.positions[c * 3] as number)) / 3;
    const cz = ((built.positions[a * 3 + 2] as number) + (built.positions[b * 3 + 2] as number) + (built.positions[c * 3 + 2] as number)) / 3;
    const kind = surfaceKind(cx, cz);
    const bucket = buckets.get(kind);
    if (bucket === undefined) buckets.set(kind, [a, b, c]);
    else bucket.push(a, b, c);
  }
  const bucketAt = performance.now();
  total += bucketAt - startedAt;
  rows.push(
    `level ${index} (cell ${cell} m): build ${(builtAt - startedAt).toFixed(1)} | normals ${(normalsAt - builtAt).toFixed(1)} | tone ${(toneAt - normalsAt).toFixed(1)} | bucket ${(bucketAt - toneAt).toFixed(1)} = ${(bucketAt - startedAt).toFixed(1)} ms | ${vertices} verts, ${built.indices.length / 3} tris, ${buckets.size} set(s), ${normals.length} normal floats`,
  );
}

console.log(rows.join("\n"));
console.log(`\nall ${layout.length} levels: ${total.toFixed(1)} ms (CPU only; GPU buffer writes are not included)`);

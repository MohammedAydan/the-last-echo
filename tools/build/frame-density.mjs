/**
 * How much of a frame is objects, and how much is bare ground.
 *
 * This exists because "the frame looks sparse" is not a measurement and cannot
 * be argued with. It answers two numbers that can: how many distinct objects are
 * visible per thousand pixels, and what share of the ground half of the frame
 * carries nothing on it. Both are computable from the level and the camera alone,
 * with no renderer, which is why they can be re-run on a tree in a second and
 * compared with a reference frame that was measured the same way.
 *
 * Method, and its limits, stated because a number without them is a claim:
 *
 *   - each entity's world-space bounding box is projected through the spawn
 *     camera at 1600x900 with a 68 degree vertical field of view, and filled
 *     into a coverage raster in painter's order
 *   - boxes, not meshes: coverage is an upper bound, so the true bare share is a
 *     little higher than the number printed
 *   - no occlusion, no terrain, no shading: a prop hidden behind a tent still
 *     counts, and the ground plane is assumed to be the lower half of the frame
 *     (true for a level camera at the spawn pose, which is the pose that matters)
 *   - object counts are entities that project inside the frame within 25 m
 *
 * Run: node tools/build/frame-density.mjs [--level levels/giza/GIZA_FIELD_BASE.level.json]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const WIDTH = 1600;
const HEIGHT = 900;
const FOV_DEGREES = 68;
const MAX_DISTANCE = 25;
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

const root = resolve(import.meta.dirname, "../..");
const levelArg = process.argv.indexOf("--level");
const levelPath = levelArg === -1 ? "levels/giza/GIZA_FIELD_BASE.level.json" : (process.argv[levelArg + 1] ?? "");
const level = JSON.parse(readFileSync(resolve(root, levelPath), "utf8"));
const registry = JSON.parse(readFileSync(resolve(root, "assets/manifests/asset-registry.json"), "utf8"));
const catalogue = JSON.parse(readFileSync(resolve(root, "assets/manifests/asset-catalog.json"), "utf8"));
const entries = new Map(registry.assets.map((entry) => [entry.assetId, entry]));
const sizes = new Map(catalogue.items.map((item) => [item.assetId, item.sizeMeters]));
/**
 * The assets that have no file: the kit builds its geometry in code, so
 * `env.masonry.*` has no GLB to decode and no catalogue row to read. Without
 * this the fallback below measured a six-metre wall as a half-metre box and the
 * frame's coverage number was quietly wrong — an under-count, not a crash, which
 * is the kind of error this tool exists to prevent. The extents come from the
 * meshes the kit draws, written by `pnpm build:generated-bounds`.
 */
let generated = new Map();
try {
  const manifest = JSON.parse(readFileSync(resolve(root, "assets/manifests/generated-bounds.json"), "utf8"));
  generated = new Map(manifest.assets.map((item) => [item.assetId, item.size]));
} catch {
  console.warn("generated-bounds.json is missing: generated assets fall back to a half-metre box. Run `pnpm build:generated-bounds`.");
}

/** A mesh's own bounding box, decoded out of the GLB's JSON chunk. */
const glbBounds = (path) => {
  const bytes = readFileSync(resolve(root, path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error(`${path} is not a GLB`);
  let offset = 12;
  let json = null;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(bytes.subarray(offset + 8, offset + 8 + length)));
    offset += 8 + length;
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const accessor of json?.accessors ?? []) {
    if (accessor.type !== "VEC3" || accessor.componentType !== 5126 || accessor.min === undefined) continue;
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], accessor.min[axis]);
      max[axis] = Math.max(max[axis], accessor.max[axis]);
    }
  }
  return Number.isFinite(min[0]) ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0.5, 0.5, 0.5];
};

const sizeOf = (assetId) => {
  const fromCatalogue = sizes.get(assetId);
  if (fromCatalogue !== undefined && fromCatalogue.length === 3) return fromCatalogue;
  const fromKit = generated.get(assetId);
  if (fromKit !== undefined && fromKit.length === 3) return fromKit;
  const entry = entries.get(assetId);
  if (entry === undefined) return [0.5, 0.5, 0.5];
  return glbBounds(entry.runtimePath);
};

const spawn = level.spawn;
const eye = [spawn.position[0], spawn.position[1], spawn.position[2]];
const yaw = ((spawn.rotationY ?? 0) * Math.PI) / 180;
const forward = [Math.sin(yaw), 0, -Math.cos(yaw)];
const right = [Math.cos(yaw), 0, Math.sin(yaw)];
const focal = HEIGHT / 2 / Math.tan(((FOV_DEGREES / 2) * Math.PI) / 180);

const project = ([x, y, z]) => {
  const d = [x - eye[0], y - eye[1], z - eye[2]];
  const depth = d[0] * forward[0] + d[1] * forward[1] + d[2] * forward[2];
  if (depth <= 0.05) return null;
  const across = d[0] * right[0] + d[1] * right[1] + d[2] * right[2];
  return [WIDTH / 2 + (focal * across) / depth, HEIGHT / 2 - (focal * d[1]) / depth];
};

const covered = new Uint8Array(WIDTH * HEIGHT);
const fill = (points) => {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(WIDTH - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(HEIGHT - 1, Math.ceil(Math.max(...ys)));
  let filled = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const index = y * WIDTH + x;
      if (covered[index] === 0) {
        covered[index] = 1;
        filled += 1;
      }
    }
  }
  return filled;
};

const boxCorners = (centre, size, scale) => {
  const points = [];
  for (const sx of [-0.5, 0.5]) {
    for (const sy of [0, 1]) {
      for (const sz of [-0.5, 0.5]) {
        const projected = project([
          centre[0] + sx * size[0] * scale,
          centre[1] + sy * size[1] * scale,
          centre[2] + sz * size[2] * scale,
        ]);
        if (projected === null) return null;
        points.push(projected);
      }
    }
  }
  return points;
};

let objects = 0;
let pixels = 0;
for (const entity of level.entities) {
  const scale = entity.scale ?? 1;
  const size = sizeOf(entity.asset);
  const centre = [entity.position[0], entity.position[1] + size[1] * scale * 0.5, entity.position[2]];
  const distance = Math.hypot(centre[0] - eye[0], centre[2] - eye[2]);
  if (distance > MAX_DISTANCE) continue;
  const corners = boxCorners(centre, size, scale);
  if (corners === null) continue;
  const filled = fill(corners);
  if (filled === 0) continue;
  objects += 1;
  pixels += filled;
}

const frame = WIDTH * HEIGHT;
const groundHalf = frame / 2;
const report = {
  level: level.levelId,
  objects,
  objectsPerThousandPixels: Number(((objects * 1000) / frame).toFixed(4)),
  propCoveragePercent: Number(((pixels / frame) * 100).toFixed(2)),
  groundHalfCoveragePercent: Number(((pixels / groundHalf) * 100).toFixed(2)),
  bareGroundHalfPercent: Number((100 - (pixels / groundHalf) * 100).toFixed(2)),
};

console.log(JSON.stringify(report, null, 1));

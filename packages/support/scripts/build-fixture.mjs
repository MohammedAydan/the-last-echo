// Generates the fixture `prop-support.test.ts` runs against, from the files the
// game itself loads.
//
//   node packages/support/scripts/build-fixture.mjs          # write it
//   node packages/support/scripts/build-fixture.mjs --check  # fail if stale
//
// Why a generated fixture and not the level file: the test asks whether every
// prop rests on something, and answering that needs each prop's bounding box,
// which lives in its GLB. Committing the GLBs would put megabytes of binary in
// the repo; committing only the level would leave the test unable to run alone.
// So this script reads the real manifest, the real registry and the real GLBs —
// the same paths the game loads — and writes the derived data the rules actually
// read. CI runs `--check` on every push, so the fixture cannot drift from a copy
// only the test knows about: if the level or a model changes, the check goes red
// and says to regenerate.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");

const LEVEL_PATH = "levels/giza/GIZA_FIELD_BASE.level.json";
const REGISTRY_PATH = "assets/manifests/asset-registry.json";
const OUT_PATH = resolve(here, "../fixtures/giza-support.json");

const readJson = (relative) => JSON.parse(readFileSync(resolve(root, relative), "utf8"));

/**
 * The bounding box of a GLB in its own space, node transforms applied.
 * Lifted unchanged from tests/unit/prop-support.test.ts, which is where it was
 * written: it reads only the JSON chunk, so it never decodes vertex data.
 */
const readGlbBounds = (path) => {
  const bytes = readFileSync(resolve(root, path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return null;
  let offset = 12;
  let json = null;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (type === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(bytes.subarray(offset + 8, offset + 8 + length)));
      break;
    }
    offset += 8 + length;
  }
  if (json?.nodes === undefined || json.meshes === undefined || json.accessors === undefined) return null;

  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const multiply = (a, b) =>
    Array.from({ length: 16 }, (_, index) => {
      const row = Math.floor(index / 4);
      const column = index % 4;
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[row * 4 + k] * b[k * 4 + column];
      return sum;
    });
  const local = (node) => {
    if (node.matrix !== undefined) {
      const m = node.matrix;
      return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]];
    }
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const rotation = [
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
      0, 0, 0, 1,
    ];
    const scale = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
    const translation = [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1];
    return multiply(translation, multiply(rotation, scale));
  };

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const walk = (index, parent) => {
    const node = json.nodes[index];
    const world = multiply(parent, local(node));
    if (node.mesh !== undefined) {
      for (const primitive of json.meshes[node.mesh].primitives) {
        const accessor = json.accessors[primitive.attributes.POSITION];
        if (accessor.min === undefined || accessor.max === undefined) continue;
        for (const cx of [accessor.min[0], accessor.max[0]]) {
          for (const cy of [accessor.min[1], accessor.max[1]]) {
            for (const cz of [accessor.min[2], accessor.max[2]]) {
              const point = [
                world[0] * cx + world[1] * cy + world[2] * cz + world[3],
                world[4] * cx + world[5] * cy + world[6] * cz + world[7],
                world[8] * cx + world[9] * cy + world[10] * cz + world[11],
              ];
              for (let axis = 0; axis < 3; axis += 1) {
                min[axis] = Math.min(min[axis], point[axis]);
                max[axis] = Math.max(max[axis], point[axis]);
              }
            }
          }
        }
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const rootNode of json.scenes?.[json.scene ?? 0]?.nodes ?? []) walk(rootNode, identity);
  if (!Number.isFinite(min[1])) return null;
  return { min, max };
};

const level = readJson(LEVEL_PATH);
const registry = readJson(REGISTRY_PATH);
const byAsset = new Map(registry.assets.map((asset) => [asset.assetId, asset]));

// Only what the support rules read: a projection, not a copy of the manifest.
const entities = (level.entities ?? []).map((entity) => {
  const out = { id: entity.id, asset: entity.asset, position: entity.position, yaw: entity.yaw };
  if (entity.scale !== undefined) out.scale = entity.scale;
  return out;
});

const structures = (level.structures ?? []).map((spec) => {
  const out = { id: spec.id, kind: spec.kind, position: spec.position, size: spec.size };
  if (spec.yaw !== undefined) out.yaw = spec.yaw;
  return out;
});

// One bounds record per asset the level actually places, not per asset in the
// registry: the registry holds the whole library and the test asks about a level.
const bounds = {};
for (const entity of entities) {
  if (bounds[entity.asset] !== undefined) continue;
  const record = byAsset.get(entity.asset);
  if (record === undefined) continue;
  const box = readGlbBounds(record.runtimePath);
  if (box === null) continue;
  bounds[entity.asset] = { min: box.min, max: box.max };
}

const fixture = {
  note: "Generated by packages/support/scripts/build-fixture.mjs. Do not edit by hand.",
  from: { level: LEVEL_PATH, registry: REGISTRY_PATH },
  worldBounds: level.worldBounds,
  entities,
  structures,
  bounds,
};

const serialized = `${JSON.stringify(fixture, null, 2)}\n`;

if (process.argv.includes("--check")) {
  const current = readFileSync(OUT_PATH, "utf8");
  if (current !== serialized) {
    console.error(
      "::error::the support fixture is stale. Run `node packages/support/scripts/build-fixture.mjs` and commit the result.",
    );
    process.exit(1);
  }
  console.log(`fixture is current (${(serialized.length / 1024).toFixed(1)} KB)`);
} else {
  writeFileSync(OUT_PATH, serialized);
  console.log(
    `wrote ${OUT_PATH} — ${(serialized.length / 1024).toFixed(1)} KB, ` +
      `${entities.length} entities, ${structures.length} structures, ${Object.keys(bounds).length} models`,
  );
}

/**
 * Bounds for the assets nobody ships as a file.
 *
 * The kit builds its geometry in code, so `env.masonry.*` has no GLB, no
 * registry row and no entry in the catalogue. Every measurement tool that
 * reasons about what a level places therefore has two choices: skip those ids
 * and quietly under-count the frame, or invent a size. Neither is a measurement.
 *
 * So the kit's own buffers are measured once here and written to a manifest the
 * tools read as data. The number comes from the vertices the renderer will draw,
 * not from a design note: the extent is the piece's mesh, and an asset id shared
 * by several pieces takes the largest of them, because a tool that projects a box
 * wants the box that cannot be too small.
 *
 * `--check` makes the manifest a committed artefact rather than a build side
 * effect: a kit change that resizes a piece fails the check until the file is
 * regenerated in the same commit.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BATCH, PLACEMENTS } from "@echo/masonry";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const OUT = resolve(REPO_ROOT, "assets/manifests/generated-bounds.json");

interface Entry {
  readonly assetId: string;
  /** Metres, the piece's own mesh extent along x, y and z. */
  readonly size: readonly [number, number, number];
  /** How many placed pieces share this asset id. */
  readonly pieces: number;
}

const extentOf = (positions: Float32Array): [number, number, number] => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[index + axis] ?? 0;
      min[axis] = Math.min(min[axis] ?? Infinity, value);
      max[axis] = Math.max(max[axis] ?? -Infinity, value);
    }
  }
  if (!Number.isFinite(min[0] ?? Infinity)) return [0, 0, 0];
  return [
    Number(((max[0] ?? 0) - (min[0] ?? 0)).toFixed(4)),
    Number(((max[1] ?? 0) - (min[1] ?? 0)).toFixed(4)),
    Number(((max[2] ?? 0) - (min[2] ?? 0)).toFixed(4)),
  ];
};

const assetOf = new Map(PLACEMENTS.map((placement) => [placement.id, placement.asset]));

const entries = new Map<string, { size: [number, number, number]; pieces: number }>();
for (const piece of BATCH) {
  const assetId = assetOf.get(piece.id);
  if (assetId === undefined) continue;
  const size = extentOf(piece.mesh.positions);
  const previous = entries.get(assetId);
  entries.set(assetId, {
    size: previous === undefined ? size : ([Math.max(previous.size[0], size[0]), Math.max(previous.size[1], size[1]), Math.max(previous.size[2], size[2])] as [number, number, number]),
    pieces: (previous?.pieces ?? 0) + 1,
  });
}

const written: Entry[] = [...entries.entries()]
  .map(([assetId, value]) => ({ assetId, size: value.size, pieces: value.pieces }))
  .sort((a, b) => a.assetId.localeCompare(b.assetId));

const body = `${JSON.stringify({ note: "Generated assets have no GLB; these are the extents of the meshes the kit draws. Written by tools/assets/src/build-generated-bounds.ts.", assets: written }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(OUT, "utf8");
  } catch {
    console.error(`FAIL ${OUT} is missing. Run \`pnpm build:generated-bounds\`.`);
    process.exit(1);
  }
  if (current !== body) {
    // Say what differs. The check failed on windows-latest while passing on linux and
    // "stale" alone does not distinguish a real kit change from a platform difference
    // in the measurement, which is the only thing that can make the same source write
    // two files.
    const wasLines = current.split("\n");
    const nowLines = body.split("\n");
    for (let i = 0; i < Math.max(wasLines.length, nowLines.length); i += 1) {
      if (wasLines[i] === nowLines[i]) continue;
      console.error(`FAIL ${OUT} is stale at line ${i + 1}:`);
      console.error(`  committed: ${wasLines[i] ?? "<end of file>"}`);
      console.error(`  generated: ${nowLines[i] ?? "<end of file>"}`);
      break;
    }
    console.error(`Run \`pnpm build:generated-bounds\` and commit it with the kit change.`);
    process.exit(1);
  }
  console.log(`generated bounds current: ${written.length} asset(s), ${BATCH.length} piece(s)`);
  process.exit(0);
}

writeFileSync(OUT, body);
console.log(`wrote ${OUT} — ${written.length} asset(s) from ${BATCH.length} piece(s)`);
for (const entry of written) console.log(`  ${entry.assetId}  ${entry.size.join(" x ")} m  (${entry.pieces} piece(s))`);

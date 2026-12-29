/**
 * Writes the sandbag revetment into the level manifest.
 *
 * Run: pnpm dressing:sandbags
 *
 * The layout is seeded (see sandbag-rows.ts), so this is a build step with a
 * fixed output: running it twice must produce the same file, and
 * tests/unit/sandbag-rows.test.ts fails if the manifest and the generator ever
 * disagree. That is what keeps the level data and the generator from drifting.
 *
 * The bags are replaced as one block, in the place the block already occupies,
 * so the manifest's order is stable and the entity-id pin in
 * tests/unit/level-manifest.contract.test.ts moves only where the count does.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { laySandbagRows, laySlump, type SandbagPlacement } from "./sandbag-rows.js";

const LEVEL = "levels/giza/GIZA_FIELD_BASE.level.json";
const root = resolve(import.meta.dirname, "../..");

interface Entity {
  id: string;
  asset: string;
  position: [number, number, number];
  yaw?: number;
  pitch?: number;
  scale?: number;
  interactive?: boolean;
  [key: string]: unknown;
}

const isSandbag = (entity: Entity): boolean => entity.id.startsWith("sandbag");

const placements: SandbagPlacement[] = [...laySandbagRows(), ...laySlump()];

const level = JSON.parse(readFileSync(resolve(root, LEVEL), "utf8")) as { entities: Entity[] };
if (!level.entities.some(isSandbag)) throw new Error("the level has no sandbag entities to replace");

const entities: Entity[] = [];
let laid = false;
for (const entity of level.entities) {
  if (!isSandbag(entity)) {
    entities.push(entity);
    continue;
  }
  if (laid) continue;
  laid = true;
  for (const placement of placements) {
    entities.push({
      id: placement.id,
      asset: placement.asset,
      position: [placement.position[0], placement.position[1], placement.position[2]],
      yaw: placement.yaw,
      interactive: false,
      pitch: placement.pitch,
      scale: placement.scale,
    });
  }
}

writeFileSync(resolve(root, LEVEL), `${JSON.stringify({ ...level, entities }, null, 2)}\n`);

const courses = new Map<number, number>();
for (const placement of placements) courses.set(placement.course, (courses.get(placement.course) ?? 0) + 1);
console.log(
  `laid ${placements.length} sandbags: ${[...courses]
    .sort((a, b) => a[0] - b[0])
    .map(([course, count]) => `course ${course} ${count}`)
    .join(", ")}`,
);

/**
 * Places the camp dressing described by `levels/giza/camp-placements.json`.
 *
 * The plan names each prop by the library's own name and by the registry id it
 * will have once the asset lands. This script places every entry whose registry
 * id resolves as a ready asset and leaves the rest exactly as they are, so the
 * plan can be written before the assets exist and applied in one pass after.
 *
 * Run: pnpm placement:apply           (writes the level)
 *      pnpm placement:apply --dry     (reports what it would do)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLAN_PATH = resolve(REPO_ROOT, "levels/giza/camp-placements.json");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");
const dryRun = process.argv.includes("--dry");

interface Placement {
  readonly id: string;
  readonly library: string;
  readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly scale?: number;
  readonly note?: string;
}

interface Plan {
  readonly level: string;
  readonly placements: readonly Placement[];
}

interface RegistryEntry {
  readonly assetId: string;
  readonly status: string;
}

interface PlacedEntity {
  id: string;
  asset: string;
  position: readonly [number, number, number];
  yaw: number;
  scale?: number;
  interactive: boolean;
}

const plan = JSON.parse(readFileSync(PLAN_PATH, "utf8")) as Plan;
const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as { assets: readonly RegistryEntry[] };
const ready = new Set(registry.assets.filter((entry) => entry.status === "ready").map((entry) => entry.assetId));

const levelPath = resolve(REPO_ROOT, "levels", plan.level);
const level = JSON.parse(readFileSync(levelPath, "utf8")) as { entities: PlacedEntity[] };
const byId = new Map(level.entities.map((entity) => [entity.id, entity]));

let placed = 0;
let updated = 0;
const skipped: string[] = [];

for (const placement of plan.placements) {
  if (!ready.has(placement.asset)) {
    skipped.push(`${placement.id} (${placement.library} -> ${placement.asset})`);
    continue;
  }
  const existing = byId.get(placement.id);
  const entity: PlacedEntity = {
    id: placement.id,
    asset: placement.asset,
    position: placement.position,
    yaw: placement.yaw,
    ...(placement.scale === undefined ? {} : { scale: placement.scale }),
    interactive: false,
  };
  if (existing === undefined) {
    level.entities.push(entity);
    byId.set(placement.id, entity);
    placed += 1;
  } else {
    // A plan places props; it does not decide whether an existing prop can be
    // used. Overwriting the whole entity dropped `interactive` to false and left
    // the `interactionId` behind, which the schema refuses - and would have taken
    // the open-crate interaction off a crate that had one. Position, yaw and
    // scale are the placement's business; interactivity is the level's.
    existing.position = entity.position;
    existing.yaw = entity.yaw;
    if (entity.scale === undefined) delete existing.scale;
    else existing.scale = entity.scale;
    updated += 1;
  }
}

console.error(`placement: ${placed} placed, ${updated} updated, ${skipped.length} waiting on an asset`);
for (const line of skipped) console.error(`  waiting: ${line}`);

if (dryRun) {
  console.error("dry run: the level was not written");
} else if (placed + updated > 0) {
  writeFileSync(levelPath, `${JSON.stringify(level, null, 2)}\n`);
  console.error(`wrote ${plan.level}`);
}

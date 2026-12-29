/**
 * Placement audit: every placed prop against the surface it stands on, against
 * every other prop, and against every structure volume.
 *
 * The runtime places a prop at `restingY(authoredY, ground)`, where the
 * manifest's y is an offset above the surface under it, so "does it rest on
 * something" is a question about that surface. This tool answers it the way the
 * runtime does, then checks the two things the runtime cannot: two props in the
 * same space, and a prop inside a structure.
 *
 * Run: pnpm placement:audit [-- --json]
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { supportAt, supportContext } from "@echo/support";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LEVEL = resolve(REPO_ROOT, "levels/giza/GIZA_FIELD_BASE.level.json");
const FIXTURE = resolve(REPO_ROOT, "packages/support/fixtures/giza-support.json");
const TOLERANCE_M = 0.12;

interface Bounds { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] }
interface Entity {
  readonly id: string; readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw: number; readonly scale?: number;
  readonly interactive?: boolean;
}
interface Structure {
  readonly id: string; readonly kind: string;
  readonly position: readonly [number, number, number];
  readonly size: readonly [number, number, number]; readonly yaw?: number;
}
const level = JSON.parse(readFileSync(LEVEL, "utf8")) as {
  entities: Entity[]; structures: Structure[]; worldBounds: { x: number; y: number; z: number };
};
const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as { bounds: Record<string, Bounds> };
const context = supportContext(level.structures, level.worldBounds);

interface Box {
  readonly id: string; readonly kind: "prop" | "structure";
  readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number];
}

const yawExtent = (hx: number, hz: number, yawDeg: number): readonly [number, number] => {
  const yaw = (yawDeg * Math.PI) / 180;
  return [Math.abs(Math.cos(yaw)) * hx + Math.abs(Math.sin(yaw)) * hz, Math.abs(Math.sin(yaw)) * hx + Math.abs(Math.cos(yaw)) * hz];
};

const props: Box[] = [];
const rows: { id: string; asset: string; gap: number; support: number; bottom: number }[] = [];
const missing: string[] = [];

for (const entity of level.entities) {
  const bounds = fixture.bounds[entity.asset];
  if (bounds === undefined) { missing.push(entity.id); continue; }
  const scale = entity.scale ?? 1;
  const support = supportAt(entity.position[0], entity.position[2], context);
  const bottom = entity.position[1] + bounds.min[1] * scale + support;
  const top = entity.position[1] + bounds.max[1] * scale + support;
  rows.push({ id: entity.id, asset: entity.asset, gap: bottom - support, support, bottom });
  const [ex, ez] = yawExtent(((bounds.max[0] - bounds.min[0]) * scale) / 2, ((bounds.max[2] - bounds.min[2]) * scale) / 2, entity.yaw);
  props.push({
    id: entity.id, kind: "prop",
    min: [entity.position[0] - ex, bottom, entity.position[2] - ez],
    max: [entity.position[0] + ex, top, entity.position[2] + ez],
  });
}

const structures: Box[] = level.structures.map((spec) => {
  const [w, h, d] = spec.size;
  const [x, y, z] = spec.position;
  const [ex, ez] = yawExtent(w / 2, d / 2, spec.yaw ?? 0);
  return { id: spec.id, kind: "structure", min: [x - ex, y - 0.05, z - ez], max: [x + ex, y + h, z + ez] };
});

const overlap = (a: Box, b: Box): number => {
  const x = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
  const y = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
  const z = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
  return x > 0.02 && y > 0.02 && z > 0.02 ? Math.min(x, y, z) : 0;
};

/**
 * What each prop actually rests on. A prop stacked on a crate carries the
 * crate's height in its own y, so the surface under it is the terrain OR the
 * top of whatever is beneath it: a structure, or another prop whose top is at
 * or under its own bottom. Measuring against the terrain alone counts every
 * second course of sandbags as floating, which is the mistake this line exists
 * to avoid.
 */
const supportOf = (box: Box): { top: number; what: string } => {
  let best = { top: box.min[1], what: "ground" };
  for (const other of [...structures, ...props]) {
    if (other.id === box.id) continue;
    if (box.max[0] < other.min[0] || box.min[0] > other.max[0]) continue;
    if (box.max[2] < other.min[2] || box.min[2] > other.max[2]) continue;
    if (other.max[1] > box.min[1] + TOLERANCE_M) continue;
    if (other.max[1] > best.top) best = { top: other.max[1], what: `${other.kind}:${other.id}` };
  }
  return best;
};
const gaps = props.map((box) => ({ id: box.id, gap: box.min[1] - supportOf(box).top, what: supportOf(box).what }));
const floating = gaps.filter((row) => row.gap > TOLERANCE_M);
const sunk = gaps.filter((row) => row.gap < -TOLERANCE_M);
const pairs: string[] = [];
for (let i = 0; i < props.length; i += 1) {
  for (let j = i + 1; j < props.length; j += 1) {
    const depth = overlap(props[i]!, props[j]!);
    if (depth > 0) pairs.push(`${props[i]!.id} x ${props[j]!.id} ${depth.toFixed(2)} m`);
  }
}
/**
 * Only a closed volume counts. A cut is a hole the props stand in the bottom
 * of, a canopy is a roof on posts, a revetment is a wall face: being inside
 * their box is what being near them looks like. A tent is a closed space, and
 * a prop passing through one is the defect this check is for.
 */
const SOLID_KINDS: ReadonlySet<string> = new Set(["tent"]);
const solidIds = new Set(level.structures.filter((spec) => SOLID_KINDS.has(spec.kind)).map((spec) => spec.id));
const inside: string[] = [];
for (const prop of props) {
  for (const structure of structures) {
    if (!solidIds.has(structure.id)) continue;
    const depth = overlap(prop, structure);
    if (depth > 0.3) inside.push(`${prop.id} inside ${structure.id} by ${depth.toFixed(2)} m`);
  }
}

/**
 * Structures that stand on the ground, checked the way props are.
 *
 * A structure of these kinds takes its manifest y as an offset above the
 * surface, and `buildStructures` now adds the ground. Before that it did not,
 * and the number here is what that cost: a lamp authored at 0 over the trench
 * had its feet at the rim with 2.15 m of air under them.
 */
const GROUND_KINDS: ReadonlySet<string> = new Set(["tent", "canopy", "lamp", "table", "crate", "spoil", "stake"]);
const structureRows = level.structures
  .filter((spec) => GROUND_KINDS.has(spec.kind))
  .map((spec) => {
    const surface = supportAt(spec.position[0], spec.position[2], context);
    return { id: spec.id, kind: spec.kind, authored: spec.position[1], surface, offset: spec.position[1] - surface };
  });
const structureOffset = structureRows.filter((row) => Math.abs(row.offset) > TOLERANCE_M);

const report = {
  entities: level.entities.length,
  resolved: rows.length,
  missing,
  floating: floating.map((row) => `${row.id} ${row.gap.toFixed(2)} m above ${row.what}`),
  sunk: sunk.map((row) => `${row.id} ${row.gap.toFixed(2)} m into ${row.what}`),
  intersecting: pairs,
  insideStructure: inside,
  structuresOffSurface: structureOffset.map((row) => `${row.id} (${row.kind}) authored at ${row.authored.toFixed(2)}, surface ${row.surface.toFixed(2)}: ${row.offset.toFixed(2)} m`),
};
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`placement audit: ${rows.length}/${level.entities.length} props resolved`);
  console.log(`  floating above the surface by > ${TOLERANCE_M} m: ${floating.length}`);
  console.log(`  sunk below it by > ${TOLERANCE_M} m: ${sunk.length}`);
  console.log(`  intersecting another prop: ${pairs.length}`);
  console.log(`  inside a structure volume: ${inside.length}`);
  console.log(`  ground-standing structures authored off the surface: ${structureOffset.length} (the runtime adds the ground, so they stand right; the number is the data smell)`);
  for (const line of [...report.floating, ...report.sunk, ...report.intersecting, ...report.insideStructure, ...report.structuresOffSurface]) console.log(`    ${line}`);
}

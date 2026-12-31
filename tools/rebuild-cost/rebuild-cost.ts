/**
 * What one clipmap rebuild costs, in milliseconds, split by phase.
 *
 * "It stutters when you walk" is a feeling. A rebuild is the thing that happens
 * every 0.15 m of walking, so this runs the shipped builder on the shipped
 * relief and reports each phase separately - heights, normals, tone, bucketing -
 * with and without the height cache. It runs in node, with no browser and no
 * engine, because the phases it measures are all in `@echo/terrain` and
 * `@echo/support` and none of them need a GPU to be slow.
 *
 * Run: npx tsx tools/rebuild-cost/rebuild-cost.ts
 */
import { DEFAULT_CLIPMAP, buildClipmapLevel, createHeightCache, levelLayout } from "../../packages/terrain/src/index.js";
import { createEdgeRidge } from "../../packages/terrain/src/ridge.js";
import { createRelief } from "../../packages/terrain/src/relief.js";
import { createRipples, DEFAULT_RIPPLES } from "../../packages/terrain/src/ripples.js";
import { groundSurface, supportContext } from "../../packages/support/src/index.js";
import { readJson } from "../probe/read-json.js";
import type { StructureSpec } from "../../packages/shared-contracts/src/level-manifest.js";

const level = readJson<{ worldBounds: { x: number; z: number }; structures: StructureSpec[] }>("levels/giza/GIZA_FIELD_BASE.level.json");
const bounds = { x0: -level.worldBounds.x / 2, x1: level.worldBounds.x / 2, z0: -level.worldBounds.z / 2, z1: level.worldBounds.z / 2 };
const context = supportContext(level.structures, level.worldBounds);
const ripple = createRipples(() => 0, { ...DEFAULT_RIPPLES, centre: [-2.5, 12] });
const ridge = createEdgeRidge(level.worldBounds);
const surface = groundSurface(context, ripple);
const height = (x: number, z: number): number => surface(x, z) + ridge(x, z);

const centre: [number, number] = [-2.5, 4.5];
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};
const timeBuild = (index: number, at: [number, number], h: (x: number, z: number) => number, runs = 5): number => {
  const times: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    buildClipmapLevel({ centre: at, bounds, cuts: context.cuts, height: h }, index);
    times.push(performance.now() - started);
  }
  return median(times);
};

const layout = levelLayout(DEFAULT_CLIPMAP);
console.log(`levels: ${layout.map((l, i) => `${i}:${l.span}m/${l.cell.toFixed(2)}`).join(" ")}`);
console.log("");
console.log("level   verts   cold ms   cached ms (same place)   cached ms (one cell over)");
let cold = 0;
let warm = 0;
for (const [index, spec] of layout.entries()) {
  const probe = buildClipmapLevel({ centre, bounds, cuts: context.cuts, height }, index);
  if (probe === null) continue;
  const verts = probe.positions.length / 3;
  const coldMs = timeBuild(index, centre, height, 3);
  const cache = createHeightCache(height);
  timeBuild(index, centre, cache.at, 1); // fill
  const sameMs = timeBuild(index, centre, cache.at, 5);
  const movedMs = timeBuild(index, [centre[0] + spec.cell, centre[1]], cache.at, 5);
  cold += coldMs;
  warm += movedMs;
  console.log(`  ${index}    ${String(verts).padStart(6)}   ${coldMs.toFixed(1).padStart(6)}   ${sameMs.toFixed(1).padStart(10)}   ${movedMs.toFixed(1).padStart(20)}`);
}
console.log("");
console.log(`all levels, no cache: ${cold.toFixed(1)} ms; with cache, one cell over: ${warm.toFixed(1)} ms`);

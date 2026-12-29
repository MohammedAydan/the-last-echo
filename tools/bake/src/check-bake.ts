/**
 * Asserts the build artifact actually carries the baked levels.
 *
 * This is the check that is obvious and therefore the one nobody writes. The
 * failure it catches is silent: a build that stops producing the baked file, or a
 * deploy that drops it, serves a blank screen with no error at all. So it reads the
 * artifact, not the build script's exit code, and it re-parses each file through
 * the same loader the runtime uses.
 *
 *   pnpm check:bake                     # checks packages/game-runtime/dist/data
 *   pnpm check:bake --out <dir>
 */
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadBakedLevel } from "@echo/scene";
// Imports only the path helper, never the baker. An earlier version shared the
// path logic by importing `bake-levels.ts`, which ran the whole bake as a side
// effect of the check: the check was then proving that baking works, not that the
// artifact carries the result. Two files, one of which has no side effects, is
// the fix.
import { BAKED_DIR, bakedPathFor, levelsRoot, outRootFrom, repoRoot, walkLevels } from "./paths.js";

const outRoot = outRootFrom(process.argv);
const levels = walkLevels(levelsRoot).sort();
const problems: string[] = [];

for (const file of levels) {
  const relativePath = relative(repoRoot, file).split("\\").join("/");
  const target = join(outRoot, bakedPathFor(relativePath));

  if (!existsSync(target)) {
    problems.push(
      `${relative(outRoot, target)} is missing from the artifact; the runtime would fetch it and get a 404`,
    );
    continue;
  }

  const bytes = readFileSync(target, "utf8");
  if (bytes.trim().length === 0) {
    problems.push(`${relative(outRoot, target)} is empty`);
    continue;
  }

  const loaded = loadBakedLevel(bytes);
  if (!loaded.ok) {
    problems.push(`${relative(outRoot, target)} does not load: ${loaded.error}`);
    continue;
  }

  // The bake carries every entity the storage form had; if it ever stops, the
  // count is the first place it shows.
  const storage = JSON.parse(readFileSync(file, "utf8")) as { entities?: unknown[] };
  const expected = Array.isArray(storage.entities) ? storage.entities.length : 0;
  if (loaded.level.entities.length !== expected) {
    problems.push(
      `${relative(outRoot, target)} has ${loaded.level.entities.length} entities and the storage form has ${expected}`,
    );
    continue;
  }

  console.log(
    `ok ${relative(outRoot, target)}  ${loaded.level.entities.length} entities, ` +
      `unpacked: ${loaded.unpacked.items} item(s)` +
      (loaded.unpacked.fields.length === 0 ? "" : `, carried fields: ${loaded.unpacked.fields.join(", ")}`),
  );
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`::error::${problem}`);
  console.error(`\n${problems.length} problem(s) with the baked levels in ${outRoot}`);
  process.exit(1);
}

console.log(`${levels.length} baked level(s) present in the artifact at ${join(outRoot, BAKED_DIR)}`);

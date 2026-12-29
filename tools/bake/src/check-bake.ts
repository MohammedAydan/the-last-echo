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

  // Compare the artifact against the storage form it was baked from. The bake
  // already refuses to drop a field, but that guard runs in the bake, and the
  // failure that started this was a bake that succeeded. This one reads the file
  // the build will actually ship, so an artifact baked by an older bake — one that
  // dropped interactionId on 26 entities — fails here instead of at play time.
  const sourceLevel = JSON.parse(readFileSync(file, "utf8")) as {
    entities?: readonly Record<string, unknown>[];
    structures?: readonly Record<string, unknown>[];
  };

  const bytes = readFileSync(target, "utf8");
  let artifact: { entities?: readonly Record<string, unknown>[]; structures?: readonly Record<string, unknown>[] };
  try {
    artifact = JSON.parse(bytes) as typeof artifact;
  } catch {
    problems.push(`${relative(outRoot, target)} is not valid JSON`);
    continue;
  }

  for (const collection of ["entities", "structures"] as const) {
    const source = sourceLevel[collection] ?? [];
    const baked = artifact[collection] ?? [];
    if (source.length !== baked.length) {
      problems.push(
        `${relative(outRoot, target)} has ${baked.length} ${collection} and the level has ${source.length}`,
      );
      continue;
    }
    // By id, not by index. The bake sorts entities and structures by id so that
    // inserting a prop does not renumber the file, which means the artifact's order
    // is deliberately not the level's order. An index comparison here reported 23
    // fields lost on a correct artifact — a false red, which is worse than no check.
    const byId = new Map<string, Record<string, unknown>>();
    for (const entry of baked) {
      const id = (entry as Record<string, unknown>).id;
      if (typeof id === "string") byId.set(id, entry as Record<string, unknown>);
    }
    for (const entry of source) {
      const from = entry as Record<string, unknown>;
      const id = String(from.id);
      const to = byId.get(id);
      if (to === undefined) {
        problems.push(`${relative(outRoot, target)} has no ${collection} "${id}"`);
        continue;
      }
      for (const key of Object.keys(from)) {
        // `asset` and `model` are re-encoded as indices, so the key survives under
        // a different representation. Everything else has to arrive as it left.
        if (!(key in to)) {
          problems.push(
            `${relative(outRoot, target)} ${collection} "${id}" lost "${key}" between the level and the artifact`,
          );
        }
      }
    }
  }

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

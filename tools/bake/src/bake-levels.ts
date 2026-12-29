/**
 * Bakes every level in `levels/` into the build artifact.
 *
 *   pnpm bake:levels                    # into packages/game-runtime/dist/data
 *   pnpm bake:levels --out <dir>        # somewhere else
 *
 * A bake failure fails the build. The output is derived and is not committed: the
 * storage form is the source of truth, and a committed bake is a second copy of a
 * level that will one day disagree with the first.
 *
 * `check-bake.ts` asserts the files are actually in the artifact afterwards. This
 * script's exit code is not evidence of that — a build can bake and then drop the
 * directory on the way to the deploy.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { bakeLevel, serializeBakedLevel, summarizeUnpacked } from "@echo/scene";
import { bakedPathFor, levelsRoot, outRootFrom, repoRoot, walkLevels } from "./paths.js";

const outRoot = outRootFrom(process.argv);
const files = walkLevels(levelsRoot).sort();

if (files.length === 0) {
  console.error("::error::no level files found under levels/");
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  const relativePath = relative(repoRoot, file).split("\\").join("/");
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  const baked = bakeLevel(raw);

  if (!baked.ok) {
    failed += 1;
    console.error(`::error file=${relativePath}::the bake failed`);
    for (const problem of baked.error) {
      console.error(`  ${problem.path || "<root>"} ${problem.code}: ${problem.message}`);
    }
    continue;
  }

  const target = join(outRoot, bakedPathFor(relativePath));
  mkdirSync(dirname(target), { recursive: true });
  const bytes = serializeBakedLevel(baked.value);
  writeFileSync(target, bytes);

  const unpacked = summarizeUnpacked(baked.value);
  console.log(
    `${relativePath} -> ${relative(outRoot, target)}  ` +
      `${baked.value.entities.length} entities, ${baked.value.structures.length} structures, ` +
      `${baked.value.assets.length} assets, ${(bytes.length / 1024).toFixed(1)} KB, ` +
      `unpacked: ${unpacked.items} item(s) in ${unpacked.collections.join(", ") || "nothing"}` +
      (unpacked.fields.length === 0 ? "" : `, carried fields: ${unpacked.fields.join(", ")}`),
  );
}

if (failed > 0) {
  console.error(`${failed} of ${files.length} level(s) failed to bake`);
  process.exit(1);
}
console.log(`baked ${files.length} level(s) into ${outRoot}`);

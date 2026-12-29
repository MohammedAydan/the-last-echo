// Fails when a workspace package or crate exists that the Libraries workflow does
// not run, and when a TypeScript package is missing from tsconfig.build.json.
//
// The failure mode this prevents: someone adds a library, its tests pass locally,
// and CI never runs them. A library without a job is a library without tests.
//
// BASELINE is the code that predates this rule: nine packages and three crates
// with no per-package test script, written before the library split. It is a debt
// list and it only ever shrinks — as each one is extracted into a real library it
// leaves this list and gains a job. Nothing new may join it.
//
// Run: node .github/scripts/check-library-matrix.mjs

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (path) => readFileSync(join(root, path), "utf8");

const BASELINE_PACKAGES = new Set([
  "@echo/audio-system",
  "@echo/babylon-scene",
  "@echo/game-runtime",
  "@echo/gameplay",
  "@echo/level-loader",
  "@echo/narrative",
  "@echo/persistence",
  "@echo/shared-contracts",
  "@echo/ui",
]);

const BASELINE_CRATES = new Set(["acoustic-tools", "native-core", "world-tools"]);

const workflow = read(".github/workflows/libraries.yml");
const buildConfig = JSON.parse(read("tsconfig.build.json"));
const referenced = new Set((buildConfig.references ?? []).map((r) => r.path.replace(/^\.\//, "")));

const problems = [];
let checkedPackages = 0;
let checkedCrates = 0;

const dirs = (parent) =>
  readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

for (const dir of dirs("packages")) {
  const manifestPath = join(root, "packages", dir, "package.json");
  if (!existsSync(manifestPath)) continue;

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const isBaseline = BASELINE_PACKAGES.has(manifest.name);

  if (isBaseline) {
    // Baseline packages must not silently drift further out of the rules: if one
    // gains a test script, it is a library now and needs a job.
    if (manifest.scripts?.test && !workflow.includes(`"${manifest.name}"`)) {
      problems.push(`${manifest.name} has a test script but is not in the Libraries workflow matrix`);
    }
    continue;
  }

  checkedPackages += 1;

  if (!manifest.scripts?.test) {
    problems.push(`${manifest.name} has no "test" script, so it cannot have a job`);
    continue;
  }

  if (!workflow.includes(`"${manifest.name}"`)) {
    problems.push(`${manifest.name} is not in the Libraries workflow matrix`);
  }

  // A library is typechecked and tested by its own named job, and the root
  // aggregate excludes it so nothing runs twice. It must therefore NOT be in the
  // root typecheck graph: a package in both places is the double run the split
  // exists to avoid.
  if (manifest.library === true && referenced.has(`packages/${dir}`)) {
    problems.push(`packages/${dir} is a library, so tsconfig.build.json must not reference it as well`);
  }
  if (manifest.library !== true && !referenced.has(`packages/${dir}`)) {
    problems.push(`packages/${dir} is not referenced from tsconfig.build.json, so root typecheck skips it`);
  }
}

for (const dir of dirs("crates")) {
  const manifestPath = join(root, "crates", dir, "Cargo.toml");
  if (!existsSync(manifestPath)) continue;

  const name = readFileSync(manifestPath, "utf8").match(/^name\s*=\s*"([^"]+)"/m)?.[1];
  if (!name) {
    problems.push(`crates/${dir}/Cargo.toml has no package name`);
    continue;
  }
  if (BASELINE_CRATES.has(name)) continue;

  checkedCrates += 1;

  if (!workflow.includes(`crate: ${name}`)) {
    problems.push(`crates/${dir} (${name}) is not in the Libraries workflow matrix`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`::error::${problem}`);
  console.error(`\n${problems.length} librar${problems.length === 1 ? "y is" : "ies are"} missing from CI.`);
  process.exit(1);
}

console.log(
  `ok: ${checkedPackages} package(s) and ${checkedCrates} crate(s) all have jobs ` +
    `(${BASELINE_PACKAGES.size} packages and ${BASELINE_CRATES.size} crates still on the pre-library baseline)`,
);

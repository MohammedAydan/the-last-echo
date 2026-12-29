// Enforces the layer rule from docs/ARCHITECTURE.md:
//
//   1. A core library never imports the engine.
//   2. `@echo/adapter-playcanvas` is the only package that imports PlayCanvas.
//   3. A core library never imports the framework or an adapter.
//
// `ENGINE_ALLOWED` is the debt that already exists: the runtime and the Babylon
// experiment import an engine today, and they are being moved behind the adapter.
// The list only ever shrinks. A package that is not on it cannot import an engine,
// which is the rule that matters for every library added from now on.
//
// Run: node .github/scripts/check-boundary.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();

/** Packages allowed to import a rendering engine, until the adapter absorbs them. */
const ENGINE_ALLOWED = new Set([
  "game-runtime", // the current runtime; moves behind adapter-playcanvas
  "babylon-scene", // the Babylon comparison; either deleted or moved behind an adapter
  "adapter-playcanvas", // the one package that is supposed to
]);

const ENGINE = /from\s+["'](playcanvas|@playcanvas\/[^"']+|babylonjs|@babylonjs\/[^"']+)["']/;
const UPWARD = /from\s+["'](@echo\/kit|@echo\/adapter-[^"']*)["']/;

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "dist" || entry === ".types") continue;
      out.push(...walk(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
};

const problems = [];

for (const dir of readdirSync(join(root, "packages"))) {
  const srcDir = join(root, "packages", dir, "src");
  let files;
  try {
    files = walk(srcDir);
  } catch {
    continue; // no src: not a library yet
  }

  const isAdapter = dir.startsWith("adapter-");

  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      const where = `${relative(root, file)}:${index + 1}`;

      if (!ENGINE_ALLOWED.has(dir) && ENGINE.test(line)) {
        problems.push(`${where} imports an engine; only adapter-playcanvas may`);
      }

      // An adapter may import the framework? No. Nothing below the kit may.
      if (!isAdapter && UPWARD.test(line)) {
        problems.push(`${where} imports the framework or an adapter; dependencies point down only`);
      }
    });
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`::error::${problem}`);
  console.error(`\n${problems.length} layer violation(s). See docs/ARCHITECTURE.md section 1.`);
  process.exit(1);
}

console.log("ok: no layer violations");

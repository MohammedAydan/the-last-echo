/**
 * Fail when assets/runtime/ holds a file that neither ships nor is a recorded
 * exclusion.
 *
 * A file nothing names is a file nothing loads, and until this check existed it
 * still travelled in the installer. Run: pnpm check:runtime-allowlist
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { RUNTIME_PREFIX, runtimeAssets } from "./runtime-assets.js";

const repoRoot = process.cwd();
const runtimeDir = join(repoRoot, "assets", "runtime");
const { included, excluded } = runtimeAssets(repoRoot);

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

const files = walk(runtimeDir).map((full) => RUNTIME_PREFIX + relative(runtimeDir, full).split(sep).join("/"));
const stray = files.filter((path) => !included.has(path) && !excluded.has(path));
const missing = [...included].filter((path) => !files.includes(path));
const shipped = files.filter((path) => included.has(path)).length;
const kept = files.filter((path) => excluded.has(path)).length;

if (missing.length > 0) {
  console.error(`runtime allowlist: ${missing.length} registry path(s) do not exist:`);
  for (const path of missing) console.error(`  ${path}`);
}
if (stray.length > 0) {
  console.error(`runtime allowlist: ${stray.length} file(s) ship by accident or should be excluded by name:`);
  for (const path of stray) console.error(`  ${path}`);
}
console.log(`runtime allowlist: ${shipped} ship, ${kept} excluded by name, ${files.length} on disk`);
if (stray.length > 0 || missing.length > 0) process.exitCode = 1;

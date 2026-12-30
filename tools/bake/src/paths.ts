/**
 * Where a baked level lives, and what a level file is.
 *
 * Shared by the bake and by the check, so the path the build writes and the path
 * the check looks for cannot drift — and so that importing the path helper does not
 * run the bake. `check-bake.ts` imports this file, never the baker.
 */
import { readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const BAKED_DIR = "levels-baked";
export const BAKED_SUFFIX = ".bake.json";

export const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
export const levelsRoot = join(repoRoot, "levels");

/** `--out <dir>`, or the runtime's data directory. */
export const outRootFrom = (argv: readonly string[]): string => {
  const index = argv.indexOf("--out");
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value === undefined
    ? join(repoRoot, "packages/game-runtime/dist/data")
    : resolve(value);
};

/** `levels/giza/GIZA_FIELD_BASE.level.json` → `giza/GIZA_FIELD_BASE.bake.json`. */
export const bakedPathFor = (levelFile: string): string => {
  const parts = levelFile.split("/");
  const chapter = parts[parts.length - 2] as string;
  const name = (parts[parts.length - 1] as string).replace(/\.level\.json$/, BAKED_SUFFIX);
  return join(BAKED_DIR, chapter, name);
};

export const walkLevels = (dir: string): string[] => {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walkLevels(full));
    else if (entry.endsWith(".level.json")) found.push(full);
  }
  return found;
};

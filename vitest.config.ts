import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/**
 * Exact-match aliases: a prefix alias would also capture the
 * "@echo/shared-contracts/schemas/*.json" subpath used by the schema registry.
 */
const aliases = [
  { find: /^@echo\/terrain$/, replacement: fromRoot("./packages/terrain/src/index.ts") },
  { find: /^@echo\/shared-contracts$/, replacement: fromRoot("./packages/shared-contracts/src/index.ts") },
  { find: /^@echo\/level-loader$/, replacement: fromRoot("./packages/level-loader/src/index.ts") },
  { find: /^@echo\/narrative$/, replacement: fromRoot("./packages/narrative/src/index.ts") },
  { find: /^@echo\/persistence$/, replacement: fromRoot("./packages/persistence/src/index.ts") },
  { find: /^@echo\/gameplay$/, replacement: fromRoot("./packages/gameplay/src/index.ts") },
  { find: /^@echo\/audio-system$/, replacement: fromRoot("./packages/audio-system/src/index.ts") },
  { find: /^@echo\/ui$/, replacement: fromRoot("./packages/ui/src/index.ts") },
  { find: /^@echo\/material$/, replacement: fromRoot("./packages/material/src/index.ts") },
  { find: /^@echo\/support$/, replacement: fromRoot("./packages/support/src/index.ts") },
  { find: /^@echo\/scene$/, replacement: fromRoot("./packages/scene/src/index.ts") },
];

/**
 * Library packages are excluded from the root run on purpose: each one has its
 * own named job in the Libraries workflow, and a test that runs in two places
 * costs twice and tells you once. A package declares itself with
 * `"library": true` in its package.json, which is also what the matrix guard
 * reads, so there is one place to get it right.
 */
const libraryPackages = readdirSync(new URL("./packages", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `packages/${entry.name}`)
  .filter((dir) => {
    const manifest = join(fileURLToPath(new URL(".", import.meta.url)), dir, "package.json");
    if (!existsSync(manifest)) return false;
    return JSON.parse(readFileSync(manifest, "utf8")).library === true;
  });

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    include: ["tests/**/*.test.ts", "packages/**/src/**/*.test.ts"],
    exclude: ["**/node_modules/**", ...libraryPackages.map((dir) => `${dir}/**`)],
    environment: "node",
    reporters: ["default"],
  },
});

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
  { find: /^@echo\/masonry$/, replacement: fromRoot("./packages/masonry/src/index.ts") },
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
 * Every package's tests run here, libraries included.
 *
 * They used to be excluded, on the argument that each library has its own named
 * job in the Libraries workflow and a test that runs in two places costs twice
 * and tells you once. That argument is about CI and it was applied to the
 * developer's command too: `pnpm test` and `pnpm verify` silently skipped nine
 * packages, so a change that broke terrain's noise or the level-loader's
 * migrations passed locally and went red in a workflow nobody had opened.
 *
 * The duplicate run in CI is a few seconds per package and it is the cheaper
 * half of the trade. The named jobs stay: a red library still reads
 * "lib ts @echo/terrain" in the checks list rather than disappearing into one
 * aggregate failure, which was the reason for splitting them.
 */

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    include: ["tests/**/*.test.ts", "packages/**/src/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
    environment: "node",
    reporters: ["default"],
  },
});

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/**
 * Exact-match aliases: a prefix alias would also capture the
 * "@echo/shared-contracts/schemas/*.json" subpath used by the schema registry.
 */
const aliases = [
  { find: /^@echo\/shared-contracts$/, replacement: fromRoot("./packages/shared-contracts/src/index.ts") },
  { find: /^@echo\/level-loader$/, replacement: fromRoot("./packages/level-loader/src/index.ts") },
  { find: /^@echo\/narrative$/, replacement: fromRoot("./packages/narrative/src/index.ts") },
  { find: /^@echo\/persistence$/, replacement: fromRoot("./packages/persistence/src/index.ts") },
  { find: /^@echo\/gameplay$/, replacement: fromRoot("./packages/gameplay/src/index.ts") },
  { find: /^@echo\/audio-system$/, replacement: fromRoot("./packages/audio-system/src/index.ts") },
  { find: /^@echo\/ui$/, replacement: fromRoot("./packages/ui/src/index.ts") },
];

export default defineConfig({
  resolve: { alias: aliases },
  test: {
    include: ["tests/**/*.test.ts", "packages/**/src/**/*.test.ts"],
    environment: "node",
    reporters: ["default"],
  },
});

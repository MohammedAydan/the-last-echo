import { defineConfig } from "vitest/config";

/**
 * The package's own suite, so `pnpm --filter @echo/material test` runs alone.
 * The descriptors are data: nothing here needs an engine, a GPU or a texture.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    reporters: ["default"],
  },
});

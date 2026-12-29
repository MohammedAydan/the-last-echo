import { defineConfig } from "vitest/config";

/**
 * This package's tests only. CI runs one job per library, and this file is what
 * makes `pnpm --filter @echo/template test` mean "the template's tests" rather
 * than the whole repository's. The root config still sweeps
 * packages/**\/src/**\/*.test.ts for the aggregate run.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

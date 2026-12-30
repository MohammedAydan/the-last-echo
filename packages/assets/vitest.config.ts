import { defineConfig } from "vitest/config";

/**
 * The package runs its suite alone: `pnpm --filter @echo/assets test` must not
 * need the rest of the monorepo, the engine, or a network.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

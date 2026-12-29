import { defineConfig } from "vitest/config";

/**
 * The package runs its own suite: `pnpm --filter @echo/validate test` must work
 * without the root config, the root aliases or any other package installed.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

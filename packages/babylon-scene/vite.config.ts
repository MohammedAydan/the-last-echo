import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { echoDataPlugin } from "../../tools/build/data-plugin";

/**
 * The comparison scene reads the same data the runtime does, through the same
 * plugin, so both engines are handed byte-identical manifests.
 */
export default defineConfig({
  base: "./",
  plugins: [echoDataPlugin({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
  resolve: {
    alias: [
      { find: /^@echo\/shared-contracts$/, replacement: fileURLToPath(new URL("../shared-contracts/src/index.ts", import.meta.url)) },
    ],
  },
  server: { port: 5174, strictPort: true, host: "127.0.0.1" },
  preview: { port: 4174, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: true, outDir: "dist", emptyOutDir: true },
});

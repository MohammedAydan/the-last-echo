import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { echoDataPlugin } from "../../tools/build/data-plugin";

/**
 * base "./" so the same build loads from a dev server and from the Tauri
 * asset protocol (file-based origin) without rewriting paths.
 */
export default defineConfig({
  base: "./",
  plugins: [echoDataPlugin({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
  resolve: {
    alias: [
      { find: /^@echo\/shared-contracts$/, replacement: fileURLToPath(new URL("../shared-contracts/src/index.ts", import.meta.url)) },
      { find: /^@echo\/level-loader$/, replacement: fileURLToPath(new URL("../level-loader/src/index.ts", import.meta.url)) },
      { find: /^@echo\/narrative$/, replacement: fileURLToPath(new URL("../narrative/src/index.ts", import.meta.url)) },
      { find: /^@echo\/gameplay$/, replacement: fileURLToPath(new URL("../gameplay/src/index.ts", import.meta.url)) },
      { find: /^@echo\/audio-system$/, replacement: fileURLToPath(new URL("../audio-system/src/index.ts", import.meta.url)) },
      { find: /^@echo\/ui$/, replacement: fileURLToPath(new URL("../ui/src/index.ts", import.meta.url)) },
    ],
  },
  server: { port: 5173, strictPort: true, host: "127.0.0.1" },
  preview: { port: 4173, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: true, outDir: "dist", emptyOutDir: true },
});

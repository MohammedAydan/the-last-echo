import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { echoDataPlugin } from "../../tools/build/data-plugin";

export default defineConfig({
  base: "./",
  // Without this the desktop bundle ships index.html and JavaScript only: the
  // level manifests and the runtime assets live outside the module graph, so the
  // packaged app opened a window and failed on its first fetch. The browser
  // build has always had this plugin; the Tauri build did not.
  plugins: [echoDataPlugin({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
  resolve: {
    alias: [
      { find: /^@echo\/shared-contracts$/, replacement: fileURLToPath(new URL("../../packages/shared-contracts/src/index.ts", import.meta.url)) },
      { find: /^@echo\/level-loader$/, replacement: fileURLToPath(new URL("../../packages/level-loader/src/index.ts", import.meta.url)) },
      { find: /^@echo\/narrative$/, replacement: fileURLToPath(new URL("../../packages/narrative/src/index.ts", import.meta.url)) },
      { find: /^@echo\/gameplay$/, replacement: fileURLToPath(new URL("../../packages/gameplay/src/index.ts", import.meta.url)) },
      { find: /^@echo\/ui$/, replacement: fileURLToPath(new URL("../../packages/ui/src/index.ts", import.meta.url)) },
    ],
  },
  clearScreen: false,
  server: { port: 5174, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: true, outDir: "dist", emptyOutDir: true },
});

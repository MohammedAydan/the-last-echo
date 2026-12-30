import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { echoDataPlugin } from "../../tools/build/data-plugin";

/**
 * The emitted module script carries `crossorigin`, which Vite adds for every
 * entry it writes. Under the Tauri custom protocol the webview treats the
 * document and the script as different origins, so the attribute turns a plain
 * same-document load into a CORS fetch that fails - and the way it fails is an
 * empty document: a black window with nothing the app can catch or report.
 * Nothing in this bundle is fetched cross-origin, so the attribute buys nothing.
 */
const stripCrossorigin = (): Plugin => ({
  name: "strip-crossorigin",
  transformIndexHtml: (html: string) => html.replaceAll(" crossorigin", ""),
});

export default defineConfig({
  base: "./",
  // Without this the desktop bundle ships index.html and JavaScript only: the
  // level manifests and the runtime assets live outside the module graph, so the
  // packaged app opened a window and failed on its first fetch. The browser
  // build has always had this plugin; the Tauri build did not.
  plugins: [stripCrossorigin(), echoDataPlugin({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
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

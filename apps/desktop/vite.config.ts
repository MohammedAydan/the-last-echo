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
/**
 * The boot beacon, for diagnostic builds only.
 *
 * A black window has three different causes and the crash surface cannot tell
 * them apart, because the crash surface is inside the module: if the module
 * never runs, it prints nothing. This script is inline and classic, so it runs
 * before and without the module, and it paints what it knows on the screen for
 * a photograph to read. Set VITE_BOOT_BEACON=1 to include it; the normal build
 * does not carry it, so a player never sees a diagnostic line.
 */
const bootBeacon = (): Plugin => ({
  name: "boot-beacon",
  transformIndexHtml: (html: string) =>
    html.replace(
      "<head>",
      `<head>
    <script>
      (function () {
        var lines = [];
        var el = null;
        function paint() {
          if (!el) {
            el = document.createElement("pre");
            el.style.cssText = "position:fixed;inset:0;margin:0;padding:28px;background:#000;color:#fff;font:700 28px/1.6 ui-monospace,monospace;white-space:pre-wrap;z-index:2147483647";
            (document.body || document.documentElement).appendChild(el);
          }
          el.textContent = lines.join("\n");
        }
        function say(line) { lines.push(line); paint(); }
        window.__BOOT_BEACON__ = say;
        window.addEventListener("error", function (e) { say("ERROR " + (e.message || e.error) + " @ " + (e.filename || "?") + ":" + (e.lineno || 0)); });
        window.addEventListener("unhandledrejection", function (e) { say("REJECTION " + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)); });
        say("html");
      })();
    </script>`,
    ),
});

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
  plugins: [...(process.env["VITE_BOOT_BEACON"] === "1" ? [bootBeacon()] : []), stripCrossorigin(), echoDataPlugin({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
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

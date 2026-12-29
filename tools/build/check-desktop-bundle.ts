/**
 * Proves the packaged desktop bundle can actually boot.
 *
 * The Windows installer built for weeks without the level or the assets inside
 * it: the desktop shell's vite config was missing the plugin that copies `data/`
 * and `assets/runtime/` into the build output, so the packaged app opened a
 * window and failed on its first fetch. Nothing caught it, because every check
 * looked at the source tree and the source tree was right.
 *
 * So this checks the built output instead: serve `apps/desktop/dist` the way the
 * Tauri asset protocol would, load it in a browser, and require the registry to
 * resolve and the level to reach `ready`.
 *
 * Run: pnpm check:desktop-bundle [-- --dist packages/game-runtime/dist]
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { launch } from "../capture/src/browser.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};
/**
 * Which bundle to check. The desktop package and the web build are the same
 * runtime with different vite configs, so both are checked the same way.
 */
const DIST = resolve(REPO_ROOT, argument("dist", "apps/desktop/dist"));
const PORT = Number(process.env["ECHO_BUNDLE_PORT"] ?? 4199);
/**
 * Serve under a subpath, the way GitHub Pages does. At the root of a dev server
 * a root-absolute asset URL looks correct, which is exactly how a leading slash
 * in the resolver reached a published build and 404'd every model there.
 */
const PREFIX = "/the-last-echo/";

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".hdr": "image/vnd.radiance",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".map": "application/json; charset=utf-8",
};

/** The two things the packaged app cannot start without. */
const REQUIRED = [
  join(DIST, "data", "manifests", "asset-registry.json"),
  join(DIST, "data", "levels-baked", "giza", "GIZA_FIELD_BASE.bake.json"),
  join(DIST, "assets", "runtime", "materials", "sand_desert.glb"),
];

const fail = (message: string): never => {
  console.error(`desktop bundle check: ${message}`);
  process.exit(1);
};

const serve = (): Server => {
  const server = createServer((request, response) => {
    const url = (request.url ?? "/").split("?")[0] ?? "/";
    if (!url.startsWith(PREFIX)) {
      response.statusCode = 404;
      response.end("outside the site prefix");
      return;
    }
    const within = url.slice(PREFIX.length);
    const relative = within === "" ? "index.html" : decodeURIComponent(within);
    const candidate = resolve(DIST, relative);
    if (!candidate.startsWith(DIST) || !existsSync(candidate) || !statSync(candidate).isFile()) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("Content-Type", MIME[extname(candidate)] ?? "application/octet-stream");
    createReadStream(candidate).pipe(response);
  });
  server.listen(PORT, "127.0.0.1");
  return server;
};

const main = async (): Promise<void> => {
  if (!existsSync(DIST)) fail(`${DIST} does not exist; build the desktop package first`);

  // The bundle must carry the level and the runtime assets, not only JavaScript.
  for (const path of REQUIRED) {
    if (!existsSync(path)) fail(`missing from the bundle: ${path.slice(REPO_ROOT.length + 1)}`);
  }

  const server = serve();
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  const failedRequests: string[] = [];
  page.on("requestfailed", (request) => failedRequests.push(request.url()));

  try {
    await page.goto(`http://127.0.0.1:${PORT}${PREFIX}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => {
        const status = window.__ECHO_APP__;
        return status !== undefined && (status.state === "ready" || status.state === "error");
      },
      undefined,
      { timeout: 120_000 },
    );
    const status = (await page.evaluate(() => window.__ECHO_APP__)) as {
      state: string;
      levelId: string | null;
      entityCount: number;
      issues: readonly { path: string; code: string; message: string }[];
    };
    if (status.state !== "ready") {
      for (const issue of status.issues) console.error(`  ${issue.path} [${issue.code}] ${issue.message}`);
      fail(`the packaged bundle did not boot: state ${status.state}`);
    }
    if (status.levelId === null || status.entityCount === 0) {
      fail(`the bundle booted without a level: levelId ${String(status.levelId)}, entities ${status.entityCount}`);
    }
    if (failedRequests.length > 0) fail(`requests failed during boot: ${failedRequests.slice(0, 5).join(", ")}`);
    if (consoleErrors.length > 0) fail(`console errors during boot: ${consoleErrors.slice(0, 5).join(" | ")}`);

    console.log(
      JSON.stringify({ bundle: DIST.slice(REPO_ROOT.length + 1), state: status.state, levelId: status.levelId, entities: status.entityCount }, null, 2),
    );
    console.log("desktop bundle check: the packaged app boots with its level and assets");
  } finally {
    await browser.close();
    server.close();
  }
};

void main().catch((error: unknown) => {
  console.error(`desktop bundle check: ${String(error)}`);
  process.exit(1);
});

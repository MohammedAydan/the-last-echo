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
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { launch } from "../capture/src/browser.js";
import { SCENE_EXPOSURE } from "../../packages/game-runtime/src/visuals/scene-exposure.js";
import { checkBasisTranscoder } from "./check-basis-transcoder.js";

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
  // The Basis transcoder is fetched at runtime, so these are part of the
  // bundle's contract too: a wasm module served as octet-stream still runs
  // (the glue falls back to instantiating a buffer), but a wrong type is the
  // kind of thing that only shows up on someone else's machine.
  ".wasm": "application/wasm",
  ".ktx2": "image/ktx2",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".map": "application/json; charset=utf-8",
};

/** The two things the packaged app cannot start without. */
const REQUIRED = [
  join(DIST, "data", "manifests", "asset-registry.json"),
  join(DIST, "data", "levels", "giza", "GIZA_FIELD_BASE.level.json"),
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

  // Every sky the registry names must be in the bundle, and must still be a
  // Radiance file. This is not a size check: a sky that is not in the bundle is
  // not a missing texture. The host answers the path with its single-page
  // fallback - a 200 with index.html in the body - the HDR parser declines it,
  // and the asset layer hands back a default 4x4 texture. The result is a black
  // sky, no error, and no line in the console; the only place it was visible was
  // a photograph of an installed Windows build.
  const registry = JSON.parse(readFileSync(join(DIST, "data", "manifests", "asset-registry.json"), "utf8")) as
    | { assets?: { assetId: string; kind: string; status: string; runtimePath?: string }[] }
    | { assetId: string; kind: string; status: string; runtimePath?: string }[];
  const entries = Array.isArray(registry) ? registry : (registry.assets ?? []);
  const skies = entries.filter((entry) => entry.kind === "sky" && entry.status === "ready" && entry.runtimePath !== undefined);
  if (skies.length === 0) fail("the bundle's registry names no skies; this check would pass on nothing");
  const unusable = skies.filter((entry) => {
    const file = join(DIST, entry.runtimePath as string);
    if (!existsSync(file)) return true;
    return readFileSync(file).subarray(0, 10).toString("latin1") !== "#?RADIANCE";
  });
  if (unusable.length > 0) {
    fail(`skies missing or unreadable in the bundle: ${unusable.map((entry) => `${entry.assetId} (${String(entry.runtimePath)})`).join(", ")}`);
  }

  const server = serve();
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  const failedRequests: string[] = [];
  page.on("requestfailed", (request) => failedRequests.push(request.url()));

  try {
    await page.goto(`http://127.0.0.1:${PORT}${PREFIX}`, { waitUntil: "domcontentloaded" });
    // A page that threw on its first line and a page that is still loading look
    // identical here: both leave `__ECHO_APP__` unset, and the only thing this
    // check used to say was "TimeoutError". Two pull requests sat red for a day
    // behind that word while the cause - a module that threw before it could
    // publish a status - was already in `consoleErrors`. So the wait reports
    // what it saw instead of only how long it waited.
    try {
      await page.waitForFunction(
        () => {
          const status = window.__ECHO_APP__;
          return status !== undefined && (status.state === "ready" || status.state === "error");
        },
        undefined,
        { timeout: 120_000 },
      );
    } catch (error) {
      const status = (await page.evaluate(() => window.__ECHO_APP__)) as { state?: string; levelId?: string | null } | undefined;
      console.error(`  the page never reached ready or error within 120s`);
      console.error(`  __ECHO_APP__: ${status === undefined ? "never published" : `state ${String(status.state)} level ${String(status.levelId)}`}`);
      console.error(`  failed requests: ${failedRequests.length === 0 ? "none" : failedRequests.slice(0, 8).join(", ")}`);
      console.error(`  console errors: ${consoleErrors.length === 0 ? "none" : consoleErrors.slice(0, 8).join(" | ")}`);
      throw error;
    }
    const status = (await page.evaluate(() => window.__ECHO_APP__)) as {
      state: string;
      levelId: string | null;
      entityCount: number;
      exposure: number | null;
      issues: readonly { path: string; code: string; message: string }[];
    };
    if (status.state !== "ready") {
      for (const issue of status.issues) console.error(`  ${issue.path} [${issue.code}] ${issue.message}`);
      fail(`the packaged bundle did not boot: state ${status.state}`);
    }
    if (status.levelId === null || status.entityCount === 0) {
      fail(`the bundle booted without a level: levelId ${String(status.levelId)}, entities ${status.entityCount}`);
    }
    // This check runs on a software rasteriser, which is exactly where the
    // exposure used to be lost: it was applied only when the post stack was
    // built, so a captured frame was rendered at the engine default instead of
    // the scene's exposure - 43% brighter than the game - and nothing said so.
    // The frame this check photographs has to be the picture the player sees.
    if (status.exposure === null || Math.abs(status.exposure - SCENE_EXPOSURE) > 1e-6) {
      fail(`the bundle rendered at exposure ${String(status.exposure)}; the scene's exposure is ${String(SCENE_EXPOSURE)}`);
    }
    if (failedRequests.length > 0) fail(`requests failed during boot: ${failedRequests.slice(0, 5).join(", ")}`);
    if (consoleErrors.length > 0) fail(`console errors during boot: ${consoleErrors.slice(0, 5).join(" | ")}`);

    // The runtime has to have asked for the transcoder, and the transcoder has
    // to decode. Those are two different claims and the first one alone is the
    // false check this replaces: `basisInitialize` returns void and reports
    // nothing, so a build can "call it" and still decode nothing at all.
    const basis = (await page.evaluate(() => (globalThis as { __ECHO_BASIS__?: unknown }).__ECHO_BASIS__ ?? null)) as
      | { started: boolean; glueUrl: string; wasmUrl: string }
      | null;
    if (basis === null || !basis.started) {
      fail("the runtime never started the Basis transcoder, so any KTX2 texture in the level cannot decode");
    }
    const transcoder = await checkBasisTranscoder();

    console.log(
      JSON.stringify(
        {
          bundle: DIST.slice(REPO_ROOT.length + 1),
          state: status.state,
          levelId: status.levelId,
          entities: status.entityCount,
          basis,
          transcoder,
        },
        null,
        2,
      ),
    );
    console.log("desktop bundle check: the packaged app boots with its level and assets, and the KTX2 transcoder decodes");
  } finally {
    await browser.close();
    server.close();
  }
};

void main().catch((error: unknown) => {
  console.error(`desktop bundle check: ${String(error)}`);
  process.exit(1);
});

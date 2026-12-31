/**
 * Proves the Basis transcoder decodes a KTX2, instead of proving it was asked to.
 *
 * Two pull requests (#268 KTX2, #269 the asset allowlist) ship GLBs whose
 * textures are `KHR_texture_basisu`, and both failed CI the same way: the
 * desktop bundle check sat in `waitForFunction` for 120 s and timed out. Nothing
 * in the app decoded KTX2, and nothing said so.
 *
 * The engine makes that silence easy. `basisInitialize` returns void and returns
 * *without doing anything at all* if any of its three URLs is missing - no
 * throw, no callback, no console error (`handlers/basis.js:201`). When a worker
 * does start and then fails, `prepareWorkerModules` logs once and every queued
 * transcode waits forever. So a check that only calls `basisInitialize` and
 * reports "ok" is not a check: it cannot fail. This one decodes a real KTX2
 * through the engine's own texture parser, completes it to a texture, and gives
 * the whole thing a deadline so a hung transcode fails instead of waiting.
 *
 * What it asserts, in order:
 *   1. the built bundle carries the glue script and the wasm module,
 *   2. the served wasm really is a wasm module (magic bytes, not an HTML 404),
 *   3. the engine transcodes `tests/fixtures/basis/etc1s-2.ktx2` into a texture
 *      with the file's own dimensions and its 11 mip levels of real data.
 *
 * Run: pnpm check:basis [-- --dist apps/desktop/dist]
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { BASIS_TRANSCODER } from "../../packages/game-runtime/src/basis-urls.js";
import { launch } from "../capture/src/browser.js";

import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};
const DIST = resolve(REPO_ROOT, argument("dist", "apps/desktop/dist"));
const PORT = Number(process.env["ECHO_BASIS_PORT"] ?? 4198);
/**
 * The engine's own ESM build, resolved from the package that depends on it -
 * pnpm keeps playcanvas in the store, so a path under node_modules/ does not
 * exist. The bundled .mjs is served rather than the unbundled tree so the check
 * needs one file, not a directory of relative imports.
 */
const ENGINE = join(
  dirname(createRequire(join(REPO_ROOT, "packages", "game-runtime", "package.json")).resolve("playcanvas")),
  "playcanvas.mjs",
);
const FIXTURE = join(REPO_ROOT, "tests", "fixtures", "basis", "etc1s-2.ktx2");
/** The fixture's own header: 1024x1024 ETC1S with 11 mip levels. */
const FIXTURE_SIZE = 1024;
const FIXTURE_LEVELS = 11;
/** A transcode is CPU work in a worker; a minute is generous and still finite. */
const DECODE_TIMEOUT_MS = 60_000;

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".ktx2": "image/ktx2",
  ".json": "application/json; charset=utf-8",
};

const fail = (message: string): never => {
  console.error(`basis transcoder check: ${message}`);
  process.exit(1);
};

/**
 * The page. It is served from the bundle root, not from a subdirectory, because
 * the transcoder URLs are relative and the engine resolves them against the
 * document: from a subdirectory they resolve to a 404, the wasm fetch returns
 * the error page, and WebAssembly.compile reports "expected magic word 00 61 73
 * 6d" - which is what this check first said, and it was right.
 */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>basis check</title></head>
<body><canvas id="c" width="64" height="64"></canvas>
<script type="module" src="/__check/basis-check.mjs"></script></body></html>`;

/**
 * The in-page half. It imports the engine's own ESM build, starts the
 * transcoder with the same three URLs the app uses, and loads the fixture as a
 * texture asset - the engine's real KTX2 path, not a private parser call.
 */
const MODULE = `import * as pc from "/__check/playcanvas.mjs";

const report = (value) => { window.__ECHO_BASIS_CHECK__ = value; };
const text = (error) => String((error && (error.message || error)) || error);

try {
  const canvas = document.getElementById("c");
  const app = new pc.Application(canvas, {});

  // Same call, same URLs, as packages/game-runtime/src/basis.ts.
  pc.basisInitialize({
    glueUrl: ${JSON.stringify(BASIS_TRANSCODER.glueUrl)},
    wasmUrl: ${JSON.stringify(BASIS_TRANSCODER.wasmUrl)},
    fallbackUrl: ${JSON.stringify(BASIS_TRANSCODER.fallbackUrl)},
    numWorkers: 1,
  });

  const asset = new pc.Asset("basis-fixture", "texture", { url: "/__check/fixture.ktx2" });
  asset.once("load", () => {
    const texture = asset.resource;
    const levels = texture && texture._levels ? texture._levels.length : 0;
    const first = texture && texture._levels && texture._levels[0] ? texture._levels[0] : null;
    report({
      ok: true,
      stage: "loaded",
      width: texture ? texture.width : 0,
      height: texture ? texture.height : 0,
      format: texture ? texture.format : -1,
      levels,
      level0Bytes: first ? first.byteLength : 0,
    });
  });
  asset.once("error", (error) => report({ ok: false, stage: "load", error: text(error) }));
  app.assets.add(asset);
  app.assets.load(asset);
} catch (error) {
  report({ ok: false, stage: "start", error: text(error) });
}
`;

const serveFile = (path: string, response: import("node:http").ServerResponse): void => {
  response.setHeader("Content-Type", MIME[extname(path)] ?? "application/octet-stream");
  createReadStream(path).pipe(response);
};

const serve = (): Server => {
  const server = createServer((request, response) => {
    const url = (request.url ?? "/").split("?")[0] ?? "/";
    if (url === "/basis-check.html") {
      response.setHeader("Content-Type", MIME[".html"] as string);
      response.end(PAGE);
      return;
    }
    if (url === "/__check/basis-check.mjs") {
      response.setHeader("Content-Type", MIME[".mjs"] as string);
      response.end(MODULE);
      return;
    }
    if (url === "/__check/playcanvas.mjs") {
      serveFile(ENGINE, response);
      return;
    }
    if (url === "/__check/fixture.ktx2") {
      serveFile(FIXTURE, response);
      return;
    }
    const candidate = resolve(DIST, decodeURIComponent(url.slice(1)));
    if (!candidate.startsWith(DIST) || !existsSync(candidate) || !statSync(candidate).isFile()) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    serveFile(candidate, response);
  });
  server.listen(PORT, "127.0.0.1");
  return server;
};

/** Fetches a path from the check's own server, so the bytes are the ones the app would receive. */
const fetchBytes = (path: string): Promise<Buffer> =>
  new Promise((resolvePromise, reject) => {
    const call = httpRequest({ host: "127.0.0.1", port: PORT, path, method: "GET" }, (response) => {
      if (response.statusCode !== 200) {
        reject(new Error(`${path} answered ${String(response.statusCode)}`));
        response.resume();
        return;
      }
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolvePromise(Buffer.concat(chunks)));
    });
    call.on("error", reject);
    call.end();
  });

export interface BasisCheckResult {
  readonly glueBytes: number;
  readonly wasmBytes: number;
  readonly width: number;
  readonly height: number;
  readonly format: number;
  readonly levels: number;
  readonly level0Bytes: number;
}

export const checkBasisTranscoder = async (): Promise<BasisCheckResult> => {
  if (!existsSync(FIXTURE)) throw new Error(`the KTX2 fixture is missing: ${FIXTURE}`);
  if (!existsSync(ENGINE)) throw new Error(`playcanvas is not installed: ${ENGINE}`);
  for (const url of [BASIS_TRANSCODER.glueUrl, BASIS_TRANSCODER.wasmUrl]) {
    const file = resolve(DIST, url);
    if (!existsSync(file)) {
      throw new Error(`${url} is not in the bundle at ${DIST}; run tools/build/copy-basis-transcoder.mjs before building`);
    }
  }

  const server = serve();
  const { browser, page, consoleErrors } = await launch({ width: 320, height: 240 });
  try {
    // 1 and 2: the bytes the app would fetch, not the bytes on disk.
    const glue = await fetchBytes(`/${BASIS_TRANSCODER.glueUrl}`);
    const wasm = await fetchBytes(`/${BASIS_TRANSCODER.wasmUrl}`);
    if (glue.length < 10_000) throw new Error(`the glue script served is ${glue.length} bytes; that is not the transcoder`);
    if (wasm.length < 100_000) throw new Error(`the wasm module served is ${wasm.length} bytes; that is not the transcoder`);
    if (!wasm.subarray(0, 4).equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))) {
      throw new Error("the served basis_transcoder.wasm does not begin with the wasm magic; it is an error page, not a module");
    }

    // 3: a real decode, with a deadline, because a transcode whose worker never
    // started never calls back and never errors.
    await page.goto(`http://127.0.0.1:${PORT}/basis-check.html`, { waitUntil: "domcontentloaded" });
    let decoded: { ok: boolean; stage: string; error?: string; width?: number; height?: number; format?: number; levels?: number; level0Bytes?: number };
    try {
      const handle = await page.waitForFunction(
        () => (globalThis as { __ECHO_BASIS_CHECK__?: unknown }).__ECHO_BASIS_CHECK__ ?? null,
        undefined,
        { timeout: DECODE_TIMEOUT_MS },
      );
      decoded = (await handle.jsonValue()) as typeof decoded;
    } catch {
      throw new Error(
        `the KTX2 was not decoded within ${String(DECODE_TIMEOUT_MS)} ms. This is what a transcoder that never started looks like: ` +
          `the engine queues the transcode and no worker ever answers. Console: ${consoleErrors.slice(0, 3).join(" | ") || "none"}`,
      );
    }
    if (!decoded.ok) throw new Error(`the decode failed at stage "${decoded.stage}": ${String(decoded.error)}`);
    if (decoded.width !== FIXTURE_SIZE || decoded.height !== FIXTURE_SIZE) {
      throw new Error(`the texture is ${String(decoded.width)}x${String(decoded.height)}; the KTX2 header says ${FIXTURE_SIZE}x${FIXTURE_SIZE}`);
    }
    if (decoded.levels !== FIXTURE_LEVELS) {
      throw new Error(`the texture has ${String(decoded.levels)} mip levels; the KTX2 carries ${FIXTURE_LEVELS}`);
    }
    if ((decoded.level0Bytes ?? 0) === 0) throw new Error("the texture was created with no level-0 data");

    return {
      glueBytes: glue.length,
      wasmBytes: wasm.length,
      width: decoded.width,
      height: decoded.height,
      format: decoded.format ?? -1,
      levels: decoded.levels,
      level0Bytes: decoded.level0Bytes ?? 0,
    };
  } finally {
    await browser.close();
    server.close();
  }
};

const main = async (): Promise<void> => {
  const result = await checkBasisTranscoder();
  console.log(JSON.stringify(result, null, 2));
  console.log(
    `basis transcoder check: the KTX2 decoded to a ${String(result.width)}x${String(result.height)} texture, ` +
      `${String(result.levels)} levels, ${String(result.level0Bytes)} bytes in level 0, format ${String(result.format)}`,
  );
};

// Only run when invoked directly: check-desktop-bundle imports this and would
// otherwise start a second server and a second browser.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => fail(String(error)));
}

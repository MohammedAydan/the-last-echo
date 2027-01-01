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
 * throw, no callback, no console error (`handlers/basis.js:201`). Measured on
 * playcanvas 2.25.0, the two broken states report differently and neither
 * reports usefully: with the transcoder never initialised the asset errors with
 * "Basis module not found", and with a worker that starts and then dies every
 * queued transcode waits forever. So a check that only calls `basisInitialize`
 * and reports "ok" is not a check: it cannot fail. This one decodes a real KTX2
 * through the engine's own texture parser, completes it to a texture, and gives
 * the whole thing a deadline so a hung transcode fails instead of waiting.
 *
 * What it asserts, in order:
 *   1. the built bundle carries the glue script and the wasm module,
 *   2. the served wasm really is a wasm module (magic bytes, not an HTML 404),
 *   3. the engine transcodes `tests/fixtures/basis/etc1s-2.ktx2` into a texture
 *      with the file's own dimensions and its 11 mip levels of real data,
 *   4. that data is the data: level 0 hashes to the value measured on this
 *      fixture with this transcoder, and its bytes are varied. A transcode that
 *      allocates the right buffers and fills them with zeros passes every size
 *      assertion and is worth nothing.
 *
 * And it proves it can fail. `--self-test` runs the same check against six
 * deliberately broken transcoders - the wasm absent, the wasm an error page,
 * the wasm corrupt, the glue truncated, the transcoder never initialised, and a
 * bundle with no wasm file at all - and requires each to fail for the reason it
 * is broken. A check nobody has watched fail is a check nobody knows the
 * meaning of.
 *
 * Run: pnpm check:basis [-- --dist apps/desktop/dist] [--sabotage no-init]
 *      pnpm check:basis:self-test
 */
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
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
/**
 * FNV-1a 32-bit over the transcoded level-0 bytes, measured on this fixture
 * (a 1024x1024 ETC1S roughness map, `tests/fixtures/basis/etc1s-2.ktx2`) with
 * the transcoder in `@babylonjs/core` 9.40.0, which is the one the build ships.
 * The transcode is deterministic: the same two runs of this check report the
 * same value. If the fixture or the transcoder version changes on purpose,
 * re-measure with `pnpm check:basis` and update this constant - a mismatch here
 * is the check telling you the decoded pixels changed, which is exactly what it
 * is for.
 */
const LEVEL0_HASH = 1_291_366_493;
/** Level 0 of this fixture is a photograph of a surface: it uses all 256 byte values. A stub that allocates and zeroes uses one. */
const LEVEL0_MIN_DISTINCT_BYTES = 64;
/** A transcode is CPU work in a worker; a minute is generous and still finite. */
const DECODE_TIMEOUT_MS = 60_000;
/** The negative controls only have to reach the failure, so they get a shorter rope. */
const SELF_TEST_DEADLINE_MS = 20_000;
/** The glue script is 67,103 bytes; a third of it is not a working worker. */
const SHORT_GLUE_BYTES = 12_288;

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".ktx2": "image/ktx2",
  ".json": "application/json; charset=utf-8",
};

/**
 * What a missing file looks like behind a static server with an SPA fallback:
 * the app's own index.html, served for a .wasm path, with a 200. It is padded
 * past the size gate on purpose, so the control exercises the magic-byte check -
 * the branch that names the failure instead of reporting a stub module.
 */
const HTML_ERROR = Buffer.from(
  `<!doctype html><html><body>404 not found<!--${"x".repeat(128 * 1024)}--></body></html>`,
  "utf8",
);

const fail = (message: string): never => {
  console.error(`basis transcoder check: ${message}`);
  process.exit(1);
};

/**
 * The ways the transcoder can be broken, each of which the check must catch.
 * They are served, not simulated: the browser gets the same broken bytes a
 * broken build would give it, and the byte probes in the check see them too.
 */
export type SabotageMode =
  | "none"
  | "no-wasm"
  | "html-wasm"
  | "corrupt-wasm"
  | "short-glue"
  | "no-init"
  | "empty-urls";

const SABOTAGE_MODES: readonly SabotageMode[] = [
  "none",
  "no-wasm",
  "html-wasm",
  "corrupt-wasm",
  "short-glue",
  "no-init",
  "empty-urls",
];

const parseSabotage = (value: string): SabotageMode => {
  if (!(SABOTAGE_MODES as readonly string[]).includes(value)) {
    throw new Error(`--sabotage ${value} is not one of ${SABOTAGE_MODES.join(", ")}`);
  }
  return value as SabotageMode;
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
 *
 * It reports the decoded bytes, not only their size: the hash and the number of
 * distinct byte values are what tell a transcode apart from an allocation.
 */
/**
 * What the page asks the engine for. Three states: the real call, the call with
 * no URLs at all (`handlers/basis.js:201` returns from that without a word), and
 * no call at all.
 */
const initFor = (sabotage: SabotageMode): string => {
  if (sabotage === "no-init") {
    return `// SABOTAGE: the transcoder is never started at all.`;
  }
  if (sabotage === "empty-urls") {
    return `// SABOTAGE: the call is made and every URL is missing. The engine returns
  // from this without throwing, without a callback and without a console line.
  pc.basisInitialize({ numWorkers: 1 });`;
  }
  return `pc.basisInitialize({
    glueUrl: ${JSON.stringify(BASIS_TRANSCODER.glueUrl)},
    wasmUrl: ${JSON.stringify(BASIS_TRANSCODER.wasmUrl)},
    fallbackUrl: ${JSON.stringify(BASIS_TRANSCODER.fallbackUrl)},
    numWorkers: 1,
  });`;
};

const moduleFor = (sabotage: SabotageMode): string => `import * as pc from "/__check/playcanvas.mjs";

const report = (value) => { window.__ECHO_BASIS_CHECK__ = value; };
const text = (error) => String((error && (error.message || error)) || error);
const asBytes = (level) => (level instanceof Uint8Array ? level : new Uint8Array(level.buffer || level));
const digest = (bytes) => {
  let hash = 0x811c9dc5;
  const seen = new Set();
  let nonZero = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    hash ^= b;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    if (b !== 0) nonZero++;
    if (seen.size < 256) seen.add(b);
  }
  return { hash: hash >>> 0, distinct: seen.size, nonZero };
};

try {
  const canvas = document.getElementById("c");
  const app = new pc.Application(canvas, {});

  // Same call, same URLs, as packages/game-runtime/src/basis.ts.
  ${initFor(sabotage)}

  const asset = new pc.Asset("basis-fixture", "texture", { url: "/__check/fixture.ktx2" });
  asset.once("load", () => {
    const texture = asset.resource;
    const levels = (texture && texture._levels) || [];
    const levelBytes = levels.map((level) => asBytes(level).byteLength);
    const first = levels.length > 0 ? asBytes(levels[0]) : null;
    report({
      ok: true,
      stage: "loaded",
      width: texture ? texture.width : 0,
      height: texture ? texture.height : 0,
      format: texture ? texture.format : -1,
      levels: levels.length,
      levelBytes,
      level0Bytes: first ? first.byteLength : 0,
      level0: first ? digest(first) : null,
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

const serve = (dist: string, port: number, sabotage: SabotageMode): Server => {
  // The corrupt module keeps its magic and its length, so it passes the byte
  // probes and fails inside the engine - the state a check cannot see by
  // looking at the file on disk.
  const corruptWasm =
    sabotage === "corrupt-wasm" && existsSync(resolve(dist, BASIS_TRANSCODER.wasmUrl))
      ? (() => {
          const bytes = readFileSync(resolve(dist, BASIS_TRANSCODER.wasmUrl));
          bytes.fill(0, 8);
          return bytes;
        })()
      : null;
  const shortGlue =
    sabotage === "short-glue" && existsSync(resolve(dist, BASIS_TRANSCODER.glueUrl))
      ? readFileSync(resolve(dist, BASIS_TRANSCODER.glueUrl)).subarray(0, SHORT_GLUE_BYTES)
      : null;

  const server = createServer((request, response) => {
    const url = (request.url ?? "/").split("?")[0] ?? "/";
    if (url === `/${BASIS_TRANSCODER.wasmUrl}`) {
      if (sabotage === "no-wasm") {
        response.statusCode = 404;
        response.end("not found");
        return;
      }
      if (sabotage === "html-wasm") {
        response.setHeader("Content-Type", MIME[".html"] as string);
        response.end(HTML_ERROR);
        return;
      }
      if (corruptWasm !== null) {
        response.setHeader("Content-Type", MIME[".wasm"] as string);
        response.end(corruptWasm);
        return;
      }
    }
    if (url === `/${BASIS_TRANSCODER.glueUrl}` && shortGlue !== null) {
      response.setHeader("Content-Type", MIME[".js"] as string);
      response.end(shortGlue);
      return;
    }
    if (url === "/basis-check.html") {
      response.setHeader("Content-Type", MIME[".html"] as string);
      response.end(PAGE);
      return;
    }
    if (url === "/__check/basis-check.mjs") {
      response.setHeader("Content-Type", MIME[".mjs"] as string);
      response.end(moduleFor(sabotage));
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
    const candidate = resolve(dist, decodeURIComponent(url.slice(1)));
    if (!candidate.startsWith(dist) || !existsSync(candidate) || !statSync(candidate).isFile()) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    serveFile(candidate, response);
  });
  server.listen(port, "127.0.0.1");
  return server;
};

/** Fetches a path from the check's own server, so the bytes are the ones the app would receive. */
const fetchBytes = (path: string, port: number): Promise<Buffer> =>
  new Promise((resolvePromise, reject) => {
    const call = httpRequest({ host: "127.0.0.1", port, path, method: "GET" }, (response) => {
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

interface DecodedReport {
  ok: boolean;
  stage: string;
  error?: string;
  width?: number;
  height?: number;
  format?: number;
  levels?: number;
  levelBytes?: number[];
  level0Bytes?: number;
  level0?: { hash: number; distinct: number; nonZero: number } | null;
}

export interface BasisCheckResult {
  readonly glueBytes: number;
  readonly wasmBytes: number;
  readonly width: number;
  readonly height: number;
  readonly format: number;
  readonly levels: number;
  readonly level0Bytes: number;
  readonly levelBytes: readonly number[];
  readonly level0Hash: number;
  readonly level0DistinctBytes: number;
}

export interface BasisCheckOptions {
  readonly dist?: string;
  readonly port?: number;
  readonly deadlineMs?: number;
  readonly sabotage?: SabotageMode;
  /** The expected level-0 fingerprint. The self-test moves it, to prove the content assertion fires. */
  readonly expectLevel0Hash?: number;
}

export const checkBasisTranscoder = async (options: BasisCheckOptions = {}): Promise<BasisCheckResult> => {
  const dist = options.dist ?? DIST;
  const port = options.port ?? PORT;
  const deadlineMs = options.deadlineMs ?? DECODE_TIMEOUT_MS;
  const sabotage = options.sabotage ?? "none";
  const expectLevel0Hash = options.expectLevel0Hash ?? LEVEL0_HASH;

  if (!existsSync(FIXTURE)) throw new Error(`the KTX2 fixture is missing: ${FIXTURE}`);
  if (!existsSync(ENGINE)) throw new Error(`playcanvas is not installed: ${ENGINE}`);
  for (const url of [BASIS_TRANSCODER.glueUrl, BASIS_TRANSCODER.wasmUrl]) {
    const file = resolve(dist, url);
    if (!existsSync(file)) {
      throw new Error(`${url} is not in the bundle at ${dist}; run tools/build/copy-basis-transcoder.mjs before building`);
    }
  }

  const server = serve(dist, port, sabotage);
  const { browser, page, consoleErrors } = await launch({ width: 320, height: 240 });
  try {
    // 1 and 2: the bytes the app would fetch, not the bytes on disk.
    const glue = await fetchBytes(`/${BASIS_TRANSCODER.glueUrl}`, port);
    const wasm = await fetchBytes(`/${BASIS_TRANSCODER.wasmUrl}`, port);
    if (glue.length < 10_000) throw new Error(`the glue script served is ${glue.length} bytes; that is not the transcoder`);
    if (wasm.length < 100_000) throw new Error(`the wasm module served is ${wasm.length} bytes; that is not the transcoder`);
    if (!wasm.subarray(0, 4).equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))) {
      throw new Error("the served basis_transcoder.wasm does not begin with the wasm magic; it is an error page, not a module");
    }

    // 3: a real decode, with a deadline, because a transcode whose worker never
    // started never calls back and never errors.
    await page.goto(`http://127.0.0.1:${port}/basis-check.html`, { waitUntil: "domcontentloaded" });
    let decoded: DecodedReport;
    try {
      const handle = await page.waitForFunction(
        () => (globalThis as { __ECHO_BASIS_CHECK__?: unknown }).__ECHO_BASIS_CHECK__ ?? null,
        undefined,
        { timeout: deadlineMs },
      );
      decoded = (await handle.jsonValue()) as DecodedReport;
    } catch {
      throw new Error(
        `the KTX2 was not decoded within ${String(deadlineMs)} ms. This is what a transcoder that never started looks like: ` +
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
    const levelBytes = decoded.levelBytes ?? [];
    if ((decoded.level0Bytes ?? 0) === 0) throw new Error("the texture was created with no level-0 data");
    if (levelBytes.length !== decoded.levels) {
      throw new Error(`the texture reports ${String(decoded.levels)} levels but ${String(levelBytes.length)} of them carry bytes`);
    }
    for (let level = 1; level < levelBytes.length; level++) {
      if ((levelBytes[level] ?? 0) > (levelBytes[level - 1] ?? 0)) {
        throw new Error(`mip level ${String(level)} is ${String(levelBytes[level])} bytes, larger than level ${String(level - 1)}`);
      }
    }

    // 4: the bytes themselves. Sizes are what a stub can produce; this is what
    // it cannot.
    const level0 = decoded.level0 ?? null;
    if (level0 === null) throw new Error("the texture carries no level-0 bytes to inspect");
    if (level0.distinct < LEVEL0_MIN_DISTINCT_BYTES) {
      throw new Error(
        `level 0 holds ${String(level0.distinct)} distinct byte values; a decoded surface uses at least ` +
          `${String(LEVEL0_MIN_DISTINCT_BYTES)}. This is what a transcode that allocates and zeroes looks like`,
      );
    }
    if (level0.hash !== expectLevel0Hash) {
      throw new Error(
        `level 0 hashes to ${String(level0.hash)} (0x${level0.hash.toString(16)}); the fixture transcodes to ` +
          `${String(expectLevel0Hash)} (0x${expectLevel0Hash.toString(16)}). The pixels are not the pixels this check was measured on: ` +
          `if the fixture or the transcoder version changed on purpose, re-measure and update LEVEL0_HASH`,
      );
    }

    return {
      glueBytes: glue.length,
      wasmBytes: wasm.length,
      width: decoded.width,
      height: decoded.height,
      format: decoded.format ?? -1,
      levels: decoded.levels,
      level0Bytes: decoded.level0Bytes ?? 0,
      levelBytes,
      level0Hash: level0.hash,
      level0DistinctBytes: level0.distinct,
    };
  } finally {
    await browser.close();
    server.close();
  }
};

/**
 * The negative controls. Each one breaks the transcoder a different way and
 * states the failure it must produce; a control that passes is the check
 * admitting it cannot see that break.
 */
interface SelfTestCase {
  /** What the row is called in the report. */
  readonly mode: string;
  /** How the transcoder is broken for this row, when it is broken through the served files or the page. */
  readonly sabotage?: SabotageMode;
  /** A bundle that carries the glue and no wasm, built in a temp directory. */
  readonly absentFile?: boolean;
  /** A wrong fingerprint, to prove the content assertion is live and not a comment. */
  readonly expectLevel0Hash?: number;
  readonly expect: string;
  readonly why: string;
}

const SELF_TEST_CASES: readonly SelfTestCase[] = [
  { mode: "absent-file", absentFile: true, expect: "is not in the bundle", why: "the bundle ships no wasm module at all" },
  { mode: "no-wasm", sabotage: "no-wasm", expect: "answered 404", why: "the wasm URL is dead, so the app is served nothing" },
  { mode: "html-wasm", sabotage: "html-wasm", expect: "does not begin with the wasm magic", why: "the wasm URL serves the app's index.html with a 200" },
  { mode: "short-glue", sabotage: "short-glue", expect: "was not decoded within", why: "the glue script is a third of itself, so the worker never starts" },
  { mode: "corrupt-wasm", sabotage: "corrupt-wasm", expect: "was not decoded within", why: "the module keeps its magic and length and its body is dead" },
  { mode: "no-init", sabotage: "no-init", expect: "Basis module not found", why: "the app never calls basisInitialize, and the engine says nothing" },
  { mode: "empty-urls", sabotage: "empty-urls", expect: "Basis module not found", why: "basisInitialize is called with no URLs and returns without a word" },
  { mode: "wrong-hash", expectLevel0Hash: LEVEL0_HASH ^ 1, expect: "level 0 hashes to", why: "the decode is real and the bytes are not the ones this check measured" },
];

/**
 * A bundle that carries the glue and no wasm: the state #268 and #269 were in.
 * Built in a temp directory rather than by deleting from the real bundle, so a
 * self-test can never damage the thing it is testing.
 */
const absentFileDist = (dist: string): string => {
  const scratch = mkdtempSync(join(tmpdir(), "echo-basis-absent-"));
  const source = resolve(dist, BASIS_TRANSCODER.glueUrl);
  if (!existsSync(source)) throw new Error(`the self-test needs a built bundle; ${source} is missing`);
  mkdirSync(join(scratch, dirname(BASIS_TRANSCODER.glueUrl)), { recursive: true });
  copyFileSync(source, resolve(scratch, BASIS_TRANSCODER.glueUrl));
  return scratch;
};

interface SelfTestRow {
  readonly mode: string;
  readonly why: string;
  readonly outcome: "failed as intended" | "PASSED - the check cannot see this break";
  readonly message: string;
}

const selfTest = async (options: BasisCheckOptions): Promise<void> => {
  const dist = options.dist ?? DIST;
  const deadlineMs = options.deadlineMs ?? SELF_TEST_DEADLINE_MS;
  const rows: SelfTestRow[] = [];
  let port = options.port ?? PORT;

  for (const testCase of SELF_TEST_CASES) {
    const runDist = testCase.absentFile === true ? absentFileDist(dist) : dist;
    const sabotage: SabotageMode = testCase.sabotage ?? "none";
    let message = "";
    let failedAsIntended = false;
    try {
      await checkBasisTranscoder({
        dist: runDist,
        port,
        deadlineMs,
        sabotage,
        ...(testCase.expectLevel0Hash === undefined ? {} : { expectLevel0Hash: testCase.expectLevel0Hash }),
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
      failedAsIntended = message.includes(testCase.expect);
    }
    rows.push({
      mode: testCase.mode,
      why: testCase.why,
      outcome: failedAsIntended ? "failed as intended" : "PASSED - the check cannot see this break",
      message,
    });
    port += 1;
  }

  // And the honest direction: with nothing broken, it must decode. A check that
  // fails everything is as useless as one that passes everything.
  let clean = "";
  let decoded = false;
  try {
    const result = await checkBasisTranscoder({ dist, port, deadlineMs, sabotage: "none" });
    clean = `${String(result.width)}x${String(result.height)}, ${String(result.levels)} levels, ${String(result.level0Bytes)} bytes in level 0`;
    decoded = true;
  } catch (error) {
    clean = error instanceof Error ? error.message : String(error);
  }

  const width = Math.max(...rows.map((row) => row.mode.length), "clean run".length);
  for (const row of rows) {
    console.log(`  ${row.mode.padEnd(width)}  ${row.outcome}  (${row.why})\n      ${row.message.split("\n")[0] ?? ""}`);
  }
  console.log(`  ${"clean run".padEnd(width)}  ${decoded ? "decoded" : "FAILED"}  ${clean}`);

  const blind = rows.filter((row) => row.outcome !== "failed as intended");
  if (blind.length > 0 || !decoded) {
    throw new Error(
      `${String(blind.length)} of ${String(rows.length)} negative controls did not fail` +
        `${decoded ? "" : ", and the clean run did not decode"}: ${blind.map((row) => row.mode).join(", ") || "clean run"}`,
    );
  }
  console.log(`basis transcoder check: ${String(rows.length)} negative controls failed as intended, and the real fixture still decodes`);
};

const main = async (): Promise<void> => {
  const dist = resolve(REPO_ROOT, argument("dist", "apps/desktop/dist"));
  const deadlineArgument = argument("deadline-ms", "");
  const deadlineMs = deadlineArgument === "" ? undefined : Number(deadlineArgument);
  if (deadlineMs !== undefined && (!Number.isFinite(deadlineMs) || deadlineMs <= 0)) {
    fail(`--deadline-ms ${deadlineArgument} is not a positive number of milliseconds`);
  }

  // exactOptionalPropertyTypes: an explicit `undefined` is not the same as an
  // absent key, and the default deadline lives in one place.
  const timed = deadlineMs === undefined ? {} : { deadlineMs };

  if (process.argv.includes("--self-test")) {
    await selfTest({ dist, port: PORT, ...timed });
    return;
  }

  const sabotage = parseSabotage(argument("sabotage", "none"));
  const result = await checkBasisTranscoder({ dist, sabotage, ...timed });
  console.log(JSON.stringify(result, null, 2));
  console.log(
    `basis transcoder check: the KTX2 decoded to a ${String(result.width)}x${String(result.height)} texture, ` +
      `${String(result.levels)} levels, ${String(result.level0Bytes)} bytes in level 0, format ${String(result.format)}, ` +
      `level 0 hash 0x${result.level0Hash.toString(16)} over ${String(result.level0DistinctBytes)} distinct byte values` +
      `${sabotage === "none" ? "" : ` (sabotage: ${sabotage})`}`,
  );
};

// Only run when invoked directly: check-desktop-bundle imports this and would
// otherwise start a second server and a second browser.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => fail(String(error)));
}

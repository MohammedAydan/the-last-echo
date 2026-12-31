/**
 * Cost harness: what one frame actually costs, frame by frame.
 *
 * The runtime records a FrameCost per frame into window.__ECHO_COST_LOG__ (see
 * packages/game-runtime/src/bench/cost.ts). This reads that ring out and writes
 * it to reports/, so a change to LOD, streaming, shadows or textures can be
 * argued with a number instead of a hunch.
 *
 * Run: pnpm cost [-- --frames 60] [-- --out reports/cost.jsonl]
 *
 * Every run here is software-rendered unless ECHO_CHROME_PATH points at a
 * browser with a real GPU, and the summary says which. A SwiftShader frame time
 * is not a hardware measurement.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolve } from "node:path";
import { BOOT_TIMEOUT_MS, launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR, REPO_ROOT } from "./paths.js";

/**
 * What every row carries about where it came from.
 *
 * A cost file without a base is the same trap as a frame pair without one: it
 * looks like a measurement of the current tree and it is a measurement of
 * whichever tree was checked out when someone ran it.
 *
 * `dirty` counts modified **tracked** files only. A production build writes
 * output that is not tracked, so `git status --porcelain` is non-empty on every
 * CI run and a flag computed from it is always true, which is a check that
 * cannot fail. Untracked output is not dirt; a modified tracked file is.
 */
interface Stamp {
  readonly base: string;
  readonly dirty: boolean;
  /** How many tracked files differ from the base, so the flag can be argued with. */
  readonly dirtyFiles: number;
  readonly capturedAt: string;
  /**
   * The far ground's triangle count as the registry declares it, next to what
   * the frame actually drew. The two are different claims - what the asset is
   * against what was drawn - and when the far ground is re-meshed the first
   * changes before the second does, so a run either side of that change is
   * identifiable from the row alone.
   */
  readonly farGroundTriangles: number | null;
}

interface FrameCost {
  readonly frame: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number;
  readonly drawCallsForward: number;
  readonly drawCallsShadow: number;
  readonly primitives: number;
  readonly textureBytes: number;
  readonly residentAssetBytes: number;
  readonly tiers: Readonly<Record<string, number>> | null;
  /** Which pose the frame was drawn from: `spawn`, `edge`, or `unknown`. */
  readonly camera?: string;
  /** Which form the merged sandbag row was drawn in. */
  readonly rowMerge?: { state: string; segments: number; pieces: number };
}

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const frames = Number(argument("frames", "30"));
/**
 * Where the per-frame log goes.
 *
 * Resolved from the repository root, because that is what the usage line above
 * says: `--out reports/cost.jsonl`. It used to be resolved against `reports/`,
 * so the documented call wrote `reports/reports/cost.jsonl`, failed with ENOENT,
 * and - behind a `continue-on-error` step that uploaded whatever was on disk -
 * put the committed file back as if it were this run's measurement. Three
 * branches produced byte-identical "measurements" that way.
 */
const outPath = resolve(REPO_ROOT, argument("out", "reports/cost.jsonl"));

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const mb = (bytes: number): number => Math.round((bytes / (1024 * 1024)) * 10) / 10;

const git = (args: readonly string[]): string => {
  try {
    return execFileSync("git", [...args], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
};

const farGroundTriangles = (): number | null => {
  try {
    const registry = JSON.parse(readFileSync(join(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as {
      assets?: readonly { assetId?: string; triangles?: number }[];
    };
    const entry = registry.assets?.find((asset) => asset.assetId === "env.terrain.plateau");
    return typeof entry?.triangles === "number" ? entry.triangles : null;
  } catch {
    return null;
  }
};

const main = async (): Promise<void> => {
  // Stamped once, before the browser starts: every row in this file is one run
  // of one tree, and the file has to say which.
  const dirtyFiles = git(["status", "--porcelain", "--untracked-files=no"]).split("\n").filter((line) => line.length > 0).length;
  const stamp: Stamp = {
    base: git(["rev-parse", "HEAD"]),
    dirty: dirtyFiles > 0,
    dirtyFiles,
    capturedAt: new Date().toISOString(),
    farGroundTriangles: farGroundTriangles(),
  };
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    // A frame budget has to hold from the view that sees the whole site, so
    // `--camera edge` poses the camera and takes the player runtime out of the
    // way, since it owns the camera and would overwrite the pose.
    const cameraArg = process.argv.indexOf("--camera");
    const camera = cameraArg >= 0 ? process.argv[cameraArg + 1] : undefined;
    const rowArg = process.argv.indexOf("--row");
    const row = rowArg >= 0 ? process.argv[rowArg + 1] : undefined;
    const rowQuery = row === undefined ? "" : `&row=${encodeURIComponent(row)}`;
    const query = camera === undefined ? `?capture=1${rowQuery}` : `?capture=1&player=off&camera=${encodeURIComponent(camera)}${rowQuery}`;
    await page.goto(`${DEFAULT_URL}${query}`, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    console.log(`boot to ready: ${bootMs} ms`);
    // A probe frame first: the frame after a long load carries the load in its
    // frame time and would poison the mean.
    await page.waitForFunction((target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target, 3, { timeout: BOOT_TIMEOUT_MS });
    const startFrame = await page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0);
    await page.waitForFunction(
      (target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target,
      startFrame + frames,
      { timeout: BOOT_TIMEOUT_MS * 2 },
    );

    const log = (await page.evaluate(() => {
      const scope = window as unknown as { __ECHO_COST_LOG__?: FrameCost[] };
      return scope.__ECHO_COST_LOG__ ?? [];
    })) as FrameCost[];
    const renderer = (await page.evaluate(() => {
      const canvas = document.getElementById("echo-canvas");
      const gl = canvas instanceof HTMLCanvasElement ? (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) : null;
      if (gl === null) return "unknown";
      const extension = gl.getExtension("WEBGL_debug_renderer_info");
      return extension === null
        ? String(gl.getParameter(gl.RENDERER))
        : String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL));
    })) as string;
    const software = /swiftshader|llvmpipe|softpipe|software/i.test(renderer);

    const measured = log.filter((entry) => entry.frame > startFrame);
    const summary = {
      frames: measured.length,
      renderer,
      hardwareGpu: !software,
      frameTimeMs: { mean: Math.round(mean(measured.map((entry) => entry.frameTimeMs)) * 10) / 10, median: median(measured.map((entry) => entry.frameTimeMs)) },
      drawCalls: {
        mean: Math.round(mean(measured.map((entry) => entry.drawCalls))),
        forward: Math.round(mean(measured.map((entry) => entry.drawCallsForward))),
        shadow: Math.round(mean(measured.map((entry) => entry.drawCallsShadow))),
      },
      primitives: Math.round(mean(measured.map((entry) => entry.primitives))),
      textureMB: mb(mean(measured.map((entry) => entry.textureBytes))),
      residentAssetMB: mb(mean(measured.map((entry) => entry.residentAssetBytes))),
      tiers: measured.at(-1)?.tiers ?? {},
      // Which pose this file is a measurement of, so two runs are never diffed
      // as if they were the same view. `unknown` means the scene published none.
      camera: measured.at(-1)?.camera ?? "unknown",
      rowMerge: measured.at(-1)?.rowMerge ?? null,
      base: stamp.base,
      dirty: stamp.dirty,
      dirtyFiles: stamp.dirtyFiles,
      capturedAt: stamp.capturedAt,
      farGroundTriangles: stamp.farGroundTriangles,
      // Forward and shadow separately, not just the total: a caster that arrives
      // through a tier node shows up here and nowhere else in a single number.
      passes: {
        forward: Math.round(mean(measured.map((entry) => entry.drawCallsForward))),
        shadow: Math.round(mean(measured.map((entry) => entry.drawCallsShadow))),
      },
      consoleErrors,
    };

    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${measured.map((entry) => JSON.stringify({ ...stamp, ...entry })).join("\n")}\n`, "utf8");
    console.log(JSON.stringify(summary, null, 2));
    console.log(`per-frame log: ${outPath}`);
    if (software) console.log("software renderer: these frame times say nothing about a real GPU");
    await page.screenshot({ path: `${REPORTS_DIR}/cost.png` });
    console.log(`screenshot: ${REPORTS_DIR}/cost.png`);
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();

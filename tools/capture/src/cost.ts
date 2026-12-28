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
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface FrameCost {
  readonly frame: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number;
  readonly drawCallsForward: number;
  readonly drawCallsShadow: number;
  readonly primitives: number;
  readonly textureBytes: number;
  readonly residentAssetBytes: number;
  readonly tiers: Readonly<Record<string, number>>;
}

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const frames = Number(argument("frames", "30"));
const outPath = resolve(REPORTS_DIR, argument("out", "cost.jsonl"));

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const mb = (bytes: number): number => Math.round((bytes / (1024 * 1024)) * 10) / 10;

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => {
        const status = window.__ECHO_APP__;
        return status !== undefined && (status.state === "ready" || status.state === "error");
      },
      undefined,
      { timeout: 90_000 },
    );
    // A probe frame first: the frame after a long load carries the load in its
    // frame time and would poison the mean.
    await page.waitForFunction((target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target, 3, { timeout: 90_000 });
    const startFrame = await page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0);
    await page.waitForFunction(
      (target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target,
      startFrame + frames,
      { timeout: 180_000 },
    );

    // The frame that goes with the numbers: a report without the picture is
    // half a report, and a draw-call count that dropped by flattening the scene
    // is not an improvement.
    const shotPath = resolve(REPORTS_DIR, argument("shot", "cost.png"));
    await page.screenshot({ path: shotPath });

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
      consoleErrors,
    };

    writeFileSync(outPath, `${measured.map((entry) => JSON.stringify(entry)).join("\n")}\n`, "utf8");
    console.log(JSON.stringify(summary, null, 2));
    console.log(`per-frame log: ${outPath}`);
    console.log(`screenshot: ${shotPath}`);
    if (software) console.log("software renderer: these frame times say nothing about a real GPU");
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();

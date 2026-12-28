/**
 * Benchmark runner: drives the runtime for a fixed window, then writes a
 * BenchmarkReport to reports/.
 *
 * The report records the renderer it ran on. A capture that ran on a software
 * rasteriser is saved and marked `qualifiesAsTargetBenchmark: false`; it is
 * never presented as a performance result for the GTX 1650 target.
 *
 * Run: pnpm bench [-- --duration-ms 600000 --strict]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BenchmarkReport } from "@echo/shared-contracts";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

const url = argument("url", DEFAULT_URL);
const durationMs = Number(argument("duration-ms", "600000"));
const warmupMs = Number(argument("warmup-ms", "2000"));
const strict = hasFlag("strict");
const headed = hasFlag("headed");

const main = async (): Promise<void> => {
  if (!Number.isFinite(durationMs) || durationMs < 5000) {
    throw new Error("--duration-ms must be at least 5000");
  }
  mkdirSync(REPORTS_DIR, { recursive: true });

  const server = url === DEFAULT_URL ? await startPreviewServer(url) : null;
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720, headed });

  try {
    const target = url.includes("?") ? `${url}&capture=1` : `${url}?capture=1`;
    await page.goto(target, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });

    console.log(
      `capturing ${(durationMs / 1000).toFixed(0)}s (warm-up ${(warmupMs / 1000).toFixed(0)}s) at 1280x720…`,
    );

    const report = (await page.evaluate(
      async (options) => {
        const bench = window.__ECHO_BENCH__;
        if (bench === undefined) throw new Error("__ECHO_BENCH__ is missing; is this a runtime build?");
        return await bench.run(options);
      },
      { durationMs, warmupMs },
    )) as BenchmarkReport;

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outPath = resolve(REPORTS_DIR, argument("out", `benchmark-${stamp}.json`));
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

    const fps = (value: number): string => value.toFixed(1);
    console.log("");
    console.log(`level            ${report.levelId} (${report.entityCount} entities)`);
    console.log(`window           ${(report.durationMs / 1000).toFixed(1)}s, ${report.frames.sampleCount} frames`);
    console.log(`average FPS      ${fps(report.frames.avgFps)}`);
    console.log(`1% low           ${fps(report.frames.low1PercentFps)}`);
    console.log(`frame time       p50 ${report.frames.p50FrameMs.toFixed(2)} ms · p95 ${report.frames.p95FrameMs.toFixed(2)} ms · p99 ${report.frames.p99FrameMs.toFixed(2)} ms · max ${report.frames.maxFrameMs.toFixed(2)} ms`);
    console.log(
      `memory           ${report.memory === null ? "unavailable (no performance.memory)" : `${(report.memory.jsHeapUsedBytesEnd / 1048576).toFixed(1)} MB JS heap, growth ${(report.memory.jsHeapGrowthBytes / 1048576).toFixed(1)} MB`}`,
    );
    console.log(`renderer         ${report.environment.glRenderer}`);
    console.log(`qualifies        ${report.qualification.qualifiesAsTargetBenchmark ? "yes" : "no"}`);
    for (const reason of report.qualification.reasons) console.log(`  - ${reason}`);
    if (report.qualification.qualifiesAsTargetBenchmark) {
      console.log("VRAM and GPU frame time are not visible to a web page; capture them with PresentMon on Windows.");
    } else {
      console.log("");
      console.log("This capture is a harness check, not a performance result. Do not quote these numbers.");
    }
    console.log(`report           ${outPath}`);
    if (consoleErrors.length > 0) console.log(`console errors   ${consoleErrors.join(" | ")}`);

    if (strict && !report.qualification.qualifiesAsTargetBenchmark) process.exitCode = 2;
  } finally {
    await browser.close();
    server?.stop();
  }
};

await main();

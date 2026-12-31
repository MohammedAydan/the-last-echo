/**
 * Benchmark runner for the Babylon comparison scene.
 *
 * Same contract, same report shape, same browser, same window as `pnpm bench`.
 * The only difference is the engine under the page, so two reports sit side by
 * side and the engine gate in the plan is a comparison rather than an opinion.
 *
 * Run: pnpm bench:babylon [-- --duration-ms 600000 --strict]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import type { BenchmarkReport } from "@echo/shared-contracts";
import { launch } from "./browser.js";
import { REPORTS_DIR, REPO_ROOT } from "./paths.js";

const PORT = Number(process.env["ECHO_BABYLON_PORT"] ?? 4174);
const URL_BASE = `http://127.0.0.1:${PORT}/`;

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

const waitForUrl = async (url: string, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { method: "GET" });
      if (response.ok) return true;
    } catch {
      // not listening yet
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  return false;
};

const startPreview = async (): Promise<ChildProcess> => {
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const child = spawn(command, ["--filter", "@echo/babylon-scene", "preview", "--port", String(PORT)], {
    cwd: REPO_ROOT,
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  if (!(await waitForUrl(URL_BASE, 30_000))) {
    child.kill();
    throw new Error(`the Babylon preview server did not answer at ${URL_BASE} within 30s`);
  }
  return child;
};

const durationMs = Number(argument("duration-ms", "600000"));
const warmupMs = Number(argument("warmup-ms", "2000"));
const strict = hasFlag("strict");
const headed = hasFlag("headed");

const main = async (): Promise<void> => {
  if (!Number.isFinite(durationMs) || durationMs < 5000) {
    throw new Error("--duration-ms must be at least 5000");
  }
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreview();
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720, headed });

  try {
    await page.goto(URL_BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 60_000 });

    console.log(`capturing ${(durationMs / 1000).toFixed(0)}s (warm-up ${(warmupMs / 1000).toFixed(0)}s) at 1280x720, Babylon…`);

    const report = (await page.evaluate(
      async (options) => {
        const bench = window.__ECHO_BENCH__;
        if (bench === undefined) throw new Error("__ECHO_BENCH__ is missing; is this the comparison scene?");
        return await bench.run(options);
      },
      { durationMs, warmupMs },
    )) as BenchmarkReport;

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outPath = resolve(REPORTS_DIR, argument("out", `benchmark-babylon-${stamp}.json`));
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

    const fps = (value: number): string => value.toFixed(1);
    console.log("");
    console.log(`engine           babylon (comparison scene)`);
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
    if (!report.qualification.qualifiesAsTargetBenchmark) {
      console.log("");
      console.log("This capture is a harness check, not a performance result. Do not quote these numbers.");
    }
    console.log(`report           ${outPath}`);
    if (consoleErrors.length > 0) console.log(`console errors   ${consoleErrors.join(" | ")}`);
    if (strict && !report.qualification.qualifiesAsTargetBenchmark) process.exitCode = 2;
  } finally {
    await browser.close();
    server.kill();
  }
};

await main();

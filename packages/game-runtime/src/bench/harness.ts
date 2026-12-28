/**
 * In-page benchmark API. The capture tool (tools/capture) drives this through
 * Chrome DevTools Protocol; a person can drive it from the console.
 *
 *   await window.__ECHO_BENCH__.run({ durationMs: 600000 })
 */
import type { Application } from "playcanvas";
import type { BenchmarkReport } from "@echo/shared-contracts";
import { FrameSampler, captureEnvironment } from "./collector.js";

export interface BenchRunOptions {
  /** Measured window, default 10 minutes (plan section 13.3). */
  readonly durationMs?: number;
  /** Frames discarded before measurement, default 2000 ms. */
  readonly warmupMs?: number;
}

export interface BenchApi {
  run(options?: BenchRunOptions): Promise<BenchmarkReport>;
  start(options?: BenchRunOptions): void;
  stop(): BenchmarkReport | null;
  status(): "idle" | "running" | "done";
  result(): BenchmarkReport | null;
}

export const DEFAULT_BENCH_DURATION_MS = 600_000;

export interface BenchTarget {
  readonly app: Application;
  readonly canvas: HTMLCanvasElement;
  readonly levelId: string;
  readonly entityCount: number;
}

export const installBenchApi = (target: BenchTarget): BenchApi => {
  let sampler: FrameSampler | null = null;
  let report: BenchmarkReport | null = null;
  let state: "idle" | "running" | "done" = "idle";
  let stopTimer: number | null = null;

  const finish = (): BenchmarkReport | null => {
    if (sampler === null || state !== "running") return report;
    sampler.stop();
    state = "done";
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
    report = sampler.buildReport(captureEnvironment(target.app, target.canvas), {
      levelId: target.levelId,
      entityCount: target.entityCount,
      durationMs: sampler.durationMs,
    });
    window.__ECHO_BENCH_RESULT__ = report;
    window.dispatchEvent(new CustomEvent<BenchmarkReport>("echo:bench:done", { detail: report }));
    return report;
  };

  const api: BenchApi = {
    start: (options = {}) => {
      if (state === "running") throw new Error("benchmark already running");
      report = null;
      state = "running";
      sampler = new FrameSampler(options.warmupMs ?? 2000);
      sampler.start();
      const duration = options.durationMs ?? DEFAULT_BENCH_DURATION_MS;
      stopTimer = window.setTimeout(() => {
        finish();
      }, duration + (options.warmupMs ?? 2000));
    },
    stop: () => finish(),
    status: () => state,
    result: () => report,
    run: (options = {}) =>
      new Promise<BenchmarkReport>((resolve) => {
        const duration = options.durationMs ?? DEFAULT_BENCH_DURATION_MS;
        const warmup = options.warmupMs ?? 2000;
        const onDone = (event: Event): void => {
          window.removeEventListener("echo:bench:done", onDone);
          resolve((event as CustomEvent<BenchmarkReport>).detail);
        };
        window.addEventListener("echo:bench:done", onDone);
        api.start({ durationMs: duration, warmupMs: warmup });
      }),
  };

  window.__ECHO_BENCH__ = api;
  return api;
};

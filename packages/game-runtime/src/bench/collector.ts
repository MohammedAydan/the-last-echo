/**
 * Frame-time sampler.
 *
 * Records one delta per animation frame, drops the warm-up window, and reports
 * average FPS, the 1% low, and frame-time percentiles. No allocation happens
 * per frame: the buffer grows geometrically and statistics run on stop.
 */
import type { Application } from "playcanvas";
import type { BenchmarkReport, FrameStats, MemoryStats, RenderEnvironment } from "@echo/shared-contracts";
import { BENCHMARK_SCHEMA_VERSION } from "@echo/shared-contracts";

const SOFTWARE_RENDERER_PATTERNS: readonly RegExp[] = [
  /swiftshader/i,
  /llvmpipe/i,
  /softpipe/i,
  /software/i,
  /basic render/i,
];

interface HeapInfo {
  readonly usedJSHeapSize: number;
}

const readHeap = (): number | null => {
  const memory = (performance as Performance & { memory?: HeapInfo }).memory;
  return typeof memory?.usedJSHeapSize === "number" ? memory.usedJSHeapSize : null;
};

export const detectSoftwareRenderer = (renderer: string): string | null => {
  const match = SOFTWARE_RENDERER_PATTERNS.find((pattern) => pattern.test(renderer));
  return match === undefined ? null : match.source;
};

export const captureEnvironment = (app: Application, canvas: HTMLCanvasElement): RenderEnvironment => {
  const device = app.graphicsDevice as unknown as {
    gl?: WebGL2RenderingContext | WebGLRenderingContext;
    webgl2?: boolean;
  };
  const gl = device.gl;
  let vendor = "unavailable";
  let renderer = "unavailable";
  if (gl !== undefined) {
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info") as
      | { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number }
      | null;
    if (debugInfo !== null) {
      vendor = String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL));
      renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL));
    } else {
      vendor = String(gl.getParameter(gl.VENDOR));
      renderer = String(gl.getParameter(gl.RENDERER));
    }
  }
  const software = detectSoftwareRenderer(renderer) ?? detectSoftwareRenderer(vendor);
  return {
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    devicePixelRatio: window.devicePixelRatio,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    webglVersion: device.webgl2 === true ? "webgl2" : "webgl1",
    glVendor: vendor,
    glRenderer: renderer,
    hardwareGpu: software === null,
    softwareRenderer: software,
  };
};

export class FrameSampler {
  private deltas = new Float64Array(4096);
  private count = 0;
  private rafId: number | null = null;
  private lastFrameTime = 0;
  private startedAt = 0;
  private stoppedAt = 0;
  private heapStart: number | null = null;
  private heapEnd: number | null = null;

  constructor(private readonly warmupMs: number = 2000) {}

  get running(): boolean {
    return this.rafId !== null;
  }

  get sampleCount(): number {
    return this.count;
  }

  /** Measured window, warm-up excluded. */
  get durationMs(): number {
    const end = this.stoppedAt > 0 ? this.stoppedAt : performance.now();
    return Math.max(0, end - this.startedAt - this.warmupMs);
  }

  start(): void {
    if (this.rafId !== null) throw new Error("FrameSampler is already running");
    this.count = 0;
    this.stoppedAt = 0;
    this.startedAt = performance.now();
    this.lastFrameTime = this.startedAt;
    this.heapStart = readHeap();
    this.heapEnd = null;

    const tick = (now: number): void => {
      const delta = now - this.lastFrameTime;
      this.lastFrameTime = now;
      if (now - this.startedAt >= this.warmupMs) this.push(delta);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stoppedAt = performance.now();
    this.heapEnd = readHeap();
  }

  private push(delta: number): void {
    if (this.count === this.deltas.length) {
      const grown = new Float64Array(this.deltas.length * 2);
      grown.set(this.deltas);
      this.deltas = grown;
    }
    this.deltas[this.count] = delta;
    this.count += 1;
  }

  frameStats(): FrameStats {
    if (this.count === 0) {
      return {
        sampleCount: 0,
        avgFps: 0,
        low1PercentFps: 0,
        p50FrameMs: 0,
        p95FrameMs: 0,
        p99FrameMs: 0,
        maxFrameMs: 0,
        minFrameMs: 0,
      };
    }
    const view = this.deltas.subarray(0, this.count);
    let sum = 0;
    for (let index = 0; index < view.length; index += 1) sum += view[index] as number;
    const mean = sum / view.length;

    const sorted = Float64Array.from(view).sort();
    const percentile = (quantile: number): number => {
      const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(quantile * sorted.length) - 1));
      return sorted[rank] as number;
    };

    const slowestCount = Math.max(1, Math.ceil(sorted.length * 0.01));
    let slowSum = 0;
    for (let index = sorted.length - slowestCount; index < sorted.length; index += 1) {
      slowSum += sorted[index] as number;
    }
    const slowMean = slowSum / slowestCount;

    return {
      sampleCount: this.count,
      avgFps: mean > 0 ? 1000 / mean : 0,
      low1PercentFps: slowMean > 0 ? 1000 / slowMean : 0,
      p50FrameMs: percentile(0.5),
      p95FrameMs: percentile(0.95),
      p99FrameMs: percentile(0.99),
      maxFrameMs: sorted[sorted.length - 1] as number,
      minFrameMs: sorted[0] as number,
    };
  }

  memoryStats(): MemoryStats | null {
    if (this.heapStart === null || this.heapEnd === null) return null;
    return {
      jsHeapUsedBytesStart: this.heapStart,
      jsHeapUsedBytesEnd: this.heapEnd,
      jsHeapGrowthBytes: this.heapEnd - this.heapStart,
    };
  }

  buildReport(
    environment: RenderEnvironment,
    meta: { readonly levelId: string; readonly entityCount: number; readonly durationMs: number },
  ): BenchmarkReport {
    const reasons: string[] = [];
    if (!environment.hardwareGpu) {
      reasons.push(`software renderer in use (${environment.softwareRenderer ?? "unknown"}); frame times do not represent GPU hardware`);
    }
    if (environment.webglVersion !== "webgl2") {
      reasons.push("WebGL2 is unavailable; the plan's rendering baseline is WebGL2");
    }
    return {
      schemaVersion: BENCHMARK_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      durationMs: meta.durationMs,
      warmupMs: this.warmupMs,
      levelId: meta.levelId,
      entityCount: meta.entityCount,
      frames: this.frameStats(),
      memory: this.memoryStats(),
      environment,
      qualification: { qualifiesAsTargetBenchmark: reasons.length === 0, reasons },
    };
  }
}

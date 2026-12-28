/**
 * Benchmark report contract: the only shape a frame-rate measurement may take.
 *
 * A report always says which hardware produced it. A capture on software
 * rendering (SwiftShader, llvmpipe) is recorded but never qualifies as a target
 * benchmark; see tools/capture/src/run.ts.
 */
export const BENCHMARK_SCHEMA_VERSION = 1 as const;

export interface FrameStats {
  readonly sampleCount: number;
  readonly avgFps: number;
  /** Average FPS of the slowest 1% of frames (a stutter measure, not a minimum). */
  readonly low1PercentFps: number;
  readonly p50FrameMs: number;
  readonly p95FrameMs: number;
  readonly p99FrameMs: number;
  readonly maxFrameMs: number;
  readonly minFrameMs: number;
}

export interface MemoryStats {
  /** Chrome-only JS heap figures; VRAM is not visible from a web page. */
  readonly jsHeapUsedBytesStart: number;
  readonly jsHeapUsedBytesEnd: number;
  readonly jsHeapGrowthBytes: number;
}

export interface RenderEnvironment {
  readonly userAgent: string;
  readonly hardwareConcurrency: number;
  readonly devicePixelRatio: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly webglVersion: string;
  readonly glVendor: string;
  readonly glRenderer: string;
  /** False when the GL renderer string names a software rasteriser. */
  readonly hardwareGpu: boolean;
  readonly softwareRenderer: string | null;
}

export interface BenchmarkReport {
  readonly schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly durationMs: number;
  readonly warmupMs: number;
  readonly levelId: string;
  readonly entityCount: number;
  readonly frames: FrameStats;
  readonly memory: MemoryStats | null;
  readonly environment: RenderEnvironment;
  readonly qualification: {
    readonly qualifiesAsTargetBenchmark: boolean;
    readonly reasons: readonly string[];
  };
}

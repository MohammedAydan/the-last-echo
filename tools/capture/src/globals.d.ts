/**
 * In-page globals written by the runtime (packages/game-runtime/src/boot.ts and
 * bench/harness.ts) and read from page.evaluate().
 */
interface EchoAppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly { readonly path: string; readonly code: string; readonly message: string }[];
}

interface EchoBenchApi {
  run(options?: { durationMs?: number; warmupMs?: number }): Promise<unknown>;
  status(): "idle" | "running" | "done";
  result(): unknown;
}

declare global {
  interface Window {
    __ECHO_APP__?: EchoAppStatus;
    __ECHO_BENCH__?: EchoBenchApi;
    __ECHO_BENCH_RESULT__?: unknown;
  }
}

export {};

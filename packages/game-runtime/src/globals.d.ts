import type { BenchmarkReport } from "@echo/shared-contracts";
import type { AppStatus } from "./boot.js";
import type { BenchApi } from "./bench/harness.js";

declare global {
  interface Window {
    __ECHO_APP__?: AppStatus;
    __ECHO_BENCH__?: BenchApi;
    __ECHO_BENCH_RESULT__?: BenchmarkReport;
  }
}

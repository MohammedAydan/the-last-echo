import type { BenchmarkReport } from "@echo/shared-contracts";
import type { AppStatus } from "./boot.js";
import type { BenchApi } from "./bench/harness.js";

interface EchoPlayerApi {
  setView(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  snapshot(): {
    position: readonly [number, number, number];
    eye: readonly [number, number, number];
    yaw: number;
    pitch: number;
    stance: "stand" | "crouch";
    speed: number;
    onGround: boolean;
  };
  prompt(): { ar: string; en: string; interactionId: string } | null;
}

declare global {
  interface Window {
    __ECHO_APP__?: AppStatus;
    __ECHO_BENCH__?: BenchApi;
    __ECHO_BENCH_RESULT__?: BenchmarkReport;
    __ECHO_PLAYER__?: EchoPlayerApi;
  }
}

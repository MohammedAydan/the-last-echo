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

interface EchoThreatApi {
  snapshot(): { state: string; awareness: number; target: readonly [number, number, number] | null; warning: boolean };
  hearNoise(kind: string, intensity: number, position: readonly [number, number, number], decoy?: boolean): void;
}

interface EchoPlayerSnapshot {
  readonly position: readonly [number, number, number];
  readonly eye: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly stance: "stand" | "crouch";
  readonly speed: number;
  readonly onGround: boolean;
}

interface EchoInteractionApi {
  state(): Record<string, number | boolean | string | null>;
  prompt(): { interactionId: string; ar: string; en: string } | null;
  interact(): Promise<{ interactionId: string; events: readonly unknown[] } | null>;
}

interface EchoPlayerApi {
  setView(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  snapshot(): EchoPlayerSnapshot;
  prompt(): { ar: string; en: string; interactionId: string } | null;
}

declare global {
  interface Window {
    __ECHO_APP__?: EchoAppStatus;
    __ECHO_BENCH__?: EchoBenchApi;
    __ECHO_BENCH_RESULT__?: unknown;
    __ECHO_PLAYER__?: EchoPlayerApi;
    __ECHO_INTERACTION__?: EchoInteractionApi;
    __ECHO_THREAT__?: EchoThreatApi;
  }
}

export {};

import type { BenchmarkReport } from "@echo/shared-contracts";
import type { AppStatus } from "./boot.js";
import type { BenchApi } from "./bench/harness.js";
import type { AudioRuntime } from "./audio-runtime.js";
import type { StoryEvent } from "@echo/shared-contracts";

interface EchoPlayerApi {
  setView(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  setViewFree?(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  setEye?(eye: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  groundAt?(x: number, z: number): number;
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

type StoryStateView = Record<"trust_salma" | "evidence_mahmoud" | "echo_responses", number> &
  Record<"helped_ziad" | "helped_hala" | "archive_kept", boolean> &
  { final_pulse: "close" | "preserve" | "open" | null };

interface EchoInteractionApi {
  state(): StoryStateView;
  prompt(): { interactionId: string; ar: string; en: string } | null;
  interact(): Promise<{ interactionId: string; events: readonly unknown[] } | null>;
}

interface EchoThreatApi {
  snapshot(): { state: string; awareness: number; target: readonly [number, number, number] | null; warning: boolean };
  hearNoise(kind: string, intensity: number, position: readonly [number, number, number], decoy?: boolean): void;
}

interface EchoSaveApi {
  save(slot: string): Promise<unknown>;
  load(slot: string): Promise<unknown>;
  list(): Promise<readonly { slot: string; savedAt: string; chapter: string }[]>;
  autosave(): Promise<unknown>;
  capture(): unknown;
  lastSavedAt(): string | null;
}

declare global {
  interface Window {
    __ECHO_APP__?: AppStatus;
    __ECHO_BENCH__?: BenchApi;
    __ECHO_BENCH_RESULT__?: BenchmarkReport;
    __ECHO_PLAYER__?: EchoPlayerApi;
    __ECHO_INTERACTION__?: EchoInteractionApi;
    __ECHO_THREAT__?: EchoThreatApi;
    __ECHO_AUDIO__?: AudioRuntime;
    __ECHO_RECORDER__?: {
      snapshot(): unknown;
      press(): void;
      release(): void;
      cycleFilter(): void;
      playAtCrosshair(): void;
      selectClip(index: number): void;
      answer(puzzleId: string, value: string): boolean;
    };
    /** The story store (phase-1/interaction). Optional: the recorder works without it. */
    __ECHO_STORY__?: { applyAll(events: readonly StoryEvent[]): readonly unknown[] };
    __ECHO_SAVE__?: EchoSaveApi;
    __ECHO_AUDIO_GATE__?: { readonly element: HTMLElement; unlocks(): number };
    __ECHO_MUSIC__?: {
      snapshot(): {
        cue: string | null;
        name: string | null;
        loop: boolean;
        reason: string;
        playing: boolean;
        night: boolean;
        bigBeats: number;
        trenchHeldSeconds: number;
        interactions: number;
      };
      nightfall(): boolean;
      bigBeat(): boolean;
    };
  }
}

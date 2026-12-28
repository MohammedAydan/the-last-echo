/**
 * The Listener's director (plan section 6.4).
 *
 * It is deliberately not a pathfinder and not a monster controller: it decides
 * how much attention the entity is paying, where it thinks the player is, and
 * whether it is allowed to appear at all. Movement between prepared points and
 * animation belong to the scene, which reads this state.
 *
 * Rules carried over from the plan and the story bible:
 *  - it never shows itself before the player has learned the recorder;
 *  - a recorded voice can pull it away, but the same trick repeated quickly
 *    loses effect;
 *  - it never kills without a warning the player could hear or see, so the
 *    director exposes `warning` before `pursuing`;
 *  - narrative safe zones always win.
 */
export type ListenerState = "dormant" | "listening" | "investigating" | "searching" | "pursuing" | "losing_interest";

export type NoiseKind = "step" | "run" | "door" | "object" | "recorder" | "voice";

export interface NoiseEvent {
  readonly kind: NoiseKind;
  /** 0..1, from the footstep noise value or the interaction that made it. */
  readonly intensity: number;
  readonly position: readonly [number, number, number];
  /** True when the sound came from a recorded voice, not the player. */
  readonly decoy?: boolean;
  readonly atSeconds: number;
}

export interface ThreatInputs {
  readonly deltaSeconds: number;
  readonly playerPosition: readonly [number, number, number];
  /** 0..1, 1 meaning a clear line. */
  readonly occlusion: number;
  readonly inSafeZone: boolean;
  /** The first encounter gate: false until the player has used the recorder. */
  readonly scriptedEncounterEnabled: boolean;
  readonly nowSeconds: number;
}

export interface ThreatSnapshot {
  readonly state: ListenerState;
  /** 0..1. Crosses 0.35 into investigating and 0.7 into pursuing. */
  readonly awareness: number;
  /** Where it believes the sound came from. */
  readonly target: readonly [number, number, number] | null;
  /** True for one update before it commits to a pursuit. */
  readonly warning: boolean;
}

const KIND_WEIGHT: Readonly<Record<NoiseKind, number>> = {
  step: 0.18,
  run: 0.42,
  door: 0.3,
  object: 0.34,
  recorder: 0.5,
  voice: 0.55,
};

export const INVESTIGATE_THRESHOLD = 0.35;
export const PURSUE_THRESHOLD = 0.7;
export const DECOY_REPEAT_WINDOW_SECONDS = 25;
export const DECOY_REPEAT_FACTOR = 0.35;

/**
 * Distance weighting needs the entity's own position, which the scene owns;
 * until the entity is placed, hearing is weighted by intensity, kind and
 * occlusion only. Recorded here so it is not silently forgotten.
 */

export class ListenerDirector {
  private state: ListenerState = "dormant";
  private awareness = 0;
  private target: readonly [number, number, number] | null = null;
  private lastDecoyAt: number | null = null;
  private warned = false;

  snapshot(): ThreatSnapshot {
    return { state: this.state, awareness: this.awareness, target: this.target, warning: this.warned };
  }

  hear(event: NoiseEvent): void {
    const weight = KIND_WEIGHT[event.kind];
    let gain = weight * event.intensity;

    if (event.decoy === true) {
      const repeated = this.lastDecoyAt !== null && event.atSeconds - this.lastDecoyAt < DECOY_REPEAT_WINDOW_SECONDS;
      if (repeated) gain *= DECOY_REPEAT_FACTOR;
      this.lastDecoyAt = event.atSeconds;
    }

    this.awareness = Math.min(1, this.awareness + gain);
    // A decoy points the entity at the recording, not at the player.
    this.target = [event.position[0], event.position[1], event.position[2]];
  }

  update(inputs: ThreatInputs): ThreatSnapshot {
    const dt = inputs.deltaSeconds;
    this.warned = false;

    if (inputs.inSafeZone) {
      this.awareness = Math.max(0, this.awareness - dt * 0.9);
      this.state = this.awareness > 0.02 ? "losing_interest" : "dormant";
      if (this.state === "dormant") this.target = null;
      return this.snapshot();
    }

    // Standing still and out of sight lets attention bleed away.
    this.awareness = Math.max(0, this.awareness - dt * (0.05 + inputs.occlusion * 0.12));

    if (!inputs.scriptedEncounterEnabled) {
      // Before the gate it may listen, but it never closes in.
      this.state = this.awareness > 0.05 ? "listening" : "dormant";
      return this.snapshot();
    }

    const previous = this.state;

    if (this.awareness >= PURSUE_THRESHOLD) {
      this.state = "pursuing";
      this.target = [inputs.playerPosition[0], inputs.playerPosition[1], inputs.playerPosition[2]];
    } else if (this.awareness >= INVESTIGATE_THRESHOLD) {
      this.state = this.target === null ? "searching" : "investigating";
    } else if (this.awareness > 0.05) {
      this.state = previous === "pursuing" ? "losing_interest" : "listening";
    } else {
      this.state = "dormant";
      this.target = null;
    }

    // One update of warning before the first pursuit, so nothing kills blind.
    if (this.state === "pursuing" && previous !== "pursuing") this.warned = true;

    return this.snapshot();
  }
}

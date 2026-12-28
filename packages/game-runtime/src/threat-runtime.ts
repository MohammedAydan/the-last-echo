/**
 * Wires the Listener director to what the game already emits: footstep events
 * carry a noise value and a position, so attention can be driven without the
 * threat code knowing anything about the player or the renderer.
 *
 * The first-encounter gate is narrative: until the player has handled the
 * recorder (evidence_mahmoud at least 1), the entity may listen but never close
 * in.
 */
import type { Application } from "playcanvas";
import { ListenerDirector, type NoiseKind, type ThreatSnapshot } from "@echo/gameplay";
import type { FootstepEvent } from "@echo/gameplay";
import type { StoryStateStore } from "@echo/narrative";

export interface ThreatRuntime {
  snapshot(): ThreatSnapshot;
  /** Feeds a noise the player did not make (a decoy, a door, a voice). */
  hearNoise(kind: NoiseKind, intensity: number, position: readonly [number, number, number], decoy?: boolean): void;
  dispose(): void;
}

export const createThreatRuntime = (options: {
  app: Application;
  story: StoryStateStore;
  playerPosition: () => readonly [number, number, number];
  occlusion?: () => number;
  inSafeZone?: () => boolean;
}): ThreatRuntime => {
  const director = new ListenerDirector();
  const startedAt = performance.now();

  const onFootstep = (step: FootstepEvent): void => {
    director.hear({
      kind: step.noise > 0.7 ? "run" : "step",
      intensity: step.noise,
      position: step.position,
      atSeconds: (performance.now() - startedAt) / 1000,
    });
  };
  options.app.on("echo:footstep", onFootstep);

  const tick = (dt: number): void => {
    director.update({
      deltaSeconds: dt,
      playerPosition: options.playerPosition(),
      occlusion: options.occlusion?.() ?? 0,
      inSafeZone: options.inSafeZone?.() ?? false,
      scriptedEncounterEnabled: options.story.current().evidence_mahmoud >= 1,
      nowSeconds: (performance.now() - startedAt) / 1000,
    });
  };
  options.app.on("update", tick);

  const api: ThreatRuntime = {
    snapshot: () => director.snapshot(),
    hearNoise: (kind, intensity, position, decoy) => {
      director.hear({
        kind,
        intensity,
        position,
        ...(decoy === undefined ? {} : { decoy }),
        atSeconds: (performance.now() - startedAt) / 1000,
      });
    },
    dispose: () => {
      options.app.off("echo:footstep", onFootstep);
      options.app.off("update", tick);
    },
  };
  window.__ECHO_THREAT__ = api;
  return api;
};

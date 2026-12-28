/**
 * The one bridge from the recorder to the threat system.
 *
 * The Listener director's kinds are fixed (step, run, door, object, recorder,
 * voice). Nothing here invents a kind; it only maps a recorder noise onto the
 * call the threat runtime exposes.
 */
import type { RecorderNoise } from "./machine.js";

export interface ThreatNoiseSink {
  hearNoise(kind: string, intensity: number, position: readonly [number, number, number], decoy?: boolean): void;
}

/** Sends a recorder noise to the threat hook, if the level has one. */
export const sendNoise = (sink: ThreatNoiseSink | undefined, noise: RecorderNoise): boolean => {
  if (sink === undefined) return false;
  sink.hearNoise(noise.kind, noise.intensity, noise.position, noise.decoy);
  return true;
};

/**
 * Ducking: what gets quieter when something else is speaking.
 *
 * A mix where every voice is at its own level is a mix where nothing is
 * foreground: a recording played back over the wind and the footsteps has to be
 * louder than them to be heard, and then the wind is too loud the moment it
 * stops. Ducking is the alternative - the rest of the mix steps back for as long
 * as something has the floor, and steps forward again when it does not.
 *
 * The rules are a table, not a curve in the runtime: which source ducks which
 * bus, by how much, and for how long. That makes the policy measurable without a
 * browser - the depth a bus reaches is a number this file decides.
 */
import type { AudioBus } from "@echo/shared-contracts";

/** What is taking the floor. */
export type DuckSource = "voice" | "pickup";

/**
 * How fast a bus steps back, and how fast it comes forward again.
 *
 * The attack is quick enough that the first syllable is not lost under the wind,
 * and slow enough not to click. The release is longer than the attack because a
 * mix that snaps back is more noticeable than one that settles.
 */
export const DUCK_ATTACK_SECONDS = 0.06;
export const DUCK_RELEASE_SECONDS = 0.5;

/**
 * How long a source holds the floor after it is heard.
 *
 * A voice holds longer than a pickup because a line of speech outlasts a click,
 * and a pickup's hold is only there so a short sound is not over before the duck
 * has happened.
 */
export const DUCK_HOLD_SECONDS: Readonly<Record<DuckSource, number>> = {
  voice: 1.5,
  pickup: 0.6,
};

export interface DuckRule {
  readonly source: DuckSource;
  readonly bus: AudioBus;
  /** How far that bus steps back while the source holds the floor. */
  readonly depthDb: number;
}

/**
 * The table.
 *
 * The voice bus is the player's own recording coming back at them, so everything
 * else gives way: the ambience most, because a bed is the thing most able to bury
 * a line, and the effects less, because a footstep is information. Music gives
 * way least - it is already the quietest bus and it carries the scene.
 *
 * A pickup is a short, close sound: it only needs the bed out of its way, not the
 * effects, or the player's own footsteps would pump under every object they lift.
 */
export const DUCK_RULES: readonly DuckRule[] = [
  { source: "voice", bus: "ambience", depthDb: -8 },
  { source: "voice", bus: "sfx", depthDb: -6 },
  { source: "voice", bus: "music", depthDb: -4 },
  { source: "pickup", bus: "ambience", depthDb: -4 },
];

/**
 * The events that count as picking something up.
 *
 * The sound of an object being handled is on the effects bus with everything
 * else, so the rule has to name them: a footstep and a lifted crate are the same
 * bus and a different intent.
 */
const PICKUP_EVENT = /^audio\.(?:sfx\.(?:pick|tools|crate|door|hatch|map|paper)|recorder\.(?:arm|click|filter))/;

/**
 * Which duck source an event is, if any.
 *
 * A voice-bus event always ducks; an effects event ducks only if it is something
 * the player handled. Everything else - footsteps, the puzzle material, the
 * ambience itself - is what gets ducked, not what ducks.
 */
export const duckSourceFor = (eventId: string, bus: AudioBus): DuckSource | null => {
  if (bus === "voice") return "voice";
  if (bus === "sfx" && PICKUP_EVENT.test(eventId)) return "pickup";
  return null;
};

/** Every bus at 0 dB: nothing is ducking. */
export const NO_DUCK: Readonly<Record<AudioBus, number>> = { voice: 0, ambience: 0, sfx: 0, music: 0 };

/**
 * The gain each bus sits at while these sources hold the floor.
 *
 * Two sources that both duck the same bus do not stack: the deeper one wins.
 * Stacking would make a pickup during a line of speech duck the bed twice as far
 * as either rule says, which is how a mix ends up with holes nobody authored.
 */
export const duckDepthDb = (active: Iterable<DuckSource>): Readonly<Record<AudioBus, number>> => {
  const depths: Record<AudioBus, number> = { ...NO_DUCK };
  for (const source of active) {
    for (const rule of DUCK_RULES) {
      if (rule.source !== source) continue;
      if (rule.depthDb < depths[rule.bus]) depths[rule.bus] = rule.depthDb;
    }
  }
  return depths;
};

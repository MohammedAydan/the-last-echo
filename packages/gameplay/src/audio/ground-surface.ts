/**
 * The one place the renderer's ground vocabulary becomes the audio's.
 *
 * The renderer says what the ground looks like (ripples, dust, gravel, mud); the
 * audio system says what it is made of (sand, stone, gravel, mud). The two
 * overlap on exactly two words, and that overlap is why a gravel footstep was
 * right by luck while everything else was the sand take: `surfaceAt` defaulted
 * to "sand" for every point that was not a collider, so the ground's kind never
 * arrived and the sound never changed with the surface.
 *
 * This is a Record over every kind the renderer can produce, so a new kind does
 * not compile until someone decides what it sounds like. There is deliberately
 * no default and no fallback: a default is what hid the defect for weeks.
 *
 * A surface with no take plays nothing rather than borrowing a neighbour's
 * sound. Silence is the better failure because it is noticeable; a stone floor
 * that sounds like sand is the lie that made this hard to find.
 */
import type { SurfaceType } from "./footsteps.js";

/** Every part of the ground the renderer can name. */
export type GroundKind = "ripples" | "dust" | "gravel" | "rock";

export const GROUND_KINDS: readonly GroundKind[] = ["ripples", "dust", "gravel", "rock"];

export const SURFACE_FOR_GROUND: Readonly<Record<GroundKind, SurfaceType>> = {
  // The plateau's wind ripples are sand, and so is the camp's trampled dust:
  // the same loose quartz under a different surface texture, and one sand take
  // set is the honest answer for both.
  ripples: "sand",
  dust: "sand",
  gravel: "gravel",
  // Bare limestone under a foot. The plateau is exposed rock with a thin sand
  // cover, and the cover is gone on the rises and along the rim, so a footstep
  // there is stone rather than sand.
  rock: "stone",
};

// There is no `mud` here because no reachable ground kind produces it: the
// renderer defines a mud set but surfaceAt never returns it and no region sends
// it. The three mud takes stay in the library, because they are real recordings
// and cost nothing; what is gone is the state. A type that admits an unreachable
// state invites someone to handle it, and handling an unreachable state is how
// a default gets written.

/**
 * The surface a ground kind sounds like, and a throw when there is not one.
 *
 * The lookup is total over GroundKind at compile time, so this cannot be reached
 * with an unmapped kind from typed code. It is written as a throw anyway for the
 * one path that can produce a string at runtime - the renderer's own kind field
 * crossing a boundary - because the alternative, and the thing this replaces, was
 * `?? "sand"`: a stone floor that sounds like sand is a lie, while a missing
 * mapping that fails loudly is a bug report.
 */
export const surfaceForGround = (kind: string): SurfaceType => {
  const surface = SURFACE_FOR_GROUND[kind as GroundKind];
  if (surface === undefined) throw new Error(`no surface for ground kind "${kind}"`);
  return surface;
};

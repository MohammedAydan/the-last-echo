/**
 * Which ground a point is on, as data, so it can be measured without a renderer.
 *
 * The renderer decides the ground in `scene.ts` and the footstep needs the same
 * answer, so the region rule lives here: pure, importable by a test, and the one
 * place that says where the camp ends and the apron begins. `scene.ts` maps the
 * kind to the material it paints; the player maps the kind to what a boot lands
 * on. Neither of them owns the geography.
 *
 * The clearing's edge is a radius warped by noise and blended over eight metres,
 * not a circle, and that is not decoration: traffic pushes the trampled ground
 * out along the paths between the tents and the spoil, and a hard circle reads as
 * a painted ring. The material mixes dust and sand by the weight; the footstep
 * changes at the halfway point, which is the same line drawn once.
 *
 * The pit and trench floors are the case the region table could not see before
 * this file: the grid never paints a cell inside a cut — the excavation builder
 * draws the floor — so a player standing on the dug floor was matched by the
 * apron rule and told they were on gravel six metres outside the hole they were
 * standing in.
 */
import { fbm, type Cut } from "@echo/terrain";
import type { SurfaceType } from "@echo/shared-contracts";

/** The camp clearing, where the ground is trampled and dusty. */
export const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];
/** How far the trampled clearing reaches, in metres. */
export const CLEARING_RADIUS = 16;
/** How wide the change from dust to sand is, in metres. */
export const CLEARING_BLEND = 8;
/** How far the gravel apron spreads from a cut's edge, in metres. */
export const APRON_MARGIN = 6;

/** 0 below `edge0`, 1 above `edge1`, smooth in between. */
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export const insideCut = (cuts: readonly Cut[], x: number, z: number, margin: number): boolean =>
  cuts.some((cut) => x > cut.x0 - margin && x < cut.x1 + margin && z > cut.z0 - margin && z < cut.z1 + margin);

/**
 * How trampled the ground is at a point: 1 in the middle of the camp, 0 outside.
 *
 * This is the weight the ground material mixes dust and sand by, so it is also
 * the only honest answer to "is this the clearing": a footstep that used a
 * different boundary would change surface somewhere the ground does not.
 */
export const clearingAt = (x: number, z: number): number => {
  const distance = Math.hypot(x - CAMP_CENTRE[0], z - CAMP_CENTRE[1]);
  const warp =
    (fbm(x / 9, z / 9, 3, 2, 47.3) - 0.5) * 10 +
    (fbm(x / 23, z / 23, 2, 2, 12.7) - 0.5) * 8;
  const edge = distance - warp;
  return 1 - smoothstep(CLEARING_RADIUS - CLEARING_BLEND / 2, CLEARING_RADIUS + CLEARING_BLEND / 2, edge);
};

/** The ground a point is on. One kind per drawn surface, plus the dug floors. */
export type GroundKind = "ripples" | "gravel" | "mud" | "dust" | "floor";

/**
 * What a boot lands on, per kind.
 *
 * Total over `GroundKind`: a new kind of ground without a decision here is a
 * compile error, not a footstep that falls back to sand. The camp's dusty soil
 * is sand under a foot — same grain, dry and walked over — and the dug floor is
 * rubble: loose dirt and broken stone, which is what the excavation leaves.
 */
export const SURFACE_OF_GROUND: Readonly<Record<GroundKind, SurfaceType>> = {
  ripples: "sand",
  dust: "sand",
  gravel: "gravel",
  mud: "mud",
  floor: "rubble",
};

/**
 * The kind of ground at a point, in the order the ground is painted in.
 *
 * A cut's interior comes first, and only because of that: the pit's west edge is
 * inside the clearing and inside the trench's apron, and the hole is neither.
 * Everything after it is the renderer's own order — the clearing, then the
 * apron, then the open plateau — kept as it is, because changing the order of
 * the last three would repaint the camp as gravel.
 */
export const groundKindAt = (cuts: readonly Cut[], x: number, z: number): GroundKind => {
  if (insideCut(cuts, x, z, 0)) return "floor";
  if (clearingAt(x, z) >= 0.5) return "dust";
  if (insideCut(cuts, x, z, APRON_MARGIN)) return "gravel";
  return "ripples";
};

/** What a boot lands on at a point: the answer the player and the audio need. */
export const groundSurfaceAt = (cuts: readonly Cut[], x: number, z: number): SurfaceType =>
  SURFACE_OF_GROUND[groundKindAt(cuts, x, z)];

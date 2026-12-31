/**
 * How far behind the player the third-person camera can stand, and how high.
 *
 * This is arithmetic, not rendering: it takes a pivot, the direction the camera
 * looks along, and two questions the world answers - is this point solid, and how
 * high is the ground here - and returns a distance and a lift. It lives in its own
 * file because the version of it that shipped put the camera inside the player's
 * chest at four positions out of five, and the only way that stays fixed is a test
 * that does not need a renderer to run.
 *
 * The rules, in the order they apply:
 *   1. the furthest clear distance along the line wins;
 *   2. if nothing along the line is clear, lift the camera over the obstruction
 *      before shortening it;
 *   3. if nothing is clear even lifted, use the player's own eyes - never a camera
 *      inside their body;
 *   4. nothing ever comes closer than `minDistance`.
 */
export interface PlacementInput {
  /** Where the camera pivots from, already offset for shoulder and drop. */
  readonly pivot: readonly [number, number, number];
  /** Unit vector the camera looks along; the camera sits back along it. */
  readonly forward: readonly [number, number, number];
  /** True when the point is inside solid geometry. */
  readonly blocked: (x: number, y: number, z: number) => boolean;
  /** Ground height at a point. */
  readonly ground: (x: number, z: number) => number;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly liftStep: number;
  readonly liftTries: number;
  /** Samples along the line. More is finer, and each one costs two queries. */
  readonly steps?: number;
  /** How far the camera's box reaches around its centre. */
  readonly radius?: number;
  readonly height?: number;
  /** Minimum clearance between the camera and the ground under it. */
  readonly groundClearance?: number;
}

export interface Placement {
  /** Distance behind the pivot, in metres. Zero when `fallbackToEyes` is set. */
  readonly distance: number;
  /** How far the camera was raised to clear an obstruction. */
  readonly lift: number;
  /** True when nothing was clear and the camera belongs at the player's eyes. */
  readonly fallbackToEyes: boolean;
}

export const placeThirdPersonDecision = (input: PlacementInput): Placement => {
  const steps = input.steps ?? 10;
  const radius = input.radius ?? 0.24;
  const height = input.height ?? 0.48;
  const clearance = input.groundClearance ?? 0.2;
  const [pivotX, pivotY, pivotZ] = input.pivot;
  const [forwardX, forwardY, forwardZ] = input.forward;

  const clearAt = (t: number, lift: number): boolean => {
    const x = pivotX - forwardX * t;
    const y = pivotY - forwardY * t + lift;
    const z = pivotZ - forwardZ * t;
    if (input.blocked(x, y, z)) return false;
    if (y - height / 2 < input.ground(x, z) + clearance) return false;
    if (radius < 0) return false;
    return true;
  };

  // 1. The furthest clear sample wins. Walking outward and stopping at the first
  // blocked sample answers the nearest obstruction instead of the furthest room.
  let reach = 0;
  for (let index = steps; index >= 1; index -= 1) {
    const t = input.minDistance + (input.maxDistance - input.minDistance) * (index / steps);
    if (clearAt(t, 0)) {
      reach = t;
      break;
    }
  }

  // 2. Nothing clear along the line: rise over it before coming closer.
  let lift = 0;
  if (reach === 0) {
    for (let attempt = 1; attempt <= input.liftTries; attempt += 1) {
      const raised = input.liftStep * attempt;
      if (clearAt(input.minDistance, raised)) {
        reach = input.minDistance;
        lift = raised;
        break;
      }
    }
  }

  // 3. Nothing clear even lifted.
  if (reach === 0) return { distance: 0, lift: 0, fallbackToEyes: true };

  // 4. The floor holds whatever the world said.
  return { distance: Math.max(input.minDistance, reach), lift, fallbackToEyes: false };
};

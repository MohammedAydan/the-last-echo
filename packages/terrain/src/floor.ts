/**
 * The height of a dug floor: an excavation's displaced floor, a trench's slab.
 *
 * Moved from `packages/game-runtime/src/visuals/structures.ts`, unchanged. It was
 * pure arithmetic trapped in a file that imports PlayCanvas for the mesh builders,
 * which meant `@echo/support` could not ask a floor's height without pulling the
 * engine in behind it.
 */

/**
 * Height of a pit floor at `x, z`.
 *
 * A dug floor is uneven at the scale of a spade: eight to ten centimetres between
 * the high spots and the low, plus the fine chop of the trowel. Feet and barrow
 * wheels pack the middle down, and two ruts run where the barrow goes to the ramp.
 */
export const pitFloorHeight = (
  w: number,
  d: number,
  floorY: number,
  x: number,
  z: number,
): number => {
  const u = x / 5.3;
  const v = z / 5.3;
  const swell =
    Math.sin(u * 2.7) * Math.sin(v * 2.1) * 0.07 +
    Math.sin(u * 6.3 + 1.2) * 0.035 +
    Math.sin(v * 8.1 + 0.4) * 0.028 +
    Math.sin((u + v) * 12.1 + 2.2) * 0.015 +
    Math.sin((u - v) * 19.7 + 0.9) * 0.008;
  const trodden = -0.06 * Math.exp(-((x * x) / (w * w * 0.18) + (z * z) / (d * d * 0.18)));
  const rut =
    -0.05 * Math.exp(-(((z - 0.85) / 0.22) ** 2)) - 0.05 * Math.exp(-(((z - 1.25) / 0.22) ** 2));
  return floorY + swell + trodden + rut;
};

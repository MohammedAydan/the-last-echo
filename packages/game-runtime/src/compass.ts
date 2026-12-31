/**
 * A compass bearing from a camera's forward vector.
 *
 * The world's own convention, which the level is built on: **+Z is north and +X
 * is east**, and a bearing is degrees clockwise from north. `skyline.ts` places
 * the three pyramids at the bearings they are seen at from the spawn and says so
 * in the same words; the level's spawn faces 306 degrees, which is Khafre.
 *
 * So the bearing of a direction (x, z) is `atan2(x, z)`. This function used to
 * compute `atan2(x, -z)`, which is that bearing reflected about the east-west
 * axis: north and south swapped, east and west kept. On the spawn frame the HUD
 * read 238 degrees south-west while the camera was pointing at Khafre, 306 -
 * the pyramids sat in a frame that the compass said was 68 degrees away from
 * them.
 *
 * It is computed from the forward vector rather than from a yaw number because a
 * yaw carries a sign that depends on which axis a convention calls zero, and
 * `atan2(x, z)` and `atan2(-x, z)` differ by a reflection rather than a
 * rotation: a mirrored compass looks right until you walk a known heading.
 */
export const compassBearing = (forward: { readonly x: number; readonly z: number }): number => {
  const degrees = (Math.atan2(forward.x, forward.z) * 180) / Math.PI;
  return (degrees + 360) % 360;
};

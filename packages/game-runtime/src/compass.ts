/**
 * A compass bearing from a camera's forward vector.
 *
 * The convention, written down so it can be checked rather than trusted: yaw is
 * radians, yaw 0 looks along -Z, and positive yaw turns counter-clockwise seen
 * from above. With -Z as north, bearing = (360 - yawDegrees) mod 360.
 *
 * It is computed from the forward vector rather than from a yaw number because
 * a yaw carries a sign that depends on which axis a convention calls zero, and
 * `atan2(x, -z)` and `atan2(-x, z)` differ by a reflection rather than a
 * rotation: a mirrored compass looks right until you walk a known heading.
 */
export const compassBearing = (forward: { readonly x: number; readonly z: number }): number => {
  const degrees = (Math.atan2(forward.x, -forward.z) * 180) / Math.PI;
  return (degrees + 360) % 360;
};

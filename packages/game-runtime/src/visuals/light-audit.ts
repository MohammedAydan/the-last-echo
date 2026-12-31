/**
 * What the renderer is actually handing the ground, published for a frame.
 *
 * A dark ground has been argued about three times in this project and each
 * argument was settled by reading the source that should be in charge rather
 * than the values that reached the material. The two differ more often than
 * they should: a light's intensity in the scene graph is not the intensity in
 * the shader once a shadow term and an environment are folded in, and the
 * normal the clipmap stores is not the normal the height function implies.
 *
 * So this reads the values that exist at draw time, from the objects the
 * renderer reads:
 *
 *  - the sun's intensity and the direction the engine derives from its world
 *    matrix (`wtm.getY().mulScalar(-1)` in the engine, so the node's -Y),
 *  - whether an environment atlas is bound and what the constant ambient is,
 *  - the ground normal at the camera's feet, read out of the level's own vertex
 *    buffer rather than recomputed from the height function.
 *
 * It publishes one object, once, after the scene has drawn a few frames. It is
 * a measurement, not a setting: nothing here changes what is drawn.
 */
import { Entity, type Application } from "playcanvas";

export interface LightAudit {
  /** The sun's intensity as the light component holds it. */
  readonly sunIntensity: number | null;
  /** Unit vector from the ground toward the sun, as the engine derives it. */
  readonly sunDirection: readonly [number, number, number] | null;
  /** Degrees above the horizon the derived direction actually sits at. */
  readonly sunElevationDeg: number | null;
  /** Compass bearing of the derived direction: +Z north, +X east. */
  readonly sunBearingDeg: number | null;
  /** Whether an environment atlas is bound: the ground's ambient comes from it. */
  readonly envAtlas: boolean;
  /** The constant ambient the engine falls back to when no atlas is bound. */
  readonly ambientLight: readonly [number, number, number];
  /** The normal at the vertex nearest the camera, from the clipmap's buffer. */
  readonly groundNormal: readonly [number, number, number] | null;
  /** Where that vertex is, so the normal can be checked against the ground it belongs to. */
  readonly groundVertex: readonly [number, number, number] | null;
  /** The camera the sample was taken under. */
  readonly cameraAt: readonly [number, number, number];
  /** Which clipmap level the sample came from. */
  readonly groundLevel: string | null;
  /** Dot of the ground normal with the derived sun direction: what the sun delivers there. */
  readonly groundNormalDotSun: number | null;
}

const toTuple = (v: { x: number; y: number; z: number }): [number, number, number] => [v.x, v.y, v.z];

/**
 * A `Color` as a tuple.
 *
 * `Color` carries `r`, `g`, `b`; it has no `x`, `y`, `z`, and the earlier
 * version of this file treated it as if it did. Written out rather than widened
 * so the compiler keeps saying so.
 */
const colourTuple = (c: { r: number; g: number; b: number }): [number, number, number] => [c.r, c.g, c.b];

/**
 * The nearest vertex of a level's mesh to a ground position, with its normal.
 *
 * The mesh is the only place the drawn normal exists. Reading it here rather
 * than recomputing from `height()` is the whole point: a normals bug in the
 * clipmap is invisible to a function that recomputes what the clipmap should
 * have produced.
 */
const nearestVertex = (
  mesh: { getPositions?: (target?: number[]) => number[]; getNormals?: (target?: number[]) => number[] },
  x: number,
  z: number,
): { position: [number, number, number]; normal: [number, number, number] } | null => {
  if (typeof mesh.getPositions !== "function" || typeof mesh.getNormals !== "function") return null;
  const positions = mesh.getPositions([]);
  const normals = mesh.getNormals([]);
  if (positions.length < 3 || normals.length !== positions.length) return null;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < positions.length; i += 3) {
    const dx = (positions[i] as number) - x;
    const dz = (positions[i + 2] as number) - z;
    const distance = dx * dx + dz * dz;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  if (best < 0) return null;
  return {
    position: [positions[best] as number, positions[best + 1] as number, positions[best + 2] as number],
    normal: [normals[best] as number, normals[best + 1] as number, normals[best + 2] as number],
  };
};

export const readLightAudit = (app: Application, root: Entity, camera: Entity): LightAudit => {
  const sun = root.findByName("sun-light") as (Entity & { light?: { intensity: number } }) | null;
  const world = sun?.getWorldTransform();
  let direction: [number, number, number] | null = null;
  if (world !== undefined && sun !== null) {
    // Column-major: the Y column is the node's up axis, and a directional light
    // in this engine points along -Y of its own node.
    // Indexed reads are `number | undefined` under this project's settings, so
    // each one is defaulted rather than asserted: a matrix that is short is a
    // reason to report no direction, not to divide by an undefined.
    const data = world.data;
    const yx = data[4] ?? 0;
    const yy = data[5] ?? 0;
    const yz = data[6] ?? 0;
    const length = Math.hypot(yx, yy, yz);
    if (length > 0) direction = [-yx / length, -yy / length, -yz / length];
  }
  const position = camera.getPosition();
  let groundNormal: [number, number, number] | null = null;
  let groundVertex: [number, number, number] | null = null;
  let groundLevel: string | null = null;
  const clipmap = root.findByName("ground-clipmap");
  if (clipmap !== null) {
    // The innermost level is the one under the camera's feet; its cells are the
    // finest, so its vertices are the nearest thing to the surface being judged.
    // Babylon's forEach hands back a GraphNode, not an Entity; the render
    // component is on the node at runtime, so the cast is where the type is.
    clipmap.forEach((node) => {
      if (groundNormal !== null) return;
      const name = node.name;
      if (!name.startsWith("ground-level-0-")) return;
      const render = (node as unknown as Entity & { render?: { meshInstances?: { mesh?: unknown }[] } }).render;
      const mesh = render?.meshInstances?.[0]?.mesh;
      if (mesh === undefined) return;
      const found = nearestVertex(mesh as unknown as Parameters<typeof nearestVertex>[0], position.x, position.z);
      if (found === null) return;
      groundNormal = found.normal;
      groundVertex = found.position;
      groundLevel = name;
    });
  }
  const ambient = app.scene.ambientLight;
  const dot = groundNormal !== null && direction !== null
    ? groundNormal[0] * direction[0] + groundNormal[1] * direction[1] + groundNormal[2] * direction[2]
    : null;
  return {
    sunIntensity: sun?.light?.intensity ?? null,
    sunDirection: direction,
    sunElevationDeg: direction === null ? null : (Math.asin(direction[1]) * 180) / Math.PI,
    sunBearingDeg: direction === null ? null : (Math.atan2(direction[0], direction[2]) * 180) / Math.PI,
    envAtlas: app.scene.envAtlas !== null,
    ambientLight: colourTuple(ambient),
    groundNormal,
    groundVertex,
    cameraAt: toTuple(position),
    groundLevel,
    groundNormalDotSun: dot,
  };
};

/**
 * Publish the audit after the scene has settled.
 *
 * Three frames, not one: the clipmap rebuilds a level per update after the
 * camera is placed, and the first frame after a capture camera moves is the one
 * frame where the ground under it may not exist yet. The last write wins, so the
 * published value is from a frame the ground was actually drawn on.
 */
export const publishLightAudit = (app: Application, root: Entity, camera: Entity): void => {
  let frames = 0;
  app.on("frameend", () => {
    frames += 1;
    if (frames < 3 || frames > 8) return;
    (globalThis as { __ECHO_LIGHT_AUDIT__?: unknown }).__ECHO_LIGHT_AUDIT__ = readLightAudit(app, root, camera);
  });
};

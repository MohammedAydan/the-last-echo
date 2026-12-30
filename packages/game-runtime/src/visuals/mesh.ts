/**
 * Small geometry helpers. Everything in the site is built from boxes,
 * cylinders, spheres and beams: cheap primitives that batch well and cast
 * honest shadows, with the silhouette carried by the proportions.
 */
import { Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, type Application, type Material, type RenderComponent } from "playcanvas";

export type Point = readonly [number, number, number];

const shade = (entity: Entity, cast: boolean, receive: boolean): void => {
  const render = (entity as Entity & { render?: RenderComponent }).render;
  if (render === undefined) return;
  render.castShadows = cast;
  render.receiveShadows = receive;
};

export const box = (parent: Entity, name: string, size: Point, position: Point, material: Material, cast = true): Entity => {
  const entity = new Entity(name);
  entity.addComponent("render", { type: "box", material });
  entity.setLocalScale(size[0], size[1], size[2]);
  entity.setLocalPosition(position[0], position[1], position[2]);
  parent.addChild(entity);
  shade(entity, cast, true);
  return entity;
};

export const cylinder = (parent: Entity, name: string, radius: number, height: number, position: Point, material: Material, cast = true): Entity => {
  const entity = new Entity(name);
  entity.addComponent("render", { type: "cylinder", material });
  entity.setLocalScale(radius * 2, height, radius * 2);
  entity.setLocalPosition(position[0], position[1], position[2]);
  parent.addChild(entity);
  shade(entity, cast, true);
  return entity;
};


/**
 * Bands for a lump of a given size, so the triangle budget follows the
 * silhouette instead of a constant.
 *
 * The engine's sphere primitive is 16 x 16, which is 480 triangles. At the spawn
 * pose the site is 21 pixels to the metre, so a 10 cm clod is two pixels across
 * and was paying 480 triangles for it: 137 lumps in the pit alone came to 65,760
 * triangles, 60 percent of everything the pit draws, for detail no frame can
 * show. Bands climb with the lump's size and stop at ten.
 *
 * Ten is the cap because the rim is where a lump is judged: from the pit edge at
 * 2 m a 10 cm lump is 33 px across, and a 10-band silhouette sits 0.8 px inside
 * the true circle with an 18 degree step between bands, which is a rounding you
 * cannot see. Six bands at that size is 2.2 px of flat and a 30 degree step, and
 * the clod reads as a hexagon. So the floor gets six and the rim gets ten.
 */
export const bandsForSize = (metres: number): number =>
  Math.min(10, Math.max(6, Math.round(6 + (metres - 0.05) * 40)));

/**
 * How far a lump's vertices are pulled in and out, as a share of its radius.
 *
 * A clod is not round. At 33 px - a 10 cm lump seen from the pit edge - a
 * perfect sphere reads as a ball someone put there, which is what a 4x crop of
 * the floor showed. Twenty percent is enough to break the circle and not enough
 * to turn the lump into a different object.
 */
const LUMP_DISPLACEMENT = 0.2;

/**
 * Three phases per lump, from its own name, so no two clods are the same clod
 * and every run builds the same ones.
 */
const phaseFor = (name: string): readonly [number, number, number] => {
  let h = 2166136261;
  for (let index = 0; index < name.length; index += 1) h = Math.imul(h ^ name.charCodeAt(index), 16777619) >>> 0;
  const next = (): number => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    return ((h >>> 8) / 16777216) * Math.PI * 2;
  };
  return [next(), next(), next()];
};

/**
 * A UV sphere as raw arrays, wound the way the engine's own sphere is, so a lump
 * built here lights and culls exactly like the primitive it replaces.
 *
 * The displacement is three low-frequency lobes, not a hash per vertex. A hash
 * per vertex gives a sea urchin: every vertex its own spike, which is not a clod
 * and does not survive being seen at any size. Three lobes at three, five and
 * seven cycles around the lump, with their phases seeded from the lump's name,
 * is a lump with a couple of flat sides and a broken edge - which is what comes
 * out of the ground. The underside is flattened too, because a clod sits on the
 * floor rather than resting on a point.
 *
 * The normals are then recomputed from the displaced triangles rather than left
 * pointing at the sphere they used to be: a clod with a ball's shading gradient
 * is only half a clod. It is one pass at load over the vertices this mesh
 * already has, and nothing per frame.
 */
const sphereData = (bands: number, size: Point, position: Point, phase: readonly [number, number, number], displace: number): MeshData => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const [sx, sy, sz] = size;
  for (let lat = 0; lat <= bands; lat += 1) {
    const theta = (lat / bands) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let lon = 0; lon <= bands; lon += 1) {
      const phi = (lon / bands) * Math.PI * 2;
      const nx = sinT * Math.cos(phi);
      const ny = cosT;
      const nz = sinT * Math.sin(phi);
      let radius = 1;
      if (displace > 0) {
        radius += displace * (
          0.55 * Math.sin(3 * phi + phase[0]) * Math.sin(2 * theta + phase[1]) +
          0.3 * Math.sin(5 * phi + phase[2]) * Math.sin(3 * theta + phase[0] * 0.6) +
          0.15 * Math.sin(7 * phi + phase[1] * 1.3) * Math.sin(5 * theta + phase[2] * 1.1)
        );
        // The underside sits on the floor: pull the bottom in rather than
        // letting the lump balance on one vertex.
        if (ny < -0.45) radius *= 1 + 0.55 * (ny + 0.45);
      }
      positions.push(position[0] + nx * radius * sx * 0.5, position[1] + ny * radius * sy * 0.5, position[2] + nz * radius * sz * 0.5);
      normals.push(nx, ny, nz);
      uvs.push(lon / bands, lat / bands);
    }
  }
  for (let lat = 0; lat < bands; lat += 1) {
    for (let lon = 0; lon < bands; lon += 1) {
      const first = lat * (bands + 1) + lon;
      const second = first + bands + 1;
      // The pole rows carry one triangle, not two: the degenerate one would be a
      // triangle with no area and no normal.
      if (lat > 0) indices.push(first + 1, second, first);
      if (lat < bands - 1) indices.push(first + 1, second + 1, second);
    }
  }
  if (displace > 0) {
    // Smooth normals from the displaced faces, accumulated per vertex. The
    // sphere's own normals describe the shape this one used to be.
    const summed = new Array<number>(positions.length).fill(0);
    for (let triangle = 0; triangle < indices.length; triangle += 3) {
      const a = indices[triangle]! * 3;
      const b = indices[triangle + 1]! * 3;
      const c = indices[triangle + 2]! * 3;
      const ux = positions[b]! - positions[a]!;
      const uy = positions[b + 1]! - positions[a + 1]!;
      const uz = positions[b + 2]! - positions[a + 2]!;
      const vx = positions[c]! - positions[a]!;
      const vy = positions[c + 1]! - positions[a + 1]!;
      const vz = positions[c + 2]! - positions[a + 2]!;
      const fx = uy * vz - uz * vy;
      const fy = uz * vx - ux * vz;
      const fz = ux * vy - uy * vx;
      for (const vertex of [a, b, c]) {
        summed[vertex] = summed[vertex]! + fx;
        summed[vertex + 1] = summed[vertex + 1]! + fy;
        summed[vertex + 2] = summed[vertex + 2]! + fz;
      }
    }
    for (let vertex = 0; vertex < summed.length; vertex += 3) {
      const length = Math.hypot(summed[vertex]!, summed[vertex + 1]!, summed[vertex + 2]!);
      // The poles are shared by a fan whose faces can cancel - the flattened
      // underside does it - and a zero-length normal is a black speck. Where the
      // fan cancels, the radial normal already stored is the honest answer.
      if (length < 1e-6) continue;
      normals[vertex] = summed[vertex]! / length;
      normals[vertex + 1] = summed[vertex + 1]! / length;
      normals[vertex + 2] = summed[vertex + 2]! / length;
    }
  }
  return { positions, normals, uvs, indices };
};

/**
 * A lump whose triangle count follows its size and whose shape is not a ball.
 *
 * What this does not do is move the frame budget. It is the same triangles at
 * the same places; it pays at 33 px, where a clod is read, and there is nothing
 * to see at 3 px, where the spawn frame sees it. If someone looks for a
 * spawn-frame difference and finds none, this is why.
 *
 * It takes the app because the geometry is built rather than asked for by name,
 * and it does not cast: every call site is a clod, a chip or a lump of spoil,
 * where the ambient occlusion carries them and a shadow caster each would cost
 * more than the shadow it throws.
 */
export const lump = (app: Application, parent: Entity, name: string, size: Point, position: Point, material: Material): Entity =>
  meshEntity(
    app,
    parent,
    name,
    sphereData(bandsForSize(Math.max(size[0], size[1], size[2])), size, position, phaseFor(name), LUMP_DISPLACEMENT),
    material,
  );

/**
 * A box whose texture does not start at the same place on every copy.
 *
 * The engine's box primitive carries the same 0..1 UVs on every face of every
 * box, so a run of boards cut from one timber shows the same grain, the same
 * knot and the same dark streak in the same place on each of them, and the run
 * reads as wallpaper with a repeating motif. This writes the twelve triangles
 * by hand so each board can carry its own offset and scale into the texture.
 *
 * Cost is the engine box's: twelve triangles, one draw call, one mesh instance.
 * Only the UVs differ.
 */
export const board = (
  app: Application,
  parent: Entity,
  name: string,
  size: Point,
  position: Point,
  material: Material,
  uv: { readonly u: number; readonly v: number; readonly scale: number },
  cast = true,
): Entity => {
  // Outward normal, then the two tangents of the face, wound so that u cross v
  // is the normal and the triangles come out facing the world.
  const faces: readonly { readonly n: Point; readonly u: Point; readonly v: Point }[] = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const [sx, sy, sz] = size;
  for (const face of faces) {
    const base = positions.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      for (let axis = 0; axis < 3; axis += 1) {
        const extent = [sx, sy, sz][axis]!;
        positions.push(
          (face.n[axis]! * extent) / 2 + (face.u[axis]! * su * extent) / 2 + (face.v[axis]! * sv * extent) / 2,
        );
        normals.push(face.n[axis]!);
      }
      // The offset is in tiles, not in metres, so the same phase reads the same
      // way on a wide board and a narrow one.
      uvs.push((su * 0.5 + 0.5) * uv.scale + uv.u, (sv * 0.5 + 0.5) * uv.scale + uv.v);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(new Float32Array(positions));
  mesh.setNormals(new Float32Array(normals));
  mesh.setUvs(0, new Float32Array(uvs));
  mesh.setIndices(new Uint32Array(indices));
  mesh.update(PRIMITIVE_TRIANGLES);

  const entity = new Entity(name);
  entity.addComponent("render", { material });
  entity.setLocalScale(1, 1, 1);
  entity.setLocalPosition(position[0], position[1], position[2]);
  parent.addChild(entity);
  const render = (entity as Entity & { render?: RenderComponent }).render;
  if (render !== undefined) {
    const instance = new MeshInstance(mesh, material, entity);
    render.meshInstances = [instance];
  }
  shade(entity, cast, true);
  return entity;
};

/** A box stretched between two points: beams, braces, ropes, ladders. */
export const beam = (parent: Entity, name: string, from: Point, to: Point, thickness: number, material: Material, cast = true): Entity => {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  const yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
  const pitch = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
  const entity = box(
    parent,
    name,
    [thickness, thickness, length],
    [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    material,
    cast,
  );
  entity.setLocalEulerAngles(pitch, yaw, 0);
  return entity;
};

export interface MeshData {
  readonly positions: readonly number[];
  readonly normals: readonly number[];
  readonly uvs: readonly number[];
  readonly indices: readonly number[];
  /**
   * Optional per-vertex tint, three components per vertex.
   *
   * Three, not four: `Mesh.setColors` defaults to RGBA, and handing it three
   * per vertex without saying so renders the colour as garbage.
   */
  readonly colors?: readonly number[];
  /** Three per vertex, or four when the material reads the alpha channel. */
  readonly colorComponents?: 3 | 4;
}

/** One mesh, one draw call: used for the ground so it can carry holes. */
export const meshEntity = (app: Application, parent: Entity, name: string, data: MeshData, material: Material): Entity => {
  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(new Float32Array(data.positions));
  mesh.setNormals(new Float32Array(data.normals));
  mesh.setUvs(0, new Float32Array(data.uvs));
  if (data.colors !== undefined) mesh.setColors(new Float32Array(data.colors), data.colorComponents ?? 3);
  mesh.setIndices(new Uint32Array(data.indices));
  mesh.update(PRIMITIVE_TRIANGLES);

  const node = new Entity(name);
  node.addComponent("render", { material });
  parent.addChild(node);
  const render = (node as Entity & { render?: RenderComponent }).render;
  if (render !== undefined) {
    const instance = new MeshInstance(mesh, material, node);
    // A replaced mesh instance does not inherit the component's flags, so the
    // ground has to be told it receives shadows explicitly.
    instance.receiveShadows = true;
    instance.castShadows = false;
    render.meshInstances = [instance];
    render.castShadows = false;
    render.receiveShadows = true;
  }
  return node;
};

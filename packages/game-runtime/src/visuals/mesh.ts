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

/**
 * A chamfered box: the primitive box with every edge cut back by `bevel`.
 *
 * The engine's box primitive is 12 triangles with hard edges, and every stone in
 * the site is built from it, which is why the site reads as boxes with a stone
 * texture on them. A chamfer is 44 triangles (6 faces, 12 edge strips, 8 corner
 * triangles) and its job is the highlight line: a real stone edge is never
 * sharp, and the sun catching a 20 mm chamfer is most of what makes a block look
 * like a block rather than a box.
 *
 * Flat normals per surface on purpose. A shared vertex would smooth the normal
 * across the chamfer and lose exactly the highlight it exists to make.
 */
type Vec3 = readonly [number, number, number];

const BEVEL_CACHE = new Map<string, Mesh>();

const axis = (p: Vec3, i: number): number => (i === 0 ? p[0] : i === 1 ? p[1] : p[2]);

/** Builds the chamfered box geometry: 44 triangles, flat normals, 0..1 UVs. */
const chamferMesh = (app: Application, w: number, h: number, d: number, bevel: number): Mesh => {
  const b = Math.max(0.002, Math.min(bevel, Math.min(w, h, d) * 0.25));
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  // The three inset points at each corner: one on the x face, one on the y face,
  // one on the z face. Every surface meets its neighbours on these points.
  const px = (sx: number, sy: number, sz: number): Vec3 => [sx * hx, sy * (hy - b), sz * (hz - b)];
  const py = (sx: number, sy: number, sz: number): Vec3 => [sx * (hx - b), sy * hy, sz * (hz - b)];
  const pz = (sx: number, sy: number, sz: number): Vec3 => [sx * (hx - b), sy * (hy - b), sz * hz];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const emit = (poly: readonly Vec3[]): void => {
    const a = poly[0];
    const c = poly[1];
    const e = poly[2];
    if (a === undefined || c === undefined || e === undefined) return;
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    const normal: Vec3 = [n[0] / len, n[1] / len, n[2] / len];
    // Outward, decided by geometry: a surface whose normal points back at the
    // centre is wound the wrong way, whichever loop produced it.
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of poly) {
      cx += p[0] / poly.length;
      cy += p[1] / poly.length;
      cz += p[2] / poly.length;
    }
    const outward = normal[0] * cx + normal[1] * cy + normal[2] * cz >= 0;
    const ring = outward ? poly : [...poly].reverse();
    const face: Vec3 = outward ? normal : [-normal[0], -normal[1], -normal[2]];

    // UVs across the surface's own extent, 0..1, the way the engine's box
    // primitive lays them out, so the material tiling reads the same.
    const ax =
      Math.abs(face[0]) >= Math.abs(face[1]) && Math.abs(face[0]) >= Math.abs(face[2])
        ? 0
        : Math.abs(face[1]) >= Math.abs(face[2])
          ? 1
          : 2;
    const ui = (ax + 1) % 3;
    const vi = (ax + 2) % 3;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of ring) {
      u0 = Math.min(u0, axis(p, ui));
      u1 = Math.max(u1, axis(p, ui));
      v0 = Math.min(v0, axis(p, vi));
      v1 = Math.max(v1, axis(p, vi));
    }
    const du = u1 - u0 || 1;
    const dv = v1 - v0 || 1;

    const base = positions.length / 3;
    for (const p of ring) {
      positions.push(p[0], p[1], p[2]);
      normals.push(face[0], face[1], face[2]);
      uvs.push((axis(p, ui) - u0) / du, (axis(p, vi) - v0) / dv);
    }
    for (let i = 1; i + 1 < ring.length; i += 1) indices.push(base, base + i, base + i + 1);
  };

  // The six faces, inset by the bevel.
  emit([pz(-1, -1, 1), pz(1, -1, 1), pz(1, 1, 1), pz(-1, 1, 1)]);
  emit([pz(-1, -1, -1), pz(1, -1, -1), pz(1, 1, -1), pz(-1, 1, -1)]);
  emit([px(-1, -1, 1), px(1, -1, 1), px(1, 1, 1), px(-1, 1, 1)]);
  emit([px(-1, -1, -1), px(1, -1, -1), px(1, 1, -1), px(-1, 1, -1)]);
  emit([py(-1, -1, 1), py(1, -1, 1), py(1, 1, 1), py(-1, 1, 1)]);
  emit([py(-1, -1, -1), py(1, -1, -1), py(1, 1, -1), py(-1, 1, -1)]);
  // The twelve edge strips.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) emit([px(sx, -1, sz), px(sx, 1, sz), pz(sx, 1, sz), pz(sx, -1, sz)]);
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) emit([px(sx, sy, -1), px(sx, sy, 1), py(sx, sy, 1), py(sx, sy, -1)]);
  }
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) emit([py(-1, sy, sz), py(1, sy, sz), pz(1, sy, sz), pz(-1, sy, sz)]);
  }
  // The eight corner triangles.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) emit([px(sx, sy, sz), py(sx, sy, sz), pz(sx, sy, sz)]);
    }
  }

  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(new Float32Array(positions));
  mesh.setNormals(new Float32Array(normals));
  mesh.setUvs(0, new Float32Array(uvs));
  mesh.setIndices(new Uint32Array(indices));
  mesh.update(PRIMITIVE_TRIANGLES);
  return mesh;
};

/**
 * A box with chamfered edges. Costs 44 triangles against the primitive's 12, so
 * it is for the pieces a player stands next to, not for massing across the pit.
 */
export const bevelBox = (
  app: Application,
  parent: Entity,
  name: string,
  size: Point,
  position: Point,
  material: Material,
  bevel = 0.02,
  cast = true,
): Entity => {
  const [w, h, d] = size;
  const key = `${w.toFixed(4)}:${h.toFixed(4)}:${d.toFixed(4)}:${bevel.toFixed(4)}`;
  let mesh = BEVEL_CACHE.get(key);
  if (mesh === undefined) {
    mesh = chamferMesh(app, w, h, d, bevel);
    BEVEL_CACHE.set(key, mesh);
  }
  const entity = new Entity(name);
  entity.addComponent("render", { material });
  entity.setLocalPosition(position[0], position[1], position[2]);
  parent.addChild(entity);
  const render = (entity as Entity & { render?: RenderComponent }).render;
  if (render !== undefined) {
    const instance = new MeshInstance(mesh, material, entity);
    instance.castShadow = cast;
    instance.receiveShadow = true;
    render.meshInstances = [instance];
    shade(entity, cast, true);
  }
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

export const ball = (parent: Entity, name: string, size: Point, position: Point, material: Material, cast = true): Entity => {
  const entity = new Entity(name);
  entity.addComponent("render", { type: "sphere", material });
  entity.setLocalScale(size[0], size[1], size[2]);
  entity.setLocalPosition(position[0], position[1], position[2]);
  parent.addChild(entity);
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
}

/** One mesh, one draw call: used for the ground so it can carry holes. */
export const meshEntity = (app: Application, parent: Entity, name: string, data: MeshData, material: Material): Entity => {
  const mesh = new Mesh(app.graphicsDevice);
  mesh.setPositions(new Float32Array(data.positions));
  mesh.setNormals(new Float32Array(data.normals));
  mesh.setUvs(0, new Float32Array(data.uvs));
  if (data.colors !== undefined) mesh.setColors(new Float32Array(data.colors), 3);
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

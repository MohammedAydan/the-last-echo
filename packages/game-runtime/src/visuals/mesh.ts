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
  /**
   * Optional second UV set, normalised rather than in metres.
   *
   * Additive: the first set stays exactly as it was, because the normal map
   * reads it and every material in the scene is tuned against it. This one
   * carries whatever a material needs to index a per-object ramp by — for a cut
   * face, the height up the wall from 0 at the foot to 1 at the rim, so a ramp
   * built from that face's own beds can be sampled without knowing how deep the
   * hole is.
   */
  readonly uvs1?: readonly number[];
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
  // The second set has to be added before the colours are written, and this line
  // must not move below `setColors`: setting a UV channel makes the engine
  // rebuild the vertex buffer's format from what the mesh already holds, so a
  // rebuild after the colours would rebuild around the colour channel rather
  // than include it.
  if (data.uvs1 !== undefined) mesh.setUvs(1, new Float32Array(data.uvs1));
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

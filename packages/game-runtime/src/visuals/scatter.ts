/**
 * Ground scatter for the first 50 m: pebbles, broken brick and pottery, dry
 * twigs, all instanced.
 *
 * The pieces are 8 GLBs, 20 to 80 triangles each. Every instance is merged into
 * one mesh per piece at load, so the whole scatter is 8 draw calls whatever the
 * instance count is. The engine's batch groups were tried first and did not
 * merge: 1,551 instances still cost 1,124 calls. A static merge does not depend
 * on the batcher being wired correctly, and the scatter never moves.
 *
 * Placement is deterministic: the same world on every load, and a screenshot
 * that can be compared with the last one.
 */
import { tintedColours } from "./tint.js";
import { Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, type Application } from "playcanvas";

export interface ScatterPiece {
  readonly name: string;
  /** Instantiates one instance of the loaded GLB container. */
  readonly instantiate: () => Entity;
  readonly count: number;
  /** Longest axis in metres, used for the sink and the scale jitter. */
  readonly sizeMetres: number;
  /** Region the piece belongs to. */
  readonly zone: "rim" | "spoil" | "camp";
}

export interface ScatterOptions {
  readonly heightAt: (x: number, z: number) => number;
  /** The plateau the level owns; scatter is placed outside it and on its edge. */
  readonly bounds: { readonly x: number; readonly z: number };
  /** Where the camp sits, for the twigs and the shards. */
  readonly camp: readonly [number, number];
  readonly seed?: number;
}

export interface ScatterHandle {
  readonly root: Entity;
  /** Instances actually placed, per piece name. */
  readonly placed: Readonly<Record<string, number>>;
  dispose(): void;
}

/**
 * Deterministic hash in [0, 1), the same family the ground macro uses.
 *
 * Exported because a modular walk is the trap this exists to avoid: `(i * 73) %
 * 31` looks random in the source and lays out a perfect lattice on the ground.
 * Anything that needs scatter positions uses this, not a second generator.
 */
export const hash = (a: number, b: number, seed: number): number => {
  let n = (a * 374761393 + b * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return (((n ^ (n >>> 16)) >>> 0) % 100000) / 100000;
};

/**
 * A point in one of the three bands, or null when the draw falls outside.
 *
 * rim:   the 50 m band just outside the plateau, all the way round
 * spoil: the plateau edge itself, where the dig throws its spoil
 * camp:  the clearing around the camp
 */
const pickPoint = (zone: ScatterPiece["zone"], bounds: { x: number; z: number }, camp: readonly [number, number], u: number, v: number): readonly [number, number] | null => {
  const halfX = bounds.x / 2;
  const halfZ = bounds.z / 2;
  if (zone === "rim") {
    const x = (u * 2 - 1) * (halfX + 50);
    const z = (v * 2 - 1) * (halfZ + 50);
    const outside = Math.abs(x) > halfX + 0.5 || Math.abs(z) > halfZ + 0.5;
    const near = Math.abs(x) < halfX + 50 && Math.abs(z) < halfZ + 50;
    return outside && near ? [x, z] : null;
  }
  if (zone === "spoil") {
    // A 12 m band straddling the plateau edge, weighted to the long sides.
    const x = (u * 2 - 1) * (halfX + 6);
    const side = v < 0.5 ? -1 : 1;
    const z = side * (halfZ - 12 * hash(Math.floor(x * 0.25), side, 7));
    return Math.abs(z) <= halfZ + 6 ? [x, z] : null;
  }
  const radius = 9 + 14 * v;
  const angle = u * Math.PI * 2;
  return [camp[0] + Math.cos(angle) * radius, camp[1] + Math.sin(angle) * radius];
};

/** One merged mesh per piece: every instance baked into a single buffer. */
const mergePiece = (app: Application, piece: ScatterPiece, options: ScatterOptions, seed: number): { entity: Entity; placed: number } | null => {
  const prototype = piece.instantiate();
  const first = prototype.render?.meshInstances?.[0];
  const mesh = first?.mesh ?? null;
  const material = first?.material ?? null;
  if (first === undefined || mesh === null || material === null) {
    prototype.destroy();
    return null;
  }
  const vertexCount = mesh.vertexBuffer.numVertices;
  const sourcePositions = new Float32Array(vertexCount * 3);
  mesh.getPositions(sourcePositions);
  const sourceNormals = new Float32Array(vertexCount * 3);
  mesh.getNormals(sourceNormals);
  const sourceIndices = new Uint32Array(mesh.primitive[0]?.count ?? 0);
  mesh.getIndices(sourceIndices);
  const format = mesh.vertexBuffer.format as unknown as { hasColor?: boolean };
  const hasColor = format.hasColor === true;
  const sourceColors = hasColor ? new Float32Array(vertexCount * 4) : null;
  if (sourceColors !== null) mesh.getColors(sourceColors);
  prototype.destroy();

  // Placement first, so the buffers can be sized exactly once.
  const placements: { x: number; y: number; z: number; yaw: number; scale: number }[] = [];
  for (let index = 0; index < piece.count; index += 1) {
    const u = hash(index, 1, seed);
    const v = hash(index, 2, seed);
    const point = pickPoint(piece.zone, options.bounds, options.camp, u, v);
    if (point === null) continue;
    const x = point[0] + (hash(index, 3, seed) - 0.5) * 1.6;
    const z = point[1] + (hash(index, 4, seed) - 0.5) * 1.6;
    const scale = 0.85 + hash(index, 6, seed) * 0.3;
    // A pebble sitting on the surface reads as a dot; half buried it reads as a
    // pebble. Sink is a third of the piece's own size.
    const sink = piece.sizeMetres * scale * 0.32;
    placements.push({ x, y: options.heightAt(x, z) - sink, z, yaw: (hash(index, 5, seed) * Math.PI) / 180, scale });
  }
  if (placements.length === 0) return null;

  const total = placements.length;
  const positions = new Float32Array(total * vertexCount * 3);
  const normals = new Float32Array(total * vertexCount * 3);
  const colors = sourceColors === null ? null : new Float32Array(total * vertexCount * 4);
  const indices = new Uint32Array(total * sourceIndices.length);
  let vertexBase = 0;
  let indexBase = 0;
  for (const placement of placements) {
    const c = Math.cos(placement.yaw);
    const s = Math.sin(placement.yaw);
    for (let i = 0; i < vertexCount; i += 1) {
      const px = sourcePositions[i * 3] as number;
      const py = sourcePositions[i * 3 + 1] as number;
      const pz = sourcePositions[i * 3 + 2] as number;
      const target = (vertexBase + i) * 3;
      positions[target] = (px * c + pz * s) * placement.scale + placement.x;
      positions[target + 1] = py * placement.scale + placement.y;
      positions[target + 2] = (-px * s + pz * c) * placement.scale + placement.z;
      const nx = sourceNormals[i * 3] as number;
      const ny = sourceNormals[i * 3 + 1] as number;
      const nz = sourceNormals[i * 3 + 2] as number;
      normals[target] = nx * c + nz * s;
      normals[target + 1] = ny;
      normals[target + 2] = -nx * s + nz * c;
      if (colors !== null && sourceColors !== null) {
        // The colour is copied, the alpha is written as 1 rather than copied:
        // nineteen of the runtime's GLBs pack occlusion or wear into that channel,
        // some as low as 0.008, and the day a material asks for vertex colours a
        // copied 0.008 would make a boulder see-through.
        const tinted = tintedColours(sourceColors, 1);
        for (let channel = 0; channel < 4; channel += 1) {
          colors[(vertexBase + i) * 4 + channel] = tinted[channel] as number;
        }
      }
    }
    for (let i = 0; i < sourceIndices.length; i += 1) {
      indices[indexBase + i] = (sourceIndices[i] as number) + vertexBase;
    }
    vertexBase += vertexCount;
    indexBase += sourceIndices.length;
  }

  const merged = new Mesh(app.graphicsDevice);
  merged.setPositions(positions, 3, total * vertexCount);
  merged.setNormals(normals, 3, total * vertexCount);
  if (colors !== null) merged.setColors(colors, 4, total * vertexCount);
  merged.setIndices(indices);
  merged.update(PRIMITIVE_TRIANGLES);

  const entity = new Entity(`scatter-${piece.name}`);
  entity.addComponent("render", { meshInstances: [new MeshInstance(merged, material)] });
  const render = entity.render;
  if (render !== undefined) {
    render.castShadows = false;
    render.receiveShadows = true;
  }
  return { entity, placed: total };
};

export const buildScatter = (app: Application, parent: Entity, pieces: readonly ScatterPiece[], options: ScatterOptions): ScatterHandle => {
  const root = new Entity("ground-scatter");
  parent.addChild(root);
  const seed = options.seed ?? 17;
  const placed: Record<string, number> = {};
  const meshes: Mesh[] = [];

  for (const piece of pieces) {
    const merged = mergePiece(app, piece, options, seed);
    if (merged === null) continue;
    root.addChild(merged.entity);
    placed[piece.name] = merged.placed;
    const mesh = merged.entity.render?.meshInstances?.[0]?.mesh ?? null;
    if (mesh !== null) meshes.push(mesh);
  }

  return {
    root,
    placed,
    dispose: () => {
      root.destroy();
      for (const mesh of meshes) mesh.destroy();
    },
  };
};

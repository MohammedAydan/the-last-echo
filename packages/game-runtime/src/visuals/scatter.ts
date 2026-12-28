/**
 * Ground scatter for the first 50 m: pebbles, broken brick and pottery, dry
 * twigs, all instanced.
 *
 * The pieces are 8 GLBs, 20 to 80 triangles each. Placed one entity per
 * instance and collected into one batch group per piece, the whole scatter
 * draws in 8 calls whatever the instance count is. Without the groups it is one
 * call per instance, which at 2,700 pieces is the frame.
 *
 * Placement is deterministic: the same world on every load, and a screenshot
 * that can be compared with the last one.
 */
import { Entity, type Application } from "playcanvas";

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

/** Deterministic hash in [0, 1), the same family the ground macro uses. */
const hash = (a: number, b: number, seed: number): number => {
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

export const buildScatter = (app: Application, parent: Entity, pieces: readonly ScatterPiece[], options: ScatterOptions): ScatterHandle => {
  const root = new Entity("ground-scatter");
  parent.addChild(root);
  const seed = options.seed ?? 17;
  const placed: Record<string, number> = {};
  const groups: number[] = [];

  for (const piece of pieces) {
    // One group per piece: the batcher merges every instance that shares a
    // group and a material, so this is one draw call for the whole piece.
    const group = app.batcher.addGroup(`scatter-${piece.name}`, false, 4200);
    groups.push(group.id);
    // Every instance must draw with the same material *instance*, or the
    // batcher has nothing to merge and falls back to one call per pebble. The
    // prototype's materials are read once and handed to every instance.
    const prototype = piece.instantiate();
    const shared: unknown[] = [];
    prototype.forEach((node) => {
      const renderable = node as Entity & { render?: { meshInstances: { material: unknown }[] } };
      if (renderable.render === undefined) return;
      for (const meshInstance of renderable.render.meshInstances) shared.push(meshInstance.material);
    });
    prototype.destroy();
    let count = 0;
    for (let index = 0; index < piece.count; index += 1) {
      const u = hash(index, 1, seed);
      const v = hash(index, 2, seed);
      const point = pickPoint(piece.zone, options.bounds, options.camp, u, v);
      if (point === null) continue;
      const jitterX = (hash(index, 3, seed) - 0.5) * 1.6;
      const jitterZ = (hash(index, 4, seed) - 0.5) * 1.6;
      const x = point[0] + jitterX;
      const z = point[1] + jitterZ;
      const yaw = hash(index, 5, seed) * 360;
      const scale = 0.85 + hash(index, 6, seed) * 0.3;
      const instance = piece.instantiate();
      instance.name = `${piece.name}-${index}`;
      // A pebble sitting on the surface reads as a dot; half buried it reads as
      // a pebble. Sink is a third of the piece's own size.
      const sink = piece.sizeMetres * scale * 0.32;
      instance.setPosition(x, options.heightAt(x, z) - sink, z);
      instance.setEulerAngles(0, yaw, 0);
      instance.setLocalScale(scale, scale, scale);
      let slot = 0;
      instance.forEach((node) => {
        const renderable = node as Entity & {
          render?: {
            castShadows: boolean;
            receiveShadows: boolean;
            batchGroupId: number;
            meshInstances: { material: unknown; batchGroupId: number }[];
          };
        };
        if (renderable.render === undefined) return;
        for (const meshInstance of renderable.render.meshInstances) {
          if (slot < shared.length) meshInstance.material = shared[slot] as never;
          meshInstance.batchGroupId = group.id;
          slot += 1;
        }
        renderable.render.castShadows = false;
        renderable.render.receiveShadows = true;
        renderable.render.batchGroupId = group.id;
      });
      root.addChild(instance);
      count += 1;
    }
    placed[piece.name] = count;
  }
  // The batcher needs world transforms, and those only exist after the first
  // update, so the merge is deferred by one tick. Called during construction it
  // silently builds nothing and every piece draws on its own.
  app.once("update", () => {
    app.batcher.generate(groups);
  });

  return {
    root,
    placed,
    dispose: () => {
      root.destroy();
      for (const id of groups) app.batcher.removeGroup(id);
    },
  };
};

/**
 * Shadow casters by distance.
 *
 * The probe showed 589 of 1,144 draw calls going to the shadow pass: every
 * mesh instance in the level was a caster, including the ones at the far end of
 * the plateau whose shadows the shadow map has no resolution to show. A shadow
 * that cannot be seen is a draw call spent on nothing.
 *
 * The rule is the one the renderer research points at: casters inside the
 * shadow distance, and only at a tier detailed enough for the shadow to read.
 * Everything else keeps receiving shadows, which is what makes it sit on the
 * ground.
 */
import type { Entity } from "playcanvas";

export interface ShadowBudget {
  /** Recompute which objects cast. Call once per frame. */
  update(): void;
  /** Objects currently casting, for the probe. */
  readonly casting: () => number;
}

interface RenderNode {
  enabled?: boolean;
  render?: {
    enabled?: boolean;
    castShadows?: boolean;
    meshInstances?: {
      visible?: boolean;
      mesh?: { aabb?: { center: { x: number; y: number; z: number } } };
    }[];
  };
}

/**
 * Where a caster is, for the distance rule.
 *
 * The entity origin is the wrong point for anything welded: mergeStaticGroup
 * bakes the pieces into a mesh that is parented at the group's origin, so a
 * merged chunk of props sits at (0, 0, 0) and is judged as if it were there.
 * The mesh's own AABB centre, taken into world space, is where the geometry
 * actually is, and it costs one matrix multiply on the handful of entities that
 * cast at all.
 */
const casterCentre = (entity: Entity & RenderNode): { x: number; y: number; z: number } => {
  for (const instance of entity.render?.meshInstances ?? []) {
    const centre = instance.mesh?.aabb?.center;
    if (centre === undefined) continue;
    const m = entity.getWorldTransform().data as ArrayLike<number>;
    const at = (index: number): number => m[index] ?? 0;
    return {
      x: at(0) * centre.x + at(4) * centre.y + at(8) * centre.z + at(12),
      y: at(1) * centre.x + at(5) * centre.y + at(9) * centre.z + at(13),
      z: at(2) * centre.x + at(6) * centre.y + at(10) * centre.z + at(14),
    };
  }
  return entity.getPosition();
};

export const createShadowBudget = (options: {
  readonly root: Entity;
  readonly camera: Entity;
  /** Metres. Beyond this a caster contributes nothing to the map. */
  readonly distance?: number;
  /** Metres. A mesh smaller than this across every axis receives but does not cast. */
  readonly minExtent?: number;
  /** Per-object override, keyed by the id the entity was placed under. */
  readonly overrides?: ReadonlyMap<string, boolean>;
}): ShadowBudget => {
  const limit = options.distance ?? 45;
  const minExtent = options.minExtent ?? 0.6;
  const limitSquared = limit * limit;
  let casting = 0;
  // What each entity wanted before the budget touched it. Without this the rule
  // is one-way: a caster removed while the camera was far away could never come
  // back when the camera returned, so the budget could only be computed once.
  const initial = new Map<Entity & RenderNode, boolean>();

  const remember = (entity: Entity & RenderNode): void => {
    if (!initial.has(entity)) initial.set(entity, entity.render?.castShadows === true);
  };

  return {
    casting: () => casting,
    update: () => {
      // A world transform is only current once the tree has been walked, and the
      // first call here happens during boot, before any frame has synced them:
      // reading a stale matrix would put every caster at the origin.
      options.root.syncHierarchy();
      // Put every entity back where it started, then decide again from scratch.
      for (const [entity, wasCasting] of initial) {
        if (entity.render !== undefined) entity.render.castShadows = wasCasting;
      }
      const camera = options.camera.getPosition();
      casting = 0;
      options.root.forEach((node) => {
        const entity = node as Entity & RenderNode;
        if (entity.render === undefined) return;
        remember(entity);
        const position = casterCentre(entity);
        const distanceSquared =
          (position.x - camera.x) ** 2 + (position.y - camera.y) ** 2 + (position.z - camera.z) ** 2;
        // Subtractive only: this may take a caster away, never add one. Turning
        // casting on for something the scene had deliberately left out (the
        // ground plane, the sky dome) measured worse than doing nothing at all:
        // 790 shadow draws against 589.
        if (entity.render.castShadows !== true) return;
        if (distanceSquared > limitSquared) {
          entity.render.castShadows = false;
          return;
        }
        // Size rule, so the scene does not pay a shadow draw for every sandbag:
        // a mesh smaller than the threshold in every axis receives shadows but
        // does not cast one. The per-asset flag wins when an asset sets it.
        const override = options.overrides?.get(entity.name);
        if (override === false) {
          entity.render.castShadows = false;
          return;
        }
        if (override !== true) {
          let extent = 0;
          for (const instance of entity.render.meshInstances ?? []) {
            const half = (instance as { mesh?: { aabb?: { halfExtents?: { x: number; y: number; z: number } } } }).mesh?.aabb?.halfExtents;
            if (half === undefined) continue;
            extent = Math.max(extent, Math.min(half.x, half.y, half.z) * 2);
          }
          if (extent > 0 && extent < minExtent) {
            entity.render.castShadows = false;
            return;
          }
        }
        casting += 1;
      });
    },
  };
};

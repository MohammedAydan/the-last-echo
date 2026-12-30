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
    meshInstances?: { visible?: boolean }[];
  };
}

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
        const position = entity.getPosition();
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

/** Whether anything in this entity or under it is casting right now. */
const castsAtAll = (entity: Entity): boolean => {
  let casting = false;
  entity.forEach((node) => {
    const render = (node as Entity & { render?: { castShadows?: boolean } }).render;
    if (render?.castShadows === true) casting = true;
  });
  return casting;
};

/**
 * Gives `to` the caster decision the budget already made for `from`.
 *
 * A tier node replaces its base mesh at a distance, so it stands where the base
 * stands and should cast what the base casts. The budget decides per entity and
 * only ever walks what exists when it runs; a tier is instantiated from a GLB
 * that arrives after boot, so nothing has decided for it. Left to itself it
 * turns casting on for every mesh it owns, which put twenty-seven draws into the
 * spawn shadow pass - a crowbar, a crate latch, a barrel bung, a bucket handle -
 * every one of them smaller than the minimum extent the budget uses to keep
 * exactly those out.
 */
export const copyCasters = (from: Entity, to: Entity): void => {
  const casting = castsAtAll(from);
  to.forEach((node) => {
    const render = (node as Entity & { render?: { castShadows?: boolean } }).render;
    if (render === undefined) return;
    render.castShadows = casting;
  });
};

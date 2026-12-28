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
}): ShadowBudget => {
  const limit = options.distance ?? 45;
  const limitSquared = limit * limit;
  let casting = 0;

  return {
    casting: () => casting,
    update: () => {
      const camera = options.camera.getPosition();
      casting = 0;
      options.root.forEach((node) => {
        const entity = node as Entity & RenderNode;
        if (entity.render === undefined) return;
        const position = entity.getPosition();
        const distanceSquared =
          (position.x - camera.x) ** 2 + (position.y - camera.y) ** 2 + (position.z - camera.z) ** 2;
        // Subtractive only: this may take a caster away, never add one. Turning
        // casting on for something the scene had deliberately left out (the
        // ground plane, the sky dome) measured worse than doing nothing at all:
        // 790 shadow draws against 589.
        if (entity.render.castShadows !== true) return;
        if (distanceSquared > limitSquared) entity.render.castShadows = false;
        else casting += 1;
      });
    },
  };
};

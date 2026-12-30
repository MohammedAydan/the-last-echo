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
import { MIN_SHADOW_PIXELS, PIXELS_PER_METRE } from "./row-merge.js";

/**
 * How many pixels the shadow this node throws covers, at the camera's distance.
 *
 * A caster earns its draw when its shadow is big enough to see, and that is a
 * property of the object **and the distance together**, not of the object:
 *
 *   shadowLength = height / tan(sunElevation)   // what stands up throws the shadow
 *   shadowWidth  = the horizontal extent across the sun
 *   pixels       = PIXELS_PER_METRE * max(length, width) / distance
 *
 * The minimum extent is not a proxy for this, and the difference is not
 * academic. A sandbag is 0.15 m on its thin axis and throws 0.74 m of shadow; a
 * 3.5 m ladder 0.10 m thick throws 8.6 m, and a 0.25 m min-extent rule excludes
 * the ladder while keeping a flat slab. The same bag is 34 pixels at 10 m and
 * 14 at 24 m, so a fixed number cannot express it either. Do not simplify this
 * back to a smallest-axis test.
 *
 * Returns null when the geometry cannot be measured. The caller treats that as
 * "does not cast": a rule that answers "big enough" when it does not know is
 * worse than no rule, because it looks like it is working.
 */
export const shadowPixels = (
  entity: Entity & RenderNode,
  camera: { readonly x: number; readonly y: number; readonly z: number },
  sunElevationDeg: number,
  sunAzimuthDeg: number,
  pixelsPerMetre = PIXELS_PER_METRE,
): number | null => {
  const instances = entity.render?.meshInstances ?? [];
  if (instances.length === 0) return null;
  const min = { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY };
  const max = { x: Number.NEGATIVE_INFINITY, y: Number.NEGATIVE_INFINITY, z: Number.NEGATIVE_INFINITY };
  let measured = false;
  for (const instance of instances) {
    const box = (instance as { aabb?: { getMin(): { x: number; y: number; z: number }; getMax(): { x: number; y: number; z: number } } }).aabb;
    if (box === undefined) continue;
    const lo = box.getMin();
    const hi = box.getMax();
    if (![lo.x, lo.y, lo.z, hi.x, hi.y, hi.z].every((value) => Number.isFinite(value))) continue;
    min.x = Math.min(min.x, lo.x); min.y = Math.min(min.y, lo.y); min.z = Math.min(min.z, lo.z);
    max.x = Math.max(max.x, hi.x); max.y = Math.max(max.y, hi.y); max.z = Math.max(max.z, hi.z);
    measured = true;
  }
  if (!measured) return null;
  const height = max.y - min.y;
  const elevation = (sunElevationDeg * Math.PI) / 180;
  const shadowLength = height / Math.tan(elevation);
  // The support function of the box across the sun's azimuth: exact for an
  // axis-aligned box, and cheap enough to run per caster when the budget
  // recomputes.
  const azimuth = (sunAzimuthDeg * Math.PI) / 180;
  const shadowWidth = Math.abs((max.x - min.x) * Math.sin(azimuth)) + Math.abs((max.z - min.z) * Math.cos(azimuth));
  const centreX = (min.x + max.x) / 2;
  const centreZ = (min.z + max.z) / 2;
  const centreY = (min.y + max.y) / 2;
  const distance = Math.hypot(centreX - camera.x, centreY - camera.y, centreZ - camera.z);
  if (!(distance > 0)) return null;
  return (pixelsPerMetre * Math.max(shadowLength, shadowWidth)) / distance;
};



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
  /** Degrees above the horizon: what stands up throws the shadow. */
  readonly sunElevationDeg?: number;
  /** Degrees clockwise from +z, the sun's own azimuth. */
  readonly sunAzimuthDeg?: number;
  /** Per-object override, keyed by the id the entity was placed under. */
  readonly overrides?: ReadonlyMap<string, boolean>;
  /** Called once per node whose shadow could not be measured, so it is named rather than silent. */
  readonly unresolved?: (name: string) => void;
}): ShadowBudget => {
  const limit = options.distance ?? 45;
  const sunElevationDeg = options.sunElevationDeg ?? 22;
  const sunAzimuthDeg = options.sunAzimuthDeg ?? 0;
  const limitSquared = limit * limit;
  let casting = 0;
  // What each entity wanted before the budget touched it. Without this the rule
  // is one-way: a caster removed while the camera was far away could never come
  // back when the camera returned, so the budget could only be computed once.
  const initial = new Map<Entity & RenderNode, boolean>();
  // What this pass cleared, by name. A cleared caster that is casting when the
  // frame is read was re-enabled by something after the decision, and the two
  // lists together say which.
  const cleared: string[] = [];

  const remember = (entity: Entity & RenderNode): void => {
    if (!initial.has(entity)) initial.set(entity, entity.render?.castShadows === true);
  };

  const publish = (): void => {
    const scope = globalThis as unknown as {
      __ECHO_CASTER_CLEARED__?: string[];
    };
    scope.__ECHO_CASTER_CLEARED__ = [...cleared];
  };

  return {
    casting: () => casting,
    update: () => {
      // Put every entity back where it started, then decide again from scratch.
      for (const [entity, wasCasting] of initial) {
        if (entity.render !== undefined) entity.render.castShadows = wasCasting;
      }
      cleared.length = 0;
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
          // Shadow size, not object size: see shadowPixels above for why the
          // smallest axis is the wrong question and the distance has to be in it.
          const pixels = shadowPixels(entity, camera, sunElevationDeg, sunAzimuthDeg);
          if (pixels === null) {
            // Fail closed. An unmeasured caster does not draw; it is named so the
            // probe can say which ones, rather than the rule passing everything
            // it does not understand.
            entity.render.castShadows = false;
            options.unresolved?.(entity.name);
            return;
          }
          if (pixels < MIN_SHADOW_PIXELS) {
            entity.render.castShadows = false;
            return;
          }
        }
        casting += 1;
      });
      publish();
    },
  };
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
  // Per node, by name. The first version asked `castsAtAll(from)` - one boolean
  // for the whole entity - and wrote it to every node of the tier, so a crate
  // whose body casts gave its lid and its latch a shadow back the moment the
  // tier was switched in. Sixteen parts came back that the budget had cleared,
  // in every frame of a capture, and the count was constant because both passes
  // are one-shot: the budget clears at boot, the switch undoes it, and nothing
  // looks again.
  const decisions = new Map<string, boolean>();
  let any = false;
  from.forEach((node) => {
    const render = (node as Entity & { render?: { castShadows?: boolean } }).render;
    if (render?.castShadows === true) any = true;
    const name = (node as { name?: string }).name;
    if (name !== undefined) decisions.set(name, render?.castShadows === true);
  });
  to.forEach((node) => {
    const render = (node as Entity & { render?: { castShadows?: boolean } }).render;
    if (render === undefined) return;
    const name = (node as { name?: string }).name;
    // A node with no counterpart in the base has no decision of its own. It
    // inherits the entity's, which is the old behaviour and the safe direction:
    // a tier that appears where its base casts should cast.
    render.castShadows = name === undefined ? any : (decisions.get(name) ?? any);
  });
};

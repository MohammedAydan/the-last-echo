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

/**
 * What the size rule measured for one entity, and where the measurement came
 * from.
 *
 * `source` matters as much as the value: a part measured from the mesh's own
 * bounds, the instance's, or nothing at all are three different faults, and the
 * number alone cannot tell them apart. Published for the cost probe so a kept
 * caster can be explained by the frame rather than by an argument.
 */
export interface CasterMeasure {
  readonly extent: number;
  readonly source: "instance" | "mesh" | "unmeasured";
  /** The entity's parent name, so a part under a holder is visible as one. */
  readonly parent: string;
}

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
  // Every caster the size rule kept, with the number and its provenance, for the
  // cost probe to publish. Cleared each pass so it describes this frame.
  const measures = new Map<string, CasterMeasure>();
  // What this pass cleared, by name. A cleared caster that is casting when the
  // frame is read was re-enabled by something after the decision, and the two
  // lists together say which.
  const cleared: string[] = [];

  const remember = (entity: Entity & RenderNode): void => {
    if (!initial.has(entity)) initial.set(entity, entity.render?.castShadows === true);
  };

  const publish = (): void => {
    const scope = globalThis as unknown as {
      __ECHO_CASTER_MEASURES__?: Record<string, CasterMeasure>;
      __ECHO_CASTER_CLEARED__?: string[];
    };
    scope.__ECHO_CASTER_MEASURES__ = Object.fromEntries(measures);
    scope.__ECHO_CASTER_CLEARED__ = [...cleared];
  };

  return {
    casting: () => casting,
    update: () => {
      // Put every entity back where it started, then decide again from scratch.
      for (const [entity, wasCasting] of initial) {
        if (entity.render !== undefined) entity.render.castShadows = wasCasting;
      }
      measures.clear();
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
          // The extent comes from the instance's own bounds, not from
          // `mesh.aabb`. A mesh that has never been drawn carries an empty
          // bounding box - half extents of zero - so reading it reports every
          // unrendered prop as zero-sized and the rule then does the opposite of
          // its job: `extent > 0` is false, the caster is kept, and a crate latch
          // goes on casting a shadow. The instance's AABB is computed on demand
          // from the mesh and the node's transform, so it is a measurement
          // whenever it is asked for.
          let extent = Number.POSITIVE_INFINITY;
          let source: CasterMeasure["source"] = "unmeasured";
          for (const instance of entity.render.meshInstances ?? []) {
            const typed = instance as {
              aabb?: { halfExtents?: { x: number; y: number; z: number } };
              mesh?: { aabb?: { halfExtents?: { x: number; y: number; z: number } } };
            };
            const measured = [
              ["instance", typed.aabb?.halfExtents],
              ["mesh", typed.mesh?.aabb?.halfExtents],
            ] as const;
            for (const [from, half] of measured) {
              if (half === undefined) continue;
              const smallest = Math.min(Math.abs(half.x), Math.abs(half.y), Math.abs(half.z)) * 2;
              // A flat zero on every axis is an unmeasured bound, not a size: the
              // rule must not read it as "small enough to stop casting".
              if (!Number.isFinite(smallest) || smallest <= 0) continue;
              if (smallest < extent) {
                extent = smallest;
                source = from;
              }
            }
          }
          if (source !== "unmeasured") {
            measures.set(entity.name ?? "unnamed", {
              extent,
              source,
              parent: (entity as unknown as { parent?: { name?: string } }).parent?.name ?? "",
            });
          }
          // Nothing measurable: keep the caster rather than guess it away.
          if (source !== "unmeasured" && extent < minExtent) {
            entity.render.castShadows = false;
            cleared.push(entity.name ?? "unnamed");
            return;
          }
        }
        casting += 1;
      });
      publish();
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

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
  readonly source: "instance" | "mesh" | "registry" | "unmeasured";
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
  /** Metres. A hard floor: a part this small casts nothing at any distance. */
  readonly minExtent?: number;
  /**
   * Metres of ground one shadow-map texel covers.
   *
   * The sun's map is orthographic, so this is a world size and does not change
   * with distance: a 0.15 m part is 4.7 texels whether it is at 2 m or 30 m. It
   * is the second half of the rule - the part has to be representable in the map
   * at all - and it is why the distance test below is about screen pixels and
   * not about texels.
   */
  readonly shadowTexelMetres?: number;
  /** A part narrower than this many texels cannot be represented in the map. */
  readonly minTexels?: number;
  /** Screen pixels the part's own size covers at the distance it is drawn from. */
  readonly minScreenPixels?: number;
  /** The frame's height in pixels, and the camera's vertical field of view. */
  readonly viewportHeight?: number;
  readonly fovDegrees?: number;
  /** Per-object override, keyed by the id the entity was placed under. */
  readonly overrides?: ReadonlyMap<string, boolean>;
  /**
   * The asset's own size in metres, keyed by the id the entity was placed under.
   *
   * The registry measures it from the shipped GLB's POSITION accessors, so it is
   * a measurement of the file rather than a guess. It is the fallback for a
   * caster with no instance bound to give - a prop that has not been drawn yet
   * has none - because failing open there keeps a caster nothing can see.
   */
  readonly extents?: ReadonlyMap<string, number>;
}): ShadowBudget => {
  const limit = options.distance ?? 45;
  const minExtent = options.minExtent ?? 0.6;
  const limitSquared = limit * limit;
  // Two texels is the smallest thing the map can hold as a shape rather than as
  // a smudge of PCF taps.
  const texelFloor = (options.minTexels ?? 2) * (options.shadowTexelMetres ?? 0.032);
  const floor = Math.max(minExtent, texelFloor);
  const minScreenPixels = options.minScreenPixels ?? 2;
  const viewportHeight = options.viewportHeight ?? 900;
  const pixelsPerMetreAtOneMetre = viewportHeight / (2 * Math.tan(((options.fovDegrees ?? 60) * Math.PI) / 360));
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
  // Casters that had neither an instance bound nor a registry size. They stay,
  // because a guess is worse than a draw, and they are named so a fallback that
  // did not reach them is visible instead of silent.
  const unmeasured: string[] = [];
  let lastUnmeasured = "";

  // A caster is usually a mesh under the entity that placed it: the entity
  // carries the level's id and the mesh carries the model's own name, so a
  // lookup by the node's own name alone would miss every prop whose model names
  // its meshes. Walk up to the placement instead - and through the `lod:`
  // holder a tiered prop is moved under - so the registry size is found where it
  // was keyed.
  const extentFor = (entity: Entity): number | undefined => {
    const extents = options.extents;
    if (extents === undefined) return undefined;
    let node: Entity | null = entity;
    for (let depth = 0; node !== null && depth < 4; depth += 1) {
      const name: string = node.name ?? "";
      const direct = extents.get(name);
      if (direct !== undefined) return direct;
      if (name.startsWith("lod:")) {
        const viaHolder = extents.get(name.slice(4));
        if (viaHolder !== undefined) return viaHolder;
      }
      node = (node as unknown as { parent?: Entity | null }).parent ?? null;
    }
    return undefined;
  };

  const remember = (entity: Entity & RenderNode): void => {
    if (!initial.has(entity)) initial.set(entity, entity.render?.castShadows === true);
  };

  const publish = (): void => {
    const scope = globalThis as unknown as {
      __ECHO_CASTER_MEASURES__?: Record<string, CasterMeasure>;
      __ECHO_CASTER_CLEARED__?: string[];
      __ECHO_CASTER_UNMEASURED__?: string[];
    };
    scope.__ECHO_CASTER_MEASURES__ = Object.fromEntries(measures);
    scope.__ECHO_CASTER_CLEARED__ = [...cleared];
    scope.__ECHO_CASTER_UNMEASURED__ = [...unmeasured];
    const key = [...unmeasured].sort().join("|");
    if (key !== lastUnmeasured) {
      lastUnmeasured = key;
      if (unmeasured.length > 0) {
        console.warn(
          `shadow budget: ${unmeasured.length} caster(s) have no instance bound and no registry size, so they cast unmeasured: ${key}`,
        );
      }
    }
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
      unmeasured.length = 0;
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
          // The registry's own bounds are a measurement of the file, and this
          // entity was placed from that asset, so they are the size it has when
          // nothing else can say. The instance AABB is the better number when it
          // exists; this is what stops the rule failing open when it does not.
          if (source === "unmeasured") {
            const registered = extentFor(entity);
            if (registered !== undefined && registered > 0) {
              extent = registered;
              source = "registry";
            }
          }
          if (source !== "unmeasured") {
            measures.set(entity.name ?? "unnamed", {
              extent,
              source,
              parent: (entity as unknown as { parent?: { name?: string } }).parent?.name ?? "",
            });
          }
          // Nothing measurable at all: keep the caster rather than guess it
          // away, and name it so a fallback that did not reach it shows.
          if (source === "unmeasured") {
            unmeasured.push(entity.name ?? "unnamed");
          } else {
            const metres = Math.sqrt(distanceSquared);
            // The part's own size, in screen pixels, at the distance it is drawn
            // from. This is the half of the rule that distance can answer: a
            // 0.15 m part is 4.7 shadow texels wherever it stands, but it is 12
            // pixels at 8 m and 3 at 32 m, and a shadow a few pixels across is
            // not a shadow anyone reads.
            const pixels = (extent * pixelsPerMetreAtOneMetre) / Math.max(metres, 0.001);
            if (extent < floor || pixels < minScreenPixels) {
              entity.render.castShadows = false;
              cleared.push(entity.name ?? "unnamed");
              return;
            }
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

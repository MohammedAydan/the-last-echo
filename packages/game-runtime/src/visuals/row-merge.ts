/**
 * One draw for the sandbag rows, past the distance where the individual bags
 * stop being separable.
 *
 * Eighty-six bags are eighty-six forward draws and eighty-six shadow casters for
 * what reads as one object on the pit lip. They were deliberately kept out of
 * the static merge: their own contact shadows are what make a bag a bag, and a
 * welded row loses the gaps between them.
 *
 * So the row keeps both forms. Near the camera it is the individual bags, with
 * their own shadows. Past the merge distance it is one mesh per material with a
 * single caster, which is a batching change and nothing else: the same
 * geometry, the same triangles, drawn fewer times.
 *
 * There is no level-of-detail argument here and there should not be one. The
 * bags are 350 triangles and tierless - the asset library deleted their tiers
 * because the retopo made them unnecessary - so a "far variant" built from the
 * same mesh has zero deviation, and a silhouette law applied to zero deviation
 * says switch immediately. What actually decides the distance is the shadow: a
 * bag's contact shadow is about ten centimetres across, and once that is under
 * three pixels the gaps between bags and the shadows in them are gone from the
 * image, so the individual bags are paying for detail nobody can see.
 *
 *   667 px/m x 0.10 m / 3 px = 22.2 m
 *
 * Hysteresis keeps a camera resting near the threshold from swapping every
 * frame: out at d, back at 0.85 d.
 */
import { Entity, MeshInstance, type Application } from "playcanvas";
import { mergeStaticGroup } from "./static-merge.js";

/** The projection scale at 1600x900 and a 68 degree vertical field of view. */
export const PIXELS_PER_METRE = 667;

/** A bag's contact shadow, in metres: what the merge distance is measured against. */
export const BAG_SHADOW_METRES = 0.1;

/** The smallest shadow still worth drawing as its own: under this it is one smudge. */
export const MIN_SHADOW_PIXELS = 3;

/** Where a row becomes one draw: 22.2 m for the shadow above. */
export const ROW_MERGE_DISTANCE = (PIXELS_PER_METRE * BAG_SHADOW_METRES) / MIN_SHADOW_PIXELS;

/** Where the near row comes back: this fraction of the merge distance. */
export const HYSTERESIS = 0.85;

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Distance from `camera` to the nearest bag, less `radius` so a bag is measured to its surface. */
export const nearestDistance = (camera: Vec3Like, points: readonly Vec3Like[], radius = 0): number => {
  let nearest = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const distance = Math.hypot(point.x - camera.x, point.y - camera.y, point.z - camera.z);
    if (distance < nearest) nearest = distance;
  }
  if (!Number.isFinite(nearest)) return Number.POSITIVE_INFINITY;
  return Math.max(0, nearest - radius);
};

/** Which form of a row to draw, given the distance and which one is drawn now. */
export const useMergedRow = (distance: number, out: number, currentlyMerged: boolean): boolean => {
  if (out <= 0) return true;
  if (currentlyMerged) return distance > out * HYSTERESIS;
  return distance > out;
};

/** What the switch turns on and off. An interface so the logic is testable without a device. */
export interface RowForms {
  setNearVisible(visible: boolean): void;
  setMergedVisible(visible: boolean): void;
}

export interface RowSwitch {
  /** Feed the camera position; returns which form is drawn now. */
  update(camera: Vec3Like): boolean;
  /** True while the merged row is drawn. */
  isMerged(): boolean;
}

/**
 * The switch for one row. Starts with the individual bags drawn and the merged
 * row hidden: a boot that draws both for a frame is a boot that measures twice.
 */
export const createRowSwitch = (
  forms: RowForms,
  points: readonly Vec3Like[],
  out: number = ROW_MERGE_DISTANCE,
  radius = 0,
): RowSwitch => {
  let merged = false;
  forms.setMergedVisible(false);
  forms.setNearVisible(true);
  return {
    update(camera: Vec3Like): boolean {
      const next = useMergedRow(nearestDistance(camera, points, radius), out, merged);
      if (next !== merged) {
        merged = next;
        forms.setNearVisible(!merged);
        forms.setMergedVisible(merged);
      }
      return merged;
    },
    isMerged(): boolean {
      return merged;
    },
  };
};

/**
 * Merges copies of `members` into one mesh per material under `root`, and leaves
 * the result hidden. The originals are untouched: this is the row's second form,
 * not a replacement for it.
 *
 * Every merged instance casts a shadow. A far row that stopped casting would
 * drop a shadow the eye can see from the far side of the site, and the whole
 * reason these bags were never welded is that their shadow is the thing that
 * puts them on the lip of the pit rather than painted onto it.
 */
export const buildMergedRow = (app: Application, root: Entity, name: string, members: readonly Entity[]): Entity | null => {
  if (members.length === 0) return null;
  const group = new Entity(name);
  root.addChild(group);
  for (const member of members) {
    const world = member.getWorldTransform();
    const node = new Entity(`merged-source:${member.name}`);
    const render = (member as Entity & { render?: { meshInstances?: readonly MeshInstance[] } }).render;
    const instance = render?.meshInstances?.[0];
    if (instance === undefined || instance.mesh === null || instance.material === null) {
      node.destroy();
      continue;
    }
    // A copy shares the mesh and the material: the far row is the same geometry,
    // so nothing is duplicated in memory and nothing can drift from the original.
    const copy = new MeshInstance(instance.mesh, instance.material);
    copy.castShadow = true;
    copy.receiveShadow = instance.receiveShadow;
    node.addComponent("render", { meshInstances: [copy] } as never);
    node.setPosition(world.getTranslation());
    node.setEulerAngles(world.getEulerAngles());
    node.setLocalScale(world.getScale());
    group.addChild(node);
  }
  // One chunk for the whole row: the row is already one object in the frame, and
  // chunking it would add back the draws the merge exists to remove.
  mergeStaticGroup(app, group, { chunkSize: 1000 });
  if (group.children.length === 0) {
    group.destroy();
    return null;
  }
  group.enabled = false;
  return group;
};

/** The world pivots of a row's bags, for the switch's distance test. */
export const rowPivots = (members: readonly { getPosition(): Vec3Like }[]): Vec3Like[] => members.map((member) => member.getPosition());

/**
 * Turns casting off on every mesh instance under a welded row, and returns how
 * many flags it cleared.
 *
 * The individual row does not cast. A bag is 0.15 m thick, the shadow budget's
 * size rule clears anything under 0.6 m in every axis, and the measured spawn
 * frame says so: 86 forward draws from the row and not one shadow draw. A weld
 * has to reproduce that, not improve on it.
 *
 * Left to itself it would not. `mergeStaticGroup` copies the source instance's
 * `castShadows`, that flag is read before the shadow budget runs, and the budget
 * is subtractive: it only ever clears a component that is already true and
 * skips every other node. So a welded row built without this casts a shadow the
 * eighty-six bags never cast, and a band of shade appears on the pit lip that
 * nothing in the frame accounts for.
 */
export const suppressRowCasters = (group: Entity): number => {
  let cleared = 0;
  group.forEach((node) => {
    const render = (node as Entity & { render?: { castShadows?: boolean; meshInstances?: readonly MeshInstance[] } }).render;
    if (render === undefined) return;
    if (render.castShadows === true) {
      render.castShadows = false;
      cleared += 1;
    }
    for (const instance of render.meshInstances ?? []) {
      if (instance.castShadows !== true) continue;
      instance.castShadows = false;
      cleared += 1;
    }
  });
  return cleared;
};

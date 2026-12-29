/**
 * Adam, as a body.
 *
 * The game had a camera and no one in it: the eye moved through the site and
 * there was no person walking. This is that person. It is **provisional**: the
 * repository carries no rigged character asset, so the figure is built from
 * primitives and posed by `@echo/gameplay`'s gait functions. A scanned, rigged
 * Adam replaces this file and nothing else.
 *
 * Why primitives and not a placeholder box: a figure reads as a person through
 * its proportions, its silhouette and the way its weight shifts, not through
 * polygon count. The measurements below are Adam's, from the story bible: 31
 * years old, medium build, 1.78 m, cotton shirt, light jacket, work trousers,
 * field boots. The joint hierarchy is the same one a skinned rig would use, so
 * the pose code survives the swap.
 *
 * Every part casts and receives shadows. On the night this was written the
 * scene's shadow pass had a separate fault (#124), so the figure stands on sand
 * without a shadow until that lands; the flags here are correct so it gets its
 * contact for free when it does.
 */
import { Color, Entity, StandardMaterial, Vec2, type Application, type Material, type RenderComponent } from "playcanvas";
import type { JointPose } from "@echo/gameplay";
import { colourTexture, normalTexture, sampleField, type Rgb } from "./textures.js";

/**
 * Adam's measurements, in metres. They are the whole reason the figure reads as
 * an adult man rather than a stack of shapes: eye height 1.70, hip 0.98, and
 * limb lengths that sum to 1.78 standing.
 */
export const BODY = {
  height: 1.78,
  hipY: 0.98,
  thigh: 0.44,
  shin: 0.42,
  hipWidth: 0.11,
  shoulderY: 0.42,
  shoulderWidth: 0.20,
  upperArm: 0.30,
  foreArm: 0.28,
  headY: 0.58,
} as const;

/** A periodic noise field: periodic in u and v, so the map tiles without a seam. */
const periodic = (u: number, v: number): number => {
  const a = Math.sin((u * 3 + v * 1) * Math.PI * 2);
  const b = Math.sin((v * 5 - u * 2) * Math.PI * 2);
  const c = Math.sin((u * 11 + v * 7) * Math.PI * 2);
  return 0.5 + (a * 0.22 + b * 0.16 + c * 0.09);
};

/**
 * Woven cloth. Two sine trains at right angles are the warp and the weft; the
 * periodic grain on top is the slub of a cotton that has been washed a hundred
 * times. `threads` is how many per tile, which is what sets the weave's scale on
 * the body.
 */
const weave = (threads: number, slub: number) => (u: number, v: number): number => {
  const warp = Math.sin(u * Math.PI * 2 * threads);
  const weft = Math.sin(v * Math.PI * 2 * threads);
  return 0.5 + warp * weft * 0.18 + (periodic(u, v) - 0.5) * slub;
};

/** Leather: a fine grain with no weave, and a scuff that runs with the grain. */
const leather = (u: number, v: number): number => {
  const grain = Math.sin((u * 37 + v * 23) * Math.PI * 2) * 0.5 + 0.5;
  return 0.42 + grain * 0.22 + (periodic(u * 3, v * 3) - 0.5) * 0.4;
};

/** Skin: close to flat, with just enough break-up to catch a grazing sun. */
const skin = (u: number, v: number): number => 0.5 + (periodic(u * 4, v * 4) - 0.5) * 0.25;

interface ClothSpec {
  readonly base: Rgb;
  /** How much the weave moves the colour, 0..1. */
  readonly variation: number;
  readonly threads: number;
  readonly slub: number;
  readonly gloss: number;
  readonly normalStrength: number;
  readonly height?: (u: number, v: number) => number;
}

const CLOTH: Readonly<Record<string, ClothSpec>> = {
  // Washed cotton shirt, the light warm grey a field shirt goes after a season.
  shirt: { base: [214, 205, 188], variation: 0.16, threads: 34, slub: 0.5, gloss: 0.16, normalStrength: 2.2 },
  // The light canvas jacket, a shade heavier and a shade darker than the shirt.
  jacket: { base: [156, 142, 118], variation: 0.2, threads: 22, slub: 0.7, gloss: 0.12, normalStrength: 2.8 },
  // Work trousers: dust-coloured, coarse, and visibly not the shirt.
  trousers: { base: [98, 92, 74], variation: 0.22, threads: 26, slub: 0.8, gloss: 0.14, normalStrength: 2.6 },
  boots: { base: [56, 43, 33], variation: 0.3, threads: 1, slub: 1, gloss: 0.4, normalStrength: 1.4, height: leather },
  skin: { base: [186, 146, 116], variation: 0.1, threads: 1, slub: 0.2, gloss: 0.34, normalStrength: 0.5, height: skin },
  hair: { base: [28, 22, 19], variation: 0.35, threads: 48, slub: 1, gloss: 0.28, normalStrength: 2.4 },
  satchel: { base: [92, 68, 46], variation: 0.3, threads: 1, slub: 1, gloss: 0.3, normalStrength: 1.6, height: leather },
};

const makeCloth = (app: Application, spec: ClothSpec): StandardMaterial => {
  const size = 256;
  const heights = sampleField(size, spec.height ?? weave(spec.threads, spec.slub));
  const base = spec.base;
  const colour = colourTexture(app, size, heights, (height) => {
    const scale = 1 + (height - 0.5) * 2 * spec.variation;
    return [base[0] * scale, base[1] * scale, base[2] * scale] as Rgb;
  });
  const material = new StandardMaterial();
  material.useMetalness = true;
  material.metalness = 0;
  material.gloss = spec.gloss;
  material.diffuse = new Color(1, 1, 1);
  material.diffuseMap = colour;
  material.diffuseMapTiling = new Vec2(1, 1);
  material.normalMap = normalTexture(app, size, heights, spec.normalStrength);
  material.normalMapTiling = new Vec2(1, 1);
  material.update();
  return material;
};

export interface PlayerBody {
  readonly root: Entity;
  /** Parts the figure is made of, for tests and for a capture to count. */
  readonly partCount: number;
  update(pose: JointPose): void;
  /**
   * In first person the head is hidden: an eye inside a skull renders the inside
   * of a sphere. Everything else stays, so looking down shows a chest, arms and
   * boots where a person expects them.
   */
  setFirstPerson(firstPerson: boolean): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

interface Joints {
  readonly pelvis: Entity;
  readonly torso: Entity;
  readonly head: Entity;
  readonly leftThigh: Entity;
  readonly leftKnee: Entity;
  readonly leftAnkle: Entity;
  readonly rightThigh: Entity;
  readonly rightKnee: Entity;
  readonly rightAnkle: Entity;
  readonly leftShoulder: Entity;
  readonly leftElbow: Entity;
  readonly rightShoulder: Entity;
  readonly rightElbow: Entity;
}

const DEGREES = 180 / Math.PI;

export const createPlayerBody = (app: Application, parent: Entity): PlayerBody => {
  const materials: StandardMaterial[] = [];
  const cloth = (name: keyof typeof CLOTH): StandardMaterial => {
    const spec = CLOTH[name];
    if (spec === undefined) throw new Error(`no cloth named ${name}`);
    const material = makeCloth(app, spec);
    materials.push(material);
    return material;
  };

  const shirt = cloth("shirt");
  const jacket = cloth("jacket");
  const trousers = cloth("trousers");
  const boots = cloth("boots");
  const skinMaterial = cloth("skin");
  const hair = cloth("hair");
  const satchel = cloth("satchel");

  const root = new Entity("player-body");
  parent.addChild(root);

  let parts = 0;
  const limb = (
    owner: Entity,
    name: string,
    type: "capsule" | "box" | "sphere",
    size: readonly [number, number, number],
    position: readonly [number, number, number],
    material: Material,
  ): Entity => {
    const entity = new Entity(name);
    entity.addComponent("render", { type, material });
    entity.setLocalScale(size[0], size[1], size[2]);
    entity.setLocalPosition(position[0], position[1], position[2]);
    owner.addChild(entity);
    const render = (entity as Entity & { render?: RenderComponent }).render;
    if (render !== undefined) {
      render.castShadows = true;
      render.receiveShadows = true;
    }
    parts += 1;
    return entity;
  };

  const joint = (owner: Entity, name: string, position: readonly [number, number, number]): Entity => {
    const entity = new Entity(name);
    entity.setLocalPosition(position[0], position[1], position[2]);
    owner.addChild(entity);
    return entity;
  };

  // --- pelvis and torso -----------------------------------------------------
  const pelvis = joint(root, "pelvis", [0, BODY.hipY, 0]);
  limb(pelvis, "hips", "capsule", [0.30, 0.26, 0.21], [0, 0.02, 0], trousers);

  const torso = joint(pelvis, "torso", [0, 0.07, 0]);
  limb(torso, "abdomen", "capsule", [0.29, 0.26, 0.20], [0, 0.11, 0], shirt);
  limb(torso, "chest", "capsule", [0.35, 0.34, 0.23], [0, 0.28, -0.005], shirt);
  // The jacket is open at the front: two panels and a back, not a shell. A
  // closed shell over a shirt is a coat, and Adam wears a light jacket.
  limb(torso, "jacket-left", "box", [0.055, 0.46, 0.24], [-0.165, 0.24, 0], jacket);
  limb(torso, "jacket-right", "box", [0.055, 0.46, 0.24], [0.165, 0.24, 0], jacket);
  limb(torso, "jacket-back", "box", [0.34, 0.46, 0.05], [0, 0.24, 0.125], jacket);
  limb(torso, "jacket-collar", "box", [0.26, 0.06, 0.20], [0, 0.45, 0.02], jacket);
  // The strap of a field satchel, right shoulder to left hip, and the bag itself.
  const strap = limb(torso, "satchel-strap", "box", [0.045, 0.62, 0.035], [-0.02, 0.2, -0.105], satchel);
  strap.setLocalEulerAngles(0, 0, 26);
  limb(torso, "satchel", "box", [0.24, 0.2, 0.1], [-0.19, -0.06, 0.02], satchel);

  const neck = joint(torso, "neck", [0, 0.46, 0]);
  limb(neck, "neck-mesh", "capsule", [0.085, 0.11, 0.085], [0, 0.03, 0], skinMaterial);

  const head = joint(neck, "head", [0, 0.09, 0]);
  limb(head, "skull", "sphere", [0.175, 0.215, 0.195], [0, 0.055, 0], skinMaterial);
  limb(head, "jaw", "sphere", [0.15, 0.13, 0.17], [0, -0.015, -0.012], skinMaterial);
  limb(head, "nose", "box", [0.035, 0.05, 0.05], [0, 0.02, -0.096], skinMaterial);
  limb(head, "ear-left", "sphere", [0.03, 0.055, 0.04], [-0.088, 0.045, 0.005], skinMaterial);
  limb(head, "ear-right", "sphere", [0.03, 0.055, 0.04], [0.088, 0.045, 0.005], skinMaterial);
  // Short dark hair: a cap that follows the skull and stops above the ears.
  limb(head, "hair", "sphere", [0.183, 0.15, 0.20], [0, 0.093, 0.012], hair);
  limb(head, "hair-back", "sphere", [0.17, 0.13, 0.10], [0, 0.06, 0.075], hair);

  // --- arms -----------------------------------------------------------------
  const arm = (side: "left" | "right"): { shoulder: Entity; elbow: Entity } => {
    const sign = side === "left" ? -1 : 1;
    const shoulder = joint(torso, `${side}-shoulder`, [sign * BODY.shoulderWidth, BODY.shoulderY, 0]);
    limb(shoulder, `${side}-deltoid`, "sphere", [0.115, 0.13, 0.12], [0, -0.01, 0], jacket);
    limb(shoulder, `${side}-upper-arm`, "capsule", [0.098, BODY.upperArm, 0.098], [0, -0.15, 0], jacket);
    const elbow = joint(shoulder, `${side}-elbow`, [0, -BODY.upperArm, 0]);
    limb(elbow, `${side}-fore-arm`, "capsule", [0.086, BODY.foreArm, 0.086], [0, -0.14, 0], shirt);
    limb(elbow, `${side}-hand`, "sphere", [0.082, 0.11, 0.07], [0, -0.30, -0.005], skinMaterial);
    return { shoulder, elbow };
  };
  const leftArm = arm("left");
  const rightArm = arm("right");

  // --- legs -----------------------------------------------------------------
  const leg = (side: "left" | "right"): { thigh: Entity; knee: Entity; ankle: Entity } => {
    const sign = side === "left" ? -1 : 1;
    const thigh = joint(pelvis, `${side}-thigh`, [sign * BODY.hipWidth, -0.02, 0]);
    limb(thigh, `${side}-thigh-mesh`, "capsule", [0.145, BODY.thigh, 0.145], [0, -BODY.thigh / 2, 0], trousers);
    const knee = joint(thigh, `${side}-knee`, [0, -BODY.thigh, 0]);
    limb(knee, `${side}-shin`, "capsule", [0.118, BODY.shin, 0.118], [0, -BODY.shin / 2, 0], trousers);
    const ankle = joint(knee, `${side}-ankle`, [0, -BODY.shin, 0]);
    // The sole sits exactly on the root, which is the ground: the leg is
    // 0.44 + 0.42 to the ankle, so the boot adds the remaining 0.12 of the hip's
    // 0.98 m. A boot that ends at 0.10 leaves the figure floating two
    // centimetres, which is visible as a shadow-less gap and reads as a bug.
    limb(ankle, `${side}-boot`, "box", [0.115, 0.12, 0.27], [0, -0.06, -0.045], boots);
    limb(ankle, `${side}-boot-heel`, "box", [0.10, 0.05, 0.09], [0, -0.085, 0.02], boots);
    return { thigh, knee, ankle };
  };
  const leftLeg = leg("left");
  const rightLeg = leg("right");

  const joints: Joints = {
    pelvis,
    torso,
    head,
    leftThigh: leftLeg.thigh,
    leftKnee: leftLeg.knee,
    leftAnkle: leftLeg.ankle,
    rightThigh: rightLeg.thigh,
    rightKnee: rightLeg.knee,
    rightAnkle: rightLeg.ankle,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
  };

  // What first person hides. The neck stays: a headless figure whose neck ends
  // in nothing is visible when you look straight down.
  const hiddenInFirstPerson = [head];

  const api: PlayerBody = {
    root,
    partCount: parts,
    update: (pose) => {
      joints.pelvis.setLocalPosition(0, BODY.hipY + pose.pelvisY, 0);
      joints.pelvis.setLocalEulerAngles(0, 0, pose.pelvisRoll * DEGREES);
      joints.torso.setLocalEulerAngles(pose.torsoLean * DEGREES, pose.torsoTwist * DEGREES, 0);
      joints.head.setLocalEulerAngles(pose.headPitch * DEGREES, 0, 0);

      joints.leftThigh.setLocalEulerAngles(pose.leftThigh * DEGREES, 0, 0);
      // Flexion bends the shin back, which is a negative rotation about X for a
      // limb that hangs down: see the convention note in gait.ts.
      joints.leftKnee.setLocalEulerAngles(-pose.leftKnee * DEGREES, 0, 0);
      joints.leftAnkle.setLocalEulerAngles(pose.leftAnkle * DEGREES, 0, 0);
      joints.rightThigh.setLocalEulerAngles(pose.rightThigh * DEGREES, 0, 0);
      joints.rightKnee.setLocalEulerAngles(-pose.rightKnee * DEGREES, 0, 0);
      joints.rightAnkle.setLocalEulerAngles(pose.rightAnkle * DEGREES, 0, 0);

      joints.leftShoulder.setLocalEulerAngles(pose.leftShoulder * DEGREES, 0, 0);
      joints.leftElbow.setLocalEulerAngles(pose.leftElbow * DEGREES, 0, 0);
      joints.rightShoulder.setLocalEulerAngles(pose.rightShoulder * DEGREES, 0, 0);
      joints.rightElbow.setLocalEulerAngles(pose.rightElbow * DEGREES, 0, 0);
    },
    setFirstPerson: (firstPerson) => {
      for (const entity of hiddenInFirstPerson) entity.enabled = !firstPerson;
    },
    setVisible: (visible) => {
      root.enabled = visible;
    },
    dispose: () => {
      root.destroy();
      for (const material of materials) material.destroy();
    },
  };

  return api;
};

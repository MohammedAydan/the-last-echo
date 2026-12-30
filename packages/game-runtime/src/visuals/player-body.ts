/**
 * Adam, as a body.
 *
 * The game had a camera and no one in it: the eye moved through the site and
 * there was no person walking. This is that person. It is **provisional**: the
 * repository carries no rigged character asset, so the figure is built here from
 * surfaces of revolution and posed by `@echo/gameplay`'s gait functions. A
 * scanned, rigged Adam replaces this file and nothing else.
 *
 * ## Volume before detail
 *
 * The first version of this file was built from boxes and non-uniformly scaled
 * spheres. It read, in the first frame anyone rendered, as flat panels carrying
 * a pattern: a torso like a board, arms like two strips of the same width,
 * a head too small on a neck that was not there. The lesson is the one in the
 * brief: **a person is volumes carrying cloth, and cloth is not a print.** So
 * every part below is a lofted surface with rings at the places a body has
 * them — a waist, a chest, a shoulder, an elbow, a calf — and every material's
 * weave is scaled to the surface it sits on, not pasted once over the mesh.
 *
 * ## The proportions, and where they came from
 *
 * Anthropometric means for an adult male of 1.78 m (Drillis & Contini segment
 * ratios; the same figures any character artist works from):
 *
 * | segment | metres | note |
 * |---|---|---|
 * | stature | 1.78 | the story bible's Adam |
 * | head length | 0.232 | 1/7.7 of stature: seven and a half heads is an adult |
 * | head breadth | 0.155 | |
 * | neck length | 0.09 | visible above the collar, which is what a neck is for |
 * | biacromial (shoulder) breadth | 0.42 | measured across the deltoids |
 * | chest breadth / depth | 0.35 / 0.23 | |
 * | waist breadth / depth | 0.28 / 0.20 | a waist is narrower than a chest; a box has none |
 * | hip breadth | 0.34 | |
 * | upper arm | 0.32 | shoulder joint to elbow |
 * | forearm | 0.26 | elbow to wrist |
 * | hand | 0.19 | |
 * | thigh | 0.44 | hip joint to knee; the gait code's own number |
 * | shin | 0.42 | knee to ankle; the gait code's own number |
 * | foot | 0.26 | heel to toe |
 * | hip joint height | 0.98 | 0.44 + 0.42 + the 0.12 boot that puts the sole on the ground |
 *
 * Every part casts and receives shadows. On the night this was written the
 * scene's shadow pass had a separate fault (#124), so the figure stands on sand
 * without a contact shadow until that lands; the flags here are correct so it
 * gets its shadow for free when it does.
 */
import { Color, Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, Vec2, type Application, type Material, type RenderComponent } from "playcanvas";
import type { JointPose } from "@echo/gameplay";
import { colourTexture, normalTexture, sampleField, type Rgb } from "./textures.js";
import { handSurface, loft, type SurfaceMesh } from "./loft.js";

export const BODY = {
  height: 1.78,
  hipY: 0.98,
  thigh: 0.44,
  shin: 0.42,
  hipWidth: 0.095,
  shoulderY: 0.42,
  shoulderWidth: 0.185,
  upperArm: 0.32,
  foreArm: 0.26,
  headY: 0.58,
} as const;

/** Metres of fabric per repeat of the weave. The number belongs to the cloth. */
const WEAVE_METRES = 0.09;

// --- mesh building ---------------------------------------------------------

// --- cloth ----------------------------------------------------------------

/** A periodic noise field: periodic in u and v, so the map tiles without a seam. */
const periodic = (u: number, v: number): number => {
  const a = Math.sin((u * 3 + v * 1) * Math.PI * 2);
  const b = Math.sin((v * 5 - u * 2) * Math.PI * 2);
  const c = Math.sin((u * 11 + v * 7) * Math.PI * 2);
  return 0.5 + (a * 0.22 + b * 0.16 + c * 0.09);
};

/**
 * Woven cloth. Two sine trains at right angles are the warp and the weft; the
 * periodic grain on top is the slub of a cotton washed a hundred times.
 *
 * `threads` is per *tile*, and the tile is `WEAVE_METRES` of real fabric, so the
 * weave has a physical size on every part it is used on. Pasting one tile across
 * a whole torso is what turned a shirt into a plaid panel: the pattern stopped
 * being cloth and became a print.
 */
const weave = (threads: number, slub: number) => (u: number, v: number): number => {
  const warp = Math.sin(u * Math.PI * 2 * threads);
  const weft = Math.sin(v * Math.PI * 2 * threads);
  return 0.5 + warp * weft * 0.18 + (periodic(u, v) - 0.5) * slub;
};

const leather = (u: number, v: number): number => {
  const grain = Math.sin((u * 37 + v * 23) * Math.PI * 2) * 0.5 + 0.5;
  return 0.42 + grain * 0.22 + (periodic(u * 3, v * 3) - 0.5) * 0.4;
};

const skin = (u: number, v: number): number => 0.5 + (periodic(u * 4, v * 4) - 0.5) * 0.25;

interface ClothSpec {
  readonly base: Rgb;
  readonly variation: number;
  readonly threads: number;
  readonly slub: number;
  readonly gloss: number;
  readonly normalStrength: number;
  readonly height?: (u: number, v: number) => number;
}

const CLOTH: Readonly<Record<string, ClothSpec>> = {
  // Washed cotton shirt: the light warm grey a field shirt goes after a season.
  shirt: { base: [212, 202, 184], variation: 0.13, threads: 26, slub: 0.45, gloss: 0.16, normalStrength: 2.4 },
  // The light canvas jacket, heavier and a shade darker than the shirt.
  jacket: { base: [158, 144, 118], variation: 0.16, threads: 18, slub: 0.6, gloss: 0.12, normalStrength: 3.0 },
  // Work trousers: dust-coloured, coarse, and visibly not the shirt.
  trousers: { base: [96, 90, 72], variation: 0.18, threads: 20, slub: 0.7, gloss: 0.14, normalStrength: 2.8 },
  boots: { base: [54, 41, 31], variation: 0.3, threads: 1, slub: 1, gloss: 0.42, normalStrength: 1.4, height: leather },
  // Skin reads as a flat gradient at arm's length, which is what made the first
  // hand look like a painted tube. It needs tone variation, not pores: the map
  // repeats every 9 cm, so any detail finer than that is invisible and only the
  // mottling between tones survives.
  skin: { base: [182, 142, 112], variation: 0.14, threads: 1, slub: 0.45, gloss: 0.34, normalStrength: 1.1, height: skin },
  hair: { base: [26, 21, 18], variation: 0.35, threads: 40, slub: 1, gloss: 0.3, normalStrength: 2.4 },
  satchel: { base: [88, 64, 43], variation: 0.3, threads: 1, slub: 1, gloss: 0.3, normalStrength: 1.6, height: leather },
};

/** One tile of the weave, in pixels. Enough for a thread to be a thread. */
const TEXTURE_SIZE = 256;

interface ClothLibrary {
  /** A material whose weave is at physical scale for a surface of `metresWide`. */
  for(name: string, metresWide: number, metresTall: number): StandardMaterial;
  dispose(): void;
}

const createCloth = (app: Application): ClothLibrary => {
  const bases = new Map<string, StandardMaterial>();
  const made: StandardMaterial[] = [];
  const clones: StandardMaterial[] = [];

  const base = (name: string): StandardMaterial => {
    const existing = bases.get(name);
    if (existing !== undefined) return existing;
    const spec = CLOTH[name];
    if (spec === undefined) throw new Error(`no cloth named ${name}`);
    const heights = sampleField(TEXTURE_SIZE, spec.height ?? weave(spec.threads, spec.slub));
    const colour = colourTexture(app, TEXTURE_SIZE, heights, (height) => {
      const scale = 1 + (height - 0.5) * 2 * spec.variation;
      return [spec.base[0] * scale, spec.base[1] * scale, spec.base[2] * scale] as Rgb;
    });
    const material = new StandardMaterial();
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = spec.gloss;
    material.diffuse = new Color(1, 1, 1);
    material.diffuseMap = colour;
    material.normalMap = normalTexture(app, TEXTURE_SIZE, heights, spec.normalStrength);
    material.update();
    made.push(material);
    bases.set(name, material);
    return material;
  };

  return {
    for: (name, metresWide, metresTall) => {
      const source = base(name);
      // One tile is WEAVE_METRES of fabric, so a surface 0.4 m around carries
      // four and a half repeats. This is the whole difference between cloth and
      // a printed panel.
      const material = source.clone();
      const tilingX = Math.max(1, metresWide / WEAVE_METRES);
      const tilingY = Math.max(1, metresTall / WEAVE_METRES);
      material.diffuseMapTiling = new Vec2(tilingX, tilingY);
      material.normalMapTiling = new Vec2(tilingX, tilingY);
      material.update();
      clones.push(material);
      return material;
    },
    dispose: () => {
      for (const material of clones) material.destroy();
      for (const material of made) material.destroy();
    },
  };
};

// --- the figure -----------------------------------------------------------

export interface PlayerBody {
  readonly root: Entity;
  readonly partCount: number;
  /** Meshes still drawn in first person: none, now that the arms are purpose-built. */
  readonly firstPersonPartCount: number;
  /** The skin set the figure wears, so the first-person arms are the same person. */
  readonly skin: StandardMaterial;
  update(pose: JointPose): void;
  /**
   * Hide everything the first-person camera is inside: torso, robe, legs,
   * satchel and head. The arms stay, so the player still has hands.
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
  const cloth = createCloth(app);
  const root = new Entity("player-body");
  parent.addChild(root);

  let parts = 0;

  // A first-person camera sits inside the figure, and every part of it that the
  // camera is inside is drawn in front of the lens: at the spawn viewpoint the
  // chest and the robe fill the bottom half of the frame from edge to edge, so
  // a player looking at their feet sees a white dome instead of sand. Nothing
  // about that is particular to one pose or one pitch — it is the body being in
  // the way of its own eye.
  //
  // So first person draws nothing of this figure at all: no torso, no robe, no
  // legs, no satchel, no head, and now no arms either. The arms used to be the
  // exception, because a player with no hands is not a player; but an arm built
  // to be read from three metres, seen from half of one, fills the bottom
  // corners and has no hand at the end of it. `first-person-arms.ts` builds the
  // pair for the distance they are actually seen from, and hangs them off the
  // camera so a pitch cannot move them out of the frame.
  //
  // Known consequence, recorded here so a missing shadow in a later frame is
  // not a mystery: a disabled mesh is skipped by the shadow pass too, so the
  // player casts no shadow while the camera is first person. Most games solve
  // that with a shadow-only proxy — a capsule with castShadows on and no
  // renderable geometry — and that is a separate job, not done here.
  const hiddenInFirstPerson: Entity[] = [];

  const meshPart = (
    owner: Entity,
    name: string,
    surface: SurfaceMesh,
    material: Material,
    position: readonly [number, number, number] = [0, 0, 0],
  ): Entity => {
    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(new Float32Array(surface.positions));
    mesh.setNormals(new Float32Array(surface.normals));
    mesh.setUvs(0, new Float32Array(surface.uvs));
    mesh.setIndices(new Uint32Array(surface.indices));
    mesh.update(PRIMITIVE_TRIANGLES);
    const entity = new Entity(name);
    entity.addComponent("render", { material });
    entity.setLocalPosition(position[0], position[1], position[2]);
    owner.addChild(entity);
    const render = (entity as Entity & { render?: RenderComponent }).render;
    if (render !== undefined) {
      const instance = new MeshInstance(mesh, material, entity);
      instance.castShadows = true;
      instance.receiveShadows = true;
      render.meshInstances = [instance];
      render.castShadows = true;
      render.receiveShadows = true;
    }
    parts += 1;
    hiddenInFirstPerson.push(entity);
    return entity;
  };

  const joint = (owner: Entity, name: string, position: readonly [number, number, number]): Entity => {
    const entity = new Entity(name);
    entity.setLocalPosition(position[0], position[1], position[2]);
    owner.addChild(entity);
    return entity;
  };

  // --- pelvis and torso ---------------------------------------------------
  const pelvis = joint(root, "pelvis", [0, BODY.hipY, 0]);
  // Hips: wide across, shallow front to back, and they carry the trousers.
  meshPart(
    pelvis,
    "hips",
    loft(
      [
        { y: -0.08, rx: 0.145, rz: 0.105 },
        { y: -0.02, rx: 0.165, rz: 0.112 },
        { y: 0.05, rx: 0.16, rz: 0.108 },
        { y: 0.1, rx: 0.148, rz: 0.1 },
      ],
      20,
    ),
    cloth.for("trousers", 1.0, 0.2),
  );

  const torso = joint(pelvis, "torso", [0, 0.07, 0]);
  // The body under the clothes: belly, waist, ribcage, chest, shoulders. Seven
  // rings, because a torso that is one radius is a cylinder and reads as one.
  meshPart(
    torso,
    "trunk",
    loft(
      [
        { y: -0.07, rx: 0.15, rz: 0.1 },
        { y: 0.02, rx: 0.152, rz: 0.104 },
        { y: 0.1, rx: 0.138, rz: 0.096 },
        { y: 0.2, rx: 0.152, rz: 0.108 },
        { y: 0.3, rx: 0.17, rz: 0.115, cz: -0.005 },
        { y: 0.38, rx: 0.178, rz: 0.108 },
        { y: 0.44, rx: 0.15, rz: 0.092 },
      ],
      24,
    ),
    cloth.for("shirt", 1.05, 0.5),
  );

  // The jacket is a second surface, open down the front: an arc that stops
  // either side of the sternum, so the shirt shows through the gap. A closed
  // shell over a shirt is a coat, and Adam wears a light jacket.
  const jacketGap = 0.42; // radians of opening at the front, half either side
  meshPart(
    torso,
    "jacket",
    loft(
      [
        { y: -0.06, rx: 0.168, rz: 0.118 },
        { y: 0.04, rx: 0.172, rz: 0.12 },
        { y: 0.14, rx: 0.162, rz: 0.114 },
        { y: 0.26, rx: 0.176, rz: 0.126 },
        { y: 0.36, rx: 0.194, rz: 0.122 },
        { y: 0.43, rx: 0.166, rz: 0.104 },
      ],
      24,
      // Front is -Z, which is the angle -PI/2: leave a wedge there.
      { arc: [-Math.PI / 2 + jacketGap, (3 * Math.PI) / 2 - jacketGap], capTop: false, capBottom: false },
    ),
    cloth.for("jacket", 1.15, 0.5),
  );
  // The collar stands up from the shoulders rather than sitting flat on them.
  meshPart(
    torso,
    "collar",
    loft(
      [
        { y: 0.42, rx: 0.105, rz: 0.085 },
        { y: 0.47, rx: 0.1, rz: 0.082 },
        { y: 0.5, rx: 0.092, rz: 0.076 },
      ],
      18,
      { capTop: false, capBottom: false },
    ),
    cloth.for("jacket", 0.6, 0.1),
  );

  // --- neck and head ------------------------------------------------------
  const neck = joint(torso, "neck", [0, 0.44, 0]);
  // Visible above the collar. A head that sits straight on a chest is a doll.
  meshPart(
    neck,
    "neck",
    loft(
      [
        { y: -0.02, rx: 0.062, rz: 0.058 },
        { y: 0.04, rx: 0.056, rz: 0.052 },
        { y: 0.09, rx: 0.052, rz: 0.05 },
      ],
      16,
      { capTop: false },
    ),
    cloth.for("skin", 0.36, 0.12),
  );

  // 0.14 above the neck joint, not 0.1: with the skull's own 0.145 half-length
  // that puts the crown at 1.775 m and the eyes at 1.70, which is the camera's
  // eye height. A head hung 4 cm lower leaves the camera above the skull, and in
  // first person that is a view from outside your own head.
  const head = joint(neck, "head", [0, 0.14, 0]);
  // Head length 0.232 from the chin to the crown, breadth 0.155: the skull, then
  // a jaw that narrows to a chin, then the hair as a shell over the top and back.
  meshPart(
    head,
    "skull",
    loft(
      [
        { y: -0.06, rx: 0.055, rz: 0.062, cz: -0.012 },
        { y: -0.03, rx: 0.07, rz: 0.078, cz: -0.008 },
        { y: 0.01, rx: 0.0775, rz: 0.086, cz: -0.004 },
        { y: 0.06, rx: 0.0775, rz: 0.088, cz: 0 },
        { y: 0.1, rx: 0.07, rz: 0.078 },
        { y: 0.13, rx: 0.05, rz: 0.055 },
        { y: 0.145, rx: 0.02, rz: 0.022 },
      ],
      20,
    ),
    cloth.for("skin", 0.5, 0.24),
  );
  // Short dark hair: a shell that follows the skull and stops above the ears.
  meshPart(
    head,
    "hair",
    loft(
      [
        { y: 0.015, rx: 0.0815, rz: 0.0895, cz: 0.004 },
        { y: 0.06, rx: 0.0825, rz: 0.092, cz: 0.004 },
        { y: 0.105, rx: 0.074, rz: 0.082, cz: 0.004 },
        { y: 0.135, rx: 0.052, rz: 0.057, cz: 0.002 },
        { y: 0.15, rx: 0.021, rz: 0.023, cz: 0.002 },
      ],
      20,
      { arc: [0, Math.PI * 2], capTop: true, capBottom: false },
    ),
    cloth.for("hair", 0.5, 0.15),
  );
  // Ears, and a nose: two small volumes that make a head read as a head from
  // behind, where the silhouette is all there is.
  for (const side of [-1, 1] as const) {
    meshPart(
      head,
      `ear-${side < 0 ? "left" : "right"}`,
      loft(
        [
          { y: -0.02, rx: 0.012, rz: 0.018 },
          { y: 0.0, rx: 0.016, rz: 0.022 },
          { y: 0.02, rx: 0.012, rz: 0.016 },
        ],
        10,
      ),
      cloth.for("skin", 0.1, 0.05),
      [side * 0.077, 0.03, 0.004],
    );
  }
  meshPart(
    head,
    "nose",
    loft(
      [
        { y: -0.02, rx: 0.014, rz: 0.014 },
        { y: 0.0, rx: 0.018, rz: 0.026 },
        { y: 0.025, rx: 0.012, rz: 0.012 },
      ],
      10,
    ),
    cloth.for("skin", 0.08, 0.05),
    [0, 0.02, -0.082],
  );

  // --- arms ---------------------------------------------------------------
  // Built for the third-person view, and hidden in first person: what the first
  // person camera sees is `first-person-arms.ts`, hung off the camera.
  const arm = (side: "left" | "right"): { shoulder: Entity; elbow: Entity } => {
    const sign = side === "left" ? -1 : 1;
    const shoulder = joint(torso, `${side}-shoulder`, [sign * BODY.shoulderWidth, BODY.shoulderY, 0]);
    // Deltoid, then a taper to the elbow: an arm that is one width for its whole
    // length is a strip, which is what the first version looked like.
    meshPart(
      shoulder,
      `${side}-upper-arm`,
      loft(
        [
          { y: 0.03, rx: 0.055, rz: 0.055 },
          { y: -0.02, rx: 0.062, rz: 0.062 },
          { y: -0.12, rx: 0.055, rz: 0.056 },
          { y: -0.24, rx: 0.048, rz: 0.05 },
          { y: -BODY.upperArm, rx: 0.044, rz: 0.046 },
        ],
        14,
      ),
      cloth.for("jacket", 0.38, 0.34),
    );
    const elbow = joint(shoulder, `${side}-elbow`, [0, -BODY.upperArm, 0]);
    meshPart(
      elbow,
      `${side}-fore-arm`,
      loft(
        [
          { y: 0.02, rx: 0.046, rz: 0.048 },
          { y: -0.06, rx: 0.048, rz: 0.05 },
          { y: -0.16, rx: 0.04, rz: 0.042 },
          // A rolled cuff: the sleeve widens and then ends, instead of stopping
          // at the wrist as a band of the same width as the arm.
          { y: -BODY.foreArm + 0.03, rx: 0.037, rz: 0.039 },
          { y: -BODY.foreArm, rx: 0.04, rz: 0.041 },
        ],
        14,
      ),
      cloth.for("shirt", 0.3, 0.28),
    );
    // The hand is its own geometry module: a palm, four curling fingers and a
    // thumb merged into one mesh, so the silhouette changed and the draw calls
    // did not.
    const hand = meshPart(
      elbow,
      `${side}-hand`,
      // The thumb is built on the *outward* edge, and the hand is then turned a
      // quarter turn so the palm faces the thigh. That puts the palm inward and
      // the thumb forward, which is how a hand hangs — the alternative, a palm
      // facing forward, is what made the old raised pose read as "hands up".
      handSurface(-BODY.foreArm, side === "left" ? -1 : 1),
      cloth.for("skin", 0.25, 0.19),
    );
    hand.setLocalEulerAngles(0, side === "left" ? -90 : 90, 0);
    return { shoulder, elbow };
  };
  const leftArm = arm("left");
  const rightArm = arm("right");

  // --- legs ---------------------------------------------------------------
  const leg = (side: "left" | "right"): { thigh: Entity; knee: Entity; ankle: Entity } => {
    const sign = side === "left" ? -1 : 1;
    const thigh = joint(pelvis, `${side}-thigh`, [sign * BODY.hipWidth, -0.03, 0]);
    meshPart(
      thigh,
      `${side}-thigh-mesh`,
      loft(
        [
          { y: 0.04, rx: 0.085, rz: 0.088 },
          { y: -0.06, rx: 0.082, rz: 0.085 },
          { y: -0.2, rx: 0.072, rz: 0.076 },
          { y: -0.34, rx: 0.062, rz: 0.066 },
          { y: -BODY.thigh, rx: 0.055, rz: 0.058 },
        ],
        16,
      ),
      cloth.for("trousers", 0.5, 0.46),
    );
    const knee = joint(thigh, `${side}-knee`, [0, -BODY.thigh, 0]);
    // The calf has a belly to it, high and at the back, then narrows to the ankle.
    meshPart(
      knee,
      `${side}-shin`,
      loft(
        [
          { y: 0.02, rx: 0.056, rz: 0.06 },
          { y: -0.07, rx: 0.058, rz: 0.068, cz: 0.008 },
          { y: -0.18, rx: 0.048, rz: 0.054, cz: 0.004 },
          { y: -0.32, rx: 0.038, rz: 0.04 },
          { y: -BODY.shin, rx: 0.034, rz: 0.036 },
        ],
        16,
      ),
      cloth.for("trousers", 0.42, 0.44),
    );
    const ankle = joint(knee, `${side}-ankle`, [0, -BODY.shin, 0]);
    // The boot: a foot volume from the heel to the toe, sole exactly on the root
    // — the leg is 0.44 + 0.42 to the ankle, so the boot is the last 0.12 of the
    // hip's 0.98 m. A boot that ends short leaves the figure floating.
    meshPart(
      ankle,
      `${side}-boot`,
      loft(
        [
          { y: -0.12, rx: 0.042, rz: 0.06, cz: -0.02 },
          { y: -0.1, rx: 0.05, rz: 0.08, cz: -0.03 },
          { y: -0.06, rx: 0.052, rz: 0.105, cz: -0.045 },
          { y: -0.02, rx: 0.05, rz: 0.115, cz: -0.05 },
          { y: 0.02, rx: 0.048, rz: 0.1, cz: -0.04 },
        ],
        16,
      ),
      cloth.for("boots", 0.34, 0.16),
    );
    return { thigh, knee, ankle };
  };
  const leftLeg = leg("left");
  const rightLeg = leg("right");

  // --- the satchel --------------------------------------------------------
  // It hangs from a strap over the right shoulder and rests against the left
  // hip, so it is attached to the body at two points rather than floating beside
  // it. In the first frame it read as a box hanging in mid-air, which is what an
  // unconnected prop does.
  const bag = joint(torso, "satchel", [-0.15, -0.03, 0.02]);
  meshPart(
    bag,
    "satchel-body",
    loft(
      [
        { y: -0.09, rx: 0.055, rz: 0.09 },
        { y: -0.04, rx: 0.062, rz: 0.098 },
        { y: 0.06, rx: 0.058, rz: 0.094 },
        { y: 0.1, rx: 0.05, rz: 0.086 },
      ],
      14,
    ),
    cloth.for("satchel", 0.3, 0.22),
  );
  // The strap crosses the chest as two bands that follow the surface, front and
  // back, from the right shoulder down to the left hip.
  const strap = (name: string, from: readonly [number, number, number], to: readonly [number, number, number], z: number): void => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    // A band built along +Y and then turned: rotation about Z maps +Y to
    // (-sin, cos), so the angle that points it at (dx, dy) is atan2(-dx, dy).
    const angle = (Math.atan2(-dx, dy) * 180) / Math.PI;
    const band = meshPart(
      torso,
      name,
      loft(
        [
          { y: -length / 2, rx: 0.018, rz: 0.007 },
          { y: length / 2, rx: 0.018, rz: 0.007 },
        ],
        8,
      ),
      cloth.for("satchel", 0.1, length),
      [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, z],
    );
    band.setLocalEulerAngles(0, 0, angle);
  };
  strap("strap-front", [0.15, 0.34, 0], [-0.14, -0.06, 0], -0.118);
  strap("strap-back", [0.15, 0.34, 0], [-0.14, -0.06, 0], 0.118);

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

  const api: PlayerBody = {
    root,
    partCount: parts,
    firstPersonPartCount: parts - hiddenInFirstPerson.length,
    skin: cloth.for("skin", 0.45, 0.3),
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
      // Meshes, not joints: the shoulders hang off the torso, so disabling the
      // torso entity would take the arms with it.
      for (const entity of hiddenInFirstPerson) entity.enabled = !firstPerson;
    },
    setVisible: (visible) => {
      root.enabled = visible;
    },
    dispose: () => {
      root.destroy();
      cloth.dispose();
    },
  };

  return api;
};

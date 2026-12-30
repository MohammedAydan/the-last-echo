/**
 * The player's own forearms, modelled for the distance they are seen at.
 *
 * The first-person view was drawing the third-person body's arms: sleeve geometry
 * built to be read from three metres, which at half a metre subtends fifteen per
 * cent of the frame width and fills the bottom corners like two dunes. Four
 * attempts failed on the frame - hiding them gave floating hands, and a purpose
 * built sleeve gave two pale blades with no hands - and the reason none of them
 * could be tuned is geometric rather than a matter of where a vertex went.
 *
 * ## Why the arm hangs off the camera and not off the body
 *
 * A hanging arm attached to a body that pitches moves by different amounts at each
 * end. At a 62 degree look-down the cut end - 0.30 m below the eye at 0.28 m
 * forward - swings to 0.388 m below at 0.396 m forward, which is still outside the
 * frame; the hand - 0.142 m below at 0.586 m forward - swings to 0.52 m below at
 * 0.37 m forward, so the whole arm leaves the picture and the two hands are left
 * floating. Attached to the camera, nothing moves with pitch, and the failure
 * stops being possible rather than being tuned away.
 *
 * ## The numbers it is built to
 *
 * Camera 68 degrees vertical, 16:9, so tan(v/2) = 0.6745 and tan(h/2) = 1.1991.
 * The hand's knuckle width is 0.09 m at 0.586 m, which is 0.064 of the frame
 * width - 82 px at 1280, 1.6x the 51 px that read as a mitten, and reached by
 * putting the hand at a distance rather than by scaling a mesh.
 *
 * The cut end's centre sits 0.111 m below the bottom edge at its own depth, 59% of
 * the half-height there, and its top surface is 0.059 m below the edge: 1.31 in
 * normalised device coordinates, so 31% outside the bottom of the frame.
 *
 * Nothing widens above the hand. The forearm is 0.104 m across against the hand's
 * 0.09, a ratio of 1.16, and the sleeve never exceeds the forearm. A flared sleeve
 * seen broadside at half a metre is the dune, and it is a number rather than a look.
 */
import { Color, Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, StandardMaterial, type Application } from "playcanvas";

/** The camera the arms are built against. */
export const FP_CAMERA = {
  vfovDegrees: 68,
  aspect: 16 / 9,
} as const;

/** Where the arm sits in the camera's own frame: metres right, metres up, metres forward. */
export const FP_ARM = {
  handSide: 0.28,
  handUp: -0.1423,
  handForward: 0.586,
  wristSide: 0.305,
  wristUp: -0.19,
  wristForward: 0.52,
  cutSide: 0.34,
  cutUp: -0.3,
  cutForward: 0.28,
  handWidth: 0.09,
  forearmRadius: 0.052,
  wristRadius: 0.036,
} as const;

export interface ArmMesh {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly colors: number[];
  readonly indices: number[];
  readonly triangles: number;
}

/** The sleeve's vertex tint: unbleached canvas under a warm sun. */
export const SLEEVE_TINT = new Color(0.78, 0.72, 0.6);

interface PathRing {
  readonly side: number;
  readonly up: number;
  readonly forward: number;
  readonly rx: number;
  readonly rz: number;
  /** 1 for skin, 0 for sleeve: the vertex colour that separates them. */
  readonly skin: number;
}

/**
 * A tube through rings that are perpendicular to the path.
 *
 * The engine's `loft` revolves around a fixed axis, which is right for a limb that
 * hangs and wrong for one that leaves the frame: this arm drops 0.16 m over 0.3 m
 * of reach and then turns again at the wrist. So each ring carries its own centre
 * and the surface is built along the path between them.
 */
const tube = (rings: readonly PathRing[], segments: number, options: { capStart?: boolean; capEnd?: boolean } = {}): ArmMesh => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const centre = (ring: PathRing): [number, number, number] => [ring.side, ring.up, -ring.forward];
  const columns = segments;
  for (let row = 0; row < rings.length; row += 1) {
    const ring = rings[row] as PathRing;
    const above = rings[Math.min(rings.length - 1, row + 1)] as PathRing;
    const below = rings[Math.max(0, row - 1)] as PathRing;
    const [cx, cy, cz] = centre(ring);
    const [ax, ay, az] = centre(above);
    const [bx, by, bz] = centre(below);
    const axis = [ax - bx, ay - by, az - bz] as const;
    const axisLength = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    // Two vectors perpendicular to the path: one across the body, one up.
    const rightRaw = [1, 0, 0] as const;
    const dot = (axis[0] * rightRaw[0] + axis[1] * rightRaw[1] + axis[2] * rightRaw[2]) / axisLength;
    const right = [rightRaw[0] - (axis[0] / axisLength) * dot, rightRaw[1] - (axis[1] / axisLength) * dot, rightRaw[2] - (axis[2] / axisLength) * dot];
    const rightLength = Math.hypot(right[0] as number, right[1] as number, right[2] as number) || 1;
    const rx = [(right[0] as number) / rightLength, (right[1] as number) / rightLength, (right[2] as number) / rightLength] as const;
    const up = [
      (axis[1] * rx[2] - axis[2] * rx[1]) / axisLength,
      (axis[2] * rx[0] - axis[0] * rx[2]) / axisLength,
      (axis[0] * rx[1] - axis[1] * rx[0]) / axisLength,
    ] as const;
    for (let column = 0; column < columns; column += 1) {
      const t = (column / columns) * Math.PI * 2;
      const cos = Math.cos(t);
      const sin = Math.sin(t);
      const nx = rx[0] * cos + up[0] * sin;
      const ny = rx[1] * cos + up[1] * sin;
      const nz = rx[2] * cos + up[2] * sin;
      // An oval ring: the across-body radius and the through-body radius differ,
      // so the offset is built from each axis separately, not from the normal.
      positions.push(
        cx + rx[0] * cos * ring.rx + up[0] * sin * ring.rz,
        cy + rx[1] * cos * ring.rx + up[1] * sin * ring.rz,
        cz + rx[2] * cos * ring.rx + up[2] * sin * ring.rz,
      );
      normals.push(nx, ny, nz);
      uvs.push(column / columns, row / Math.max(1, rings.length - 1));
      // The sleeve is the first third of the forearm; the skin is the rest. One
      // material, one draw, and the seam is a colour rather than a second mesh.
      // The multiplier the material applies: white leaves the skin as it is, the
      // sleeve tint pulls it toward canvas. One map, two surfaces.
      if (ring.skin === 1) colors.push(1, 1, 1, 1);
      else colors.push(SLEEVE_TINT.r, SLEEVE_TINT.g, SLEEVE_TINT.b, 1);
    }
  }
  for (let row = 0; row < rings.length - 1; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * columns + column;
      const b = row * columns + ((column + 1) % columns);
      const c = (row + 1) * columns + column;
      const d = (row + 1) * columns + ((column + 1) % columns);
      indices.push(a, c, b, b, c, d);
    }
  }
  if (options.capStart === true) {
    const base = positions.length / 3;
    const [cx, cy, cz] = centre(rings[0] as PathRing);
    positions.push(cx, cy, cz);
    normals.push(0, 0, 1);
    uvs.push(0.5, 0.5);
    colors.push(SLEEVE_TINT.r, SLEEVE_TINT.g, SLEEVE_TINT.b, 1);
    for (let column = 0; column < columns; column += 1) {
      indices.push(base, (column + 1) % columns, column);
    }
  }
  if (options.capEnd === true) {
    const last = (rings.length - 1) * columns;
    const base = positions.length / 3;
    const [cx, cy, cz] = centre(rings[rings.length - 1] as PathRing);
    positions.push(cx, cy, cz);
    normals.push(0, 0, 1);
    uvs.push(0.5, 0.5);
    colors.push(1, 1, 1, 1);
    for (let column = 0; column < columns; column += 1) {
      indices.push(base, last + column, last + ((column + 1) % columns));
    }
  }
  return { positions, normals, uvs, colors, indices, triangles: indices.length / 3 };
};

/** The same arm with the other hand: mirror in X and flip the winding with it. */
const mirror = (mesh: ArmMesh): ArmMesh => {
  const positions = mesh.positions.map((value, index) => (index % 3 === 0 ? -value : value));
  const normals = mesh.normals.map((value, index) => (index % 3 === 0 ? -value : value));
  const indices: number[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    indices.push(mesh.indices[i] as number, mesh.indices[i + 2] as number, mesh.indices[i + 1] as number);
  }
  return { positions, normals, uvs: [...mesh.uvs], colors: [...mesh.colors], indices, triangles: mesh.triangles };
};

/** One arm, mirrored by `side`, in the camera's own frame. */
export const firstPersonArm = (side: 1 | -1): ArmMesh => {
  const right = buildRightArm();
  return side === 1 ? right : mirror(right);
};

const buildRightArm = (): ArmMesh => {
  const s = (value: number): number => value;
  const rings: PathRing[] = [
    // The cut end, well below the bottom edge and behind the hand.
    { side: s(FP_ARM.cutSide), up: FP_ARM.cutUp, forward: FP_ARM.cutForward, rx: FP_ARM.forearmRadius, rz: FP_ARM.forearmRadius, skin: 0 },
    { side: s(0.332), up: -0.262, forward: 0.34, rx: 0.051, rz: 0.051, skin: 0 },
    { side: s(0.324), up: -0.236, forward: 0.4, rx: 0.048, rz: 0.048, skin: 0 },
    { side: s(0.315), up: -0.212, forward: 0.46, rx: 0.044, rz: 0.044, skin: 1 },
    { side: s(FP_ARM.wristSide), up: FP_ARM.wristUp, forward: FP_ARM.wristForward, rx: FP_ARM.wristRadius, rz: FP_ARM.wristRadius, skin: 1 },
    // The palm: flat across and thin through, because a hand is not a tube.
    { side: s(0.295), up: -0.166, forward: 0.552, rx: 0.044, rz: 0.017, skin: 1 },
    { side: s(FP_ARM.handSide), up: FP_ARM.handUp, forward: FP_ARM.handForward, rx: 0.045, rz: 0.016, skin: 1 },
    // The fingers, as one block with the knuckle crease implied by the taper.
    { side: s(0.276), up: -0.126, forward: 0.636, rx: 0.041, rz: 0.014, skin: 1 },
    { side: s(0.27), up: -0.112, forward: 0.664, rx: 0.034, rz: 0.012, skin: 1 },
  ];
  const arm = tube(rings, 8, { capStart: true, capEnd: true });
  // A thumb on the forward edge: the one thing a cylinder cannot have, and the
  // thing the frame missed most at 82 pixels.
  const thumb = tube(
    [
      { side: s(0.252), up: -0.158, forward: 0.566, rx: 0.011, rz: 0.011, skin: 1 },
      { side: s(0.246), up: -0.142, forward: 0.588, rx: 0.012, rz: 0.012, skin: 1 },
      { side: s(0.244), up: -0.132, forward: 0.604, rx: 0.009, rz: 0.009, skin: 1 },
    ],
    6,
    { capStart: true, capEnd: true },
  );
  const positions = [...arm.positions, ...thumb.positions];
  const normals = [...arm.normals, ...thumb.normals];
  const uvs = [...arm.uvs, ...thumb.uvs];
  const colors = [...arm.colors, ...thumb.colors];
  const offset = arm.positions.length / 3;
  const indices = [...arm.indices, ...thumb.indices.map((index) => index + offset)];
  return { positions, normals, uvs, colors, indices, triangles: indices.length / 3 };
};

export interface FirstPersonArms {
  readonly root: Entity;
  readonly triangles: number;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * Both arms, parented to whatever node carries the camera.
 *
 * One material for skin and sleeve, chosen by vertex colour, so it is one draw per
 * arm and no new texture: the skin set the body already carries, and the cloth
 * normal in the detail slot at the sleeve's own tiling.
 */
export const createFirstPersonArms = (app: Application, camera: Entity, skin: StandardMaterial): FirstPersonArms => {
  const root = new Entity("first-person-arms");
  camera.addChild(root);
  const material = skin.clone();
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.useLighting = true;
  // Nothing in the first-person view casts a shadow onto the player's own arms
  // from half a metre: a caster there would be the arm itself.
  material.update();
  let triangles = 0;
  for (const side of [1, -1] as const) {
    const geometry = firstPersonArm(side);
    triangles += geometry.triangles;
    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(new Float32Array(geometry.positions), 3, geometry.positions.length / 3);
    mesh.setNormals(new Float32Array(geometry.normals));
    mesh.setUvs(0, new Float32Array(geometry.uvs), 2, geometry.uvs.length / 2);
    mesh.setColors(new Float32Array(geometry.colors), 4, geometry.colors.length / 4);
    mesh.setIndices(new Uint16Array(geometry.indices));
    mesh.update(PRIMITIVE_TRIANGLES);
    const entity = new Entity(side === 1 ? "first-person-arm-right" : "first-person-arm-left");
    entity.addComponent("render", { meshInstances: [new MeshInstance(mesh, material)] });
    const render = (entity as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
    if (render !== undefined) {
      render.castShadows = false;
      render.receiveShadows = false;
    }
    root.addChild(entity);
  }
  return {
    root,
    triangles,
    setVisible: (visible) => {
      root.enabled = visible;
    },
    dispose: () => {
      root.destroy();
      material.destroy();
    },
  };
};


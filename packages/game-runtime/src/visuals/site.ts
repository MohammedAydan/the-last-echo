/**
 * Atmosphere, light and terrain for an open desert site.
 *
 * Three things separate "a plane with props" from a place: a sun that casts
 * shadows, air that thickens toward the horizon so sky and ground meet in haze
 * instead of a hard line, and ground geometry that can have holes in it.
 */
import { BLEND_ADDITIVE, Color, Entity, FOG_EXP2, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, SHADOW_PCF3, StandardMaterial, Vec2, type Application } from "playcanvas";
import { createTexture, fbm } from "./textures.js";
import type { MaterialLibrary } from "./materials.js";

export const SUN_AZIMUTH_DEG = 14;
export const SUN_ELEVATION_DEG = 22;
// The haze takes the dust colour measured from aarfontein_sunrise one degree
// above the horizon on the anti-sun side, #c4a898, converted to linear because
// that is the space the fog and the clear colour are applied in. The sun side
// of a real dawn warms to #fbf3cf, but a fog has one colour: the warmth comes
// from the sky itself rather than from the air.
export const HORIZON_COLOUR = new Color(0.552, 0.445, 0.314);

/** Unit vector from the site toward the sun. */
export const sunDirection = (): readonly [number, number, number] => {
  const azimuth = (SUN_AZIMUTH_DEG * Math.PI) / 180;
  const elevation = (SUN_ELEVATION_DEG * Math.PI) / 180;
  return [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)];
};

/** Vertical dawn ramp: dusty blue overhead, pale sand at the horizon. */
// v = 0.5 is the horizon on the dome. The stop there is exactly the fog
// colour, which is what stops the sky and the ground meeting in a hard band.
const SKY_STOPS: readonly (readonly [number, readonly [number, number, number]])[] = [
  // The top of the dome takes the measured dawn zenith, #4a6a8b: the old stop
  // was darker and less blue than the sky it was standing in for.
  [0.0, [74, 106, 139]],
  [0.24, [112, 132, 152]],
  [0.4, [150, 160, 160]],
  [0.5, [212, 194, 163]],
  [0.6, [214, 197, 168]],
  [1.0, [212, 194, 163]],
];

const skyPixels = (size: number): Uint8ClampedArray => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const t = y / (size - 1);
    let lower = SKY_STOPS[0] as (typeof SKY_STOPS)[number];
    let upper = SKY_STOPS[SKY_STOPS.length - 1] as (typeof SKY_STOPS)[number];
    for (let index = 0; index < SKY_STOPS.length - 1; index += 1) {
      const a = SKY_STOPS[index] as (typeof SKY_STOPS)[number];
      const b = SKY_STOPS[index + 1] as (typeof SKY_STOPS)[number];
      if (t >= a[0] && t <= b[0]) {
        lower = a;
        upper = b;
        break;
      }
    }
    const span = upper[0] - lower[0] === 0 ? 1 : upper[0] - lower[0];
    const blend = Math.min(1, Math.max(0, (t - lower[0]) / span));
    const rgb: readonly [number, number, number] = [
      lower[1][0] + (upper[1][0] - lower[1][0]) * blend,
      lower[1][1] + (upper[1][1] - lower[1][1]) * blend,
      lower[1][2] + (upper[1][2] - lower[1][2]) * blend,
    ];
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      pixels[index] = rgb[0];
      pixels[index + 1] = rgb[1];
      pixels[index + 2] = rgb[2];
      pixels[index + 3] = 255;
    }
  }
  return pixels;
};

/** Atmosphere never casts: a sky sphere in the shadow map flattens everything. */
const noShadow = (entity: Entity): void => {
  const render = (entity as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
  if (render === undefined) return;
  render.castShadows = false;
  render.receiveShadows = false;
};

export interface SkyHandle {
  dispose(): void;
}

/** Sky dome, sun disc and its glow. Radius is derived from the play area. */
export const buildSky = (app: Application, parent: Entity, bounds: { x: number; z: number }): SkyHandle => {
  const radius = Math.max(bounds.x, bounds.z) * 1.1;
  const texture = createTexture(app, 256, skyPixels(256));

  const skyMaterial = new StandardMaterial();
  skyMaterial.useLighting = false;
  skyMaterial.useFog = false;
  skyMaterial.emissive = new Color(1, 1, 1);
  skyMaterial.emissiveMap = texture;
  skyMaterial.cull = 0;
  skyMaterial.depthWrite = false;
  skyMaterial.update();

  const sky = new Entity("sky-dome");
  sky.addComponent("render", { type: "sphere", material: skyMaterial });
  noShadow(sky);
  sky.setLocalScale(radius * 2, radius * 2, radius * 2);
  parent.addChild(sky);

  const direction = sunDirection();
  const distance = radius * 0.85;
  const sunMaterial = new StandardMaterial();
  sunMaterial.useLighting = false;
  sunMaterial.useFog = false;
  // 1925 K, the measured disc at a quarter of a degree of elevation, in linear
  // space. A near-neutral disc is a midday sun; a dawn one is an orange ball
  // with limb darkening, and that colour is what says how low it is.
  sunMaterial.emissive = new Color(1, 0.26, 0.05);
  sunMaterial.emissiveIntensity = 1.15;
  sunMaterial.update();
  const sun = new Entity("sun-disc");
  sun.addComponent("render", { type: "sphere", material: sunMaterial });
  noShadow(sun);
  sun.setLocalScale(radius * 0.005, radius * 0.005, radius * 0.005);
  sun.setLocalPosition(direction[0] * distance, direction[1] * distance, direction[2] * distance);
  parent.addChild(sun);

  // Additive shells give the glow a soft falloff without a post pass.
  const glowMaterials: StandardMaterial[] = [];
  const glows: Entity[] = [];
  for (const [scale, opacity] of [[0.014, 0.05], [0.03, 0.03], [0.06, 0.015]] as const) {
    const material = new StandardMaterial();
    material.useLighting = false;
    material.useFog = false;
    material.emissive = new Color(1, 0.82, 0.6);
    material.opacity = opacity;
    material.blendType = BLEND_ADDITIVE;
    material.depthWrite = false;
    material.update();
    glowMaterials.push(material);
    const glow = new Entity("sun-glow");
    glow.addComponent("render", { type: "sphere", material });
    noShadow(glow);
    glow.setLocalScale(radius * scale, radius * scale, radius * scale);
    glow.setLocalPosition(direction[0] * distance, direction[1] * distance, direction[2] * distance);
    parent.addChild(glow);
    glows.push(glow);
  }

  return {
    dispose: () => {
      sky.destroy();
      sun.destroy();
      for (const glow of glows) glow.destroy();
      for (const material of glowMaterials) material.destroy();
      skyMaterial.destroy();
      sunMaterial.destroy();
      texture.destroy();
    },
  };
};

export interface LightingHandle {
  readonly sun: Entity;
  dispose(): void;
}

/** One shadow-casting sun, one cool sky fill, and filmic tone mapping. */
export const buildLighting = (app: Application, parent: Entity): LightingHandle => {
  app.scene.ambientLight = new Color(0.18, 0.17, 0.16);

  const sun = new Entity("sun-light");
  sun.addComponent("light", {
    type: "directional",
    color: new Color(1, 0.94, 0.88),
    // With an environment atlas lighting the scene, the sun is no longer the
    // only source: it is the key, not the whole exposure.
    intensity: 1.05,
    castShadows: true,
    shadowDistance: 32,
    shadowResolution: 2048,
    shadowType: SHADOW_PCF3,
    // shadowBias is in normalised depth, so it scales with the shadow camera's
    // depth range: 0.06 over a 150 m range is nine metres of bias and erases
    // every shadow. Keep it small and lean on the normal offset instead.
    shadowBias: 0.2,
    normalOffsetBias: 0.05,
  });
  sun.setEulerAngles(-SUN_ELEVATION_DEG, SUN_AZIMUTH_DEG, 0);
  sun.setLocalPosition(0, 40, 0);
  parent.addChild(sun);

  const fill = new Entity("sky-fill");
  fill.addComponent("light", {
    type: "directional",
    color: new Color(0.58, 0.62, 0.7),
    intensity: 0.12,
    castShadows: false,
  });
  fill.setEulerAngles(-38, SUN_AZIMUTH_DEG + 165, 0);
  parent.addChild(fill);

  const fog = app.scene.fog;
  // Linear fog with a start and an end, not an exponential curve. The plateau
  // is a flat slab 800 m long and the ground beyond it is real relief: with a
  // curve, the join between them stays visible for hundreds of metres because
  // the fog only becomes total somewhere past the far clip. A linear ramp that
  // is complete at 350 m dissolves the join before the eye can find it.
  fog.type = FOG_EXP2;
  fog.color = HORIZON_COLOUR;
  fog.density = 0.0019;

  return {
    sun,
    dispose: () => {
      sun.destroy();
      fill.destroy();
    },
  };
};

export interface Cut {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

/**
 * Broad, slow variation in the sand's value, sampled per ground slab. Texture
 * tiling cannot supply this: a four metre tile is fully mip-blurred by fifteen
 * metres, which is why the plateau read as one flat plane. The wavelength is
 * long enough that neighbouring slabs differ by a few percent and the steps
 * between them stay invisible, and short enough to break the horizon up.
 */
const MACRO_WAVELENGTH = 47;

const macroNoise = (x: number, z: number): number => {
  const scale = 1 / MACRO_WAVELENGTH;
  const fx = x * scale;
  const fz = z * scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const hash = (i: number, j: number): number => {
    let n = (i * 374761393 + j * 668265263) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return (((n ^ (n >>> 16)) >>> 0) % 1000) / 1000;
  };
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const ux = smooth(fx - ix);
  const uz = smooth(fz - iz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
};

const inside = (cut: Cut, x: number, z: number): boolean => x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1;

/**
 * The plateau floor as one mesh with rectangular holes for the cuts, UVs in
 * metres so the sand detail keeps the same scale everywhere.
 */

/**
 * The plateau is not a table. Wind moves sand in ridges a few metres apart and
 * a dig floor is cut, trodden and drifted; a flat plane with a normal map reads
 * as a painted surface because nothing on it occludes anything else.
 *
 * Two crossed waves at 7 m and 2.7 m give ridges at the scale a foot and a
 * shadow read, kept to 35 cm so a prop sits on it rather than floating over it.
 * It fades to nothing within three metres of a cut edge, so a trench wall stays
 * a clean cut and the slab that carries it does not tilt into the hole.
 */
/**
 * The plateau is not a table. Wind moves sand in ridges a few metres apart and
 * a dig floor is cut, trodden and drifted; a flat plane with a normal map reads
 * as a painted surface because nothing on it occludes anything else.
 *
 * The field is the project's own fbm, not a sum of sines: three crossed sines
 * are periodic, and from the rim camera that periodicity reads as a ploughed
 * field with every furrow parallel to the last. Four octaves of value noise at
 * 5.3 m down to 0.7 m, warped by a second slower fbm so the ridge direction
 * turns with the ground, and one very slow tilt on top so the plateau is not
 * level. Amplitude stays inside 40 cm, which is what a prop can sit on without
 * floating.
 */
export const RELIEF_SPAN = 512;
export const RELIEF_WARP = 0.045;

export const groundRelief = (
  x: number,
  z: number,
  cuts: readonly Cut[] = [],
  bounds: { readonly x: number; readonly z: number } = { x: 1e9, z: 1e9 },
): number => {
  const u = x / RELIEF_SPAN;
  const v = z / RELIEF_SPAN;
  const warpU = (fbm(u * 5, v * 5, 3, 2, 12.9) - 0.5) * RELIEF_WARP;
  const warpV = (fbm(u * 5 + 0.37, v * 5 + 0.11, 3, 2, 44.1) - 0.5) * RELIEF_WARP;
  const field = fbm(u + warpU, v + warpV, 96, 4, 71.3) - 0.5;
  const tilt = Math.sin(x * 0.021 + z * 0.013);
  let value = 0.85 * field + 0.06 * tilt;
  const edge = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
  if (edge < 6) value *= Math.max(0, edge) / 6;
  for (const cut of cuts) {
    const dx = Math.max(cut.x0 - x, 0, x - cut.x1);
    const dz = Math.max(cut.z0 - z, 0, z - cut.z1);
    const distance = Math.hypot(dx, dz);
    if (distance < 3) value *= distance / 3;
  }
  return value;
};

export interface GroundGrid {
  /** Edge length of one cell in metres. */
  readonly size: number;
  /** World x/z the grid is laid out from. */
  readonly origin: readonly [number, number];
}

/** The grid a manifest gets when it does not describe one. */
export const DEFAULT_GROUND_GRID: GroundGrid = { size: 16, origin: [0, 0] };

/** One part of the plateau: a PBR set and the world size its maps cover. */
export interface GroundSurface {
  /** Which part of the plateau this is: named on the slab so a capture can
   *  isolate one surface without guessing from a material handle. */
  readonly kind: string;
  readonly material: StandardMaterial;
  /** World metres one repeat of the maps covers. */
  readonly tileMetres: number;
}

/**
 * Colour variation at the scale of tens of metres.
 *
 * The ground tile is 1.2 m, so past about 150 m one tile is smaller than one
 * pixel and the minification averages the whole thing to a single value: the
 * field beyond the camp reads as one flat brown. A variation that is 40 m
 * across survives that averaging, because it is far larger than a pixel at any
 * distance the player can stand.
 *
 * It fades in away from the camp: the ground the player walks on keeps the
 * pixel it had, and what changes is the distance.
 */
const MACRO_SPAN = 40;
export const groundMacro = (x: number, z: number, camp: readonly [number, number]): number => {
  const away = Math.hypot(x - camp[0], z - camp[1]);
  const fade = Math.min(1, Math.max(0, (away - 6) / 20));
  if (fade <= 0) return 1;
  const u = x / MACRO_SPAN / 8;
  const v = z / MACRO_SPAN / 8;
  const broad = fbm(u, v, 4, 3, 91.7);
  const fine = fbm(u, v, 12, 2, 33.1);
  // Vertex colour only darkens: the engine clamps the attribute at 1.0, so a
  // value above white does nothing at all. The field therefore runs from 1.0
  // down to 0.82 and the far ground keeps its structure instead of its
  // brightness.
  const tone = broad * 0.75 + fine * 0.25;
  return 1 - 0.30 * tone * fade;
};

export const buildGround = (app: Application, parent: Entity, bounds: { x: number; z: number }, cuts: readonly Cut[], surfaceAt: (x: number, z: number) => GroundSurface, grid: GroundGrid = DEFAULT_GROUND_GRID, regions: readonly (readonly [number, number, number, number])[] = [], regionStep = 2, camp: readonly [number, number] = [0, 0]): Entity => {
  const xs = new Set<number>([-bounds.x / 2, bounds.x / 2]);
  const zs = new Set<number>([-bounds.z / 2, bounds.z / 2]);
  for (const cut of cuts) {
    xs.add(cut.x0);
    xs.add(cut.x1);
    zs.add(cut.z0);
    zs.add(cut.z1);
  }
  // The plateau is 800 m by 120 m and a single slab has one value across it,
  // so the ground is cut into cells here: each cell carries its own share of
  // the macro variation below. The cut boundaries stay as they are, so a cell
  // is either wholly inside a hole or wholly outside it.
  const cell = grid.size;
  const [originX, originZ] = grid.origin;
  for (let x = Math.max(-bounds.x / 2, originX - 160); x < Math.min(bounds.x / 2, originX + 160); x += cell) xs.add(Math.round(x * 100) / 100);
  for (let z = Math.max(-bounds.z / 2, originZ - 60); z < Math.min(bounds.z / 2, originZ + 60); z += cell) zs.add(Math.round(z * 100) / 100);
  // A surface that is chosen per cell can only follow a curved outline as
  // closely as the grid allows. A dry pool is 38 m by 18 m on an 8 m grid, so
  // it quantises to a rectangle with hard edges and reads as a hole. The cells
  // over a pool are cut finer, and only there: the pool outline then follows
  // its own ellipse to within two metres instead of eight.
  for (const [poolX, poolZ, radiusX, radiusZ] of regions) {
    for (let x = poolX - radiusX; x <= poolX + radiusX; x += regionStep) {
      if (x > -bounds.x / 2 && x < bounds.x / 2) xs.add(Math.round(x * 100) / 100);
    }
    for (let z = poolZ - radiusZ; z <= poolZ + radiusZ; z += regionStep) {
      if (z > -bounds.z / 2 && z < bounds.z / 2) zs.add(Math.round(z * 100) / 100);
    }
  }

  const xList = [...xs].sort((a, b) => a - b);
  const zList = [...zs].sort((a, b) => a - b);

  const group = new Entity("ground");
  parent.addChild(group);

  for (let ix = 0; ix < xList.length - 1; ix += 1) {
    for (let iz = 0; iz < zList.length - 1; iz += 1) {
      const x0 = xList[ix] as number;
      const x1 = xList[ix + 1] as number;
      const z0 = zList[iz] as number;
      const z1 = zList[iz + 1] as number;
      if (cuts.some((cut) => inside(cut, (x0 + x1) / 2, (z0 + z1) / 2))) continue;
      const width = x1 - x0;
      const depth = z1 - z0;
      const surface = surfaceAt((x0 + x1) / 2, (z0 + z1) / 2);
      // Each slab gets its own tiling so the ground grain keeps the world size
      // it was authored at however big the slab is. A shared material would
      // stretch one tile across two hundred metres.
      const tile = surface.tileMetres;
      const slab = surface.material.clone();
      slab.diffuseVertexColor = true;
      // One texture space for the whole plateau, not one per slab. The mesh
      // below carries world-metre UVs, so the tiling is one tile per `tile`
      // metres and there is no offset to speak of: the grain runs across a cell
      // edge exactly as it runs across the middle of a cell.
      slab.diffuseMapTiling = new Vec2(1 / tile, 1 / tile);
      slab.normalMapTiling = new Vec2(1 / tile, 1 / tile);
      slab.diffuseMapOffset = new Vec2(0, 0);
      slab.normalMapOffset = new Vec2(0, 0);
      // A second sample of the same map, rotated 90 degrees and 2.7x larger.
      // The two periods never line up, so the tile stops reading as a grid even
      // though it is one texture sampled twice.
      if (slab.diffuseMap !== null) {
        slab.diffuseDetailMap = slab.diffuseMap;
        slab.diffuseDetailMapTiling = new Vec2(1 / (tile * 2.7), 1 / (tile * 2.7));
        slab.diffuseDetailMapRotation = 90;
        slab.diffuseDetailMode = "overlay";
      }
      // Large-scale variation, one value per slab. It stays inside a few percent
      // on purpose: a stronger tint turns every slab edge into a visible line,
      // which is the grid the macro is supposed to remove.
      const macro = 0.95 + 0.09 * macroNoise((x0 + x1) / 2, (z0 + z1) / 2);
      slab.diffuse = new Color(slab.diffuse.r * macro, slab.diffuse.g * macro, slab.diffuse.b * macro);
      slab.update();
      // The slab is a grid, not a box: the relief needs vertices to move, and a
      // box has four. Two metres is the step the ridge wavelength can carry
      // without turning into a terrace; the coarse cells outside the dig are cut
      // at the same two metres so the surface does not step down between them.
      const stepsX = Math.max(1, Math.min(24, Math.ceil(width / 2)));
      const stepsZ = Math.max(1, Math.min(24, Math.ceil(depth / 2)));
      const count = (stepsX + 1) * (stepsZ + 1);
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      const uvs = new Float32Array(count * 2);
      const colours = new Float32Array(count * 4);
      for (let iy = 0; iy <= stepsZ; iy += 1) {
        for (let ix2 = 0; ix2 <= stepsX; ix2 += 1) {
          const at = iy * (stepsX + 1) + ix2;
          const px = x0 + (width * ix2) / stepsX;
          const pz = z0 + (depth * iy) / stepsZ;
          const py = groundRelief(px, pz, cuts, bounds);
          positions[at * 3] = px;
          positions[at * 3 + 1] = py;
          positions[at * 3 + 2] = pz;
          const dx = (groundRelief(px + 0.35, pz, cuts, bounds) - groundRelief(px - 0.35, pz, cuts, bounds)) / 0.7;
          const dz = (groundRelief(px, pz + 0.35, cuts, bounds) - groundRelief(px, pz - 0.35, cuts, bounds)) / 0.7;
          const length = Math.hypot(dx, 1, dz);
          normals[at * 3] = -dx / length;
          normals[at * 3 + 1] = 1 / length;
          normals[at * 3 + 2] = -dz / length;
          uvs[at * 2] = px;
          uvs[at * 2 + 1] = pz;
          const tone = groundMacro(px, pz, camp);
          colours[at * 4] = tone;
          colours[at * 4 + 1] = tone * 0.995;
          colours[at * 4 + 2] = tone * 0.988;
          colours[at * 4 + 3] = 1;
        }
      }
      const indices = new Uint32Array(stepsX * stepsZ * 6);
      let write = 0;
      for (let iy = 0; iy < stepsZ; iy += 1) {
        for (let ix2 = 0; ix2 < stepsX; ix2 += 1) {
          const a0 = iy * (stepsX + 1) + ix2;
          const b0 = a0 + 1;
          const c0 = a0 + stepsX + 1;
          const d0 = c0 + 1;
          indices[write] = a0; indices[write + 1] = c0; indices[write + 2] = b0;
          indices[write + 3] = b0; indices[write + 4] = c0; indices[write + 5] = d0;
          write += 6;
        }
      }
      const mesh = new Mesh(app.graphicsDevice);
      mesh.setPositions(positions, 3, count);
      mesh.setNormals(normals, 3, count);
      mesh.setUvs(0, uvs, 2, count);
      mesh.setColors(colours, 4, count);
      mesh.setIndices(indices);
      mesh.update(PRIMITIVE_TRIANGLES);
      const node = new Entity(`ground-slab-${ix}-${iz}-${surface.kind}`);
      node.addComponent("render", { meshInstances: [new MeshInstance(mesh, slab)] });
      group.addChild(node);
      const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
      if (render !== undefined) {
        render.castShadows = false;
        render.receiveShadows = true;
      }
    }
  }
  return group;
};

/**
 * The plateau the level does not describe.
 *
 * `worldBounds` is the play area, not the world: Giza is 800 by 120 metres, so
 * looking along the short axis the built ground ended sixty metres out and the
 * sky's own lower hemisphere showed through beyond it as a dark band across
 * every frame. This is one plane, one draw call, a little below the detailed
 * ground so it is only ever seen past the edge of it.
 */
export const buildFarGround = (parent: Entity, bounds: { x: number; z: number }, material: StandardMaterial): Entity => {
  const reach = Math.max(4000, Math.max(bounds.x, bounds.z) * 5);
  const outerX = reach;
  const outerZ = reach;
  const innerX = bounds.x;
  const innerZ = bounds.z;
  const group = new Entity("far-ground");
  parent.addChild(group);
  // A ring, not a plane: the hole is exactly the level's own bounds, so the
  // ground outside the play area is covered and nothing inside it is touched.
  // A plane across the whole world would lie over the pit and bury it.
  const bands: readonly (readonly [string, number, number, number, number])[] = [
    // name, centre x, centre z, size x, size z
    ["north", 0, -(innerZ + outerZ) / 4, outerX, (outerZ - innerZ) / 2],
    ["south", 0, (innerZ + outerZ) / 4, outerX, (outerZ - innerZ) / 2],
    ["east", (innerX + outerX) / 4, 0, (outerX - innerX) / 2, innerZ],
    ["west", -(innerX + outerX) / 4, 0, (outerX - innerX) / 2, innerZ],
  ];
  for (const [name, x, z, sizeX, sizeZ] of bands) {
    const slab = material.clone();
    slab.diffuseMapTiling = new Vec2(sizeX / 4, sizeZ / 4);
    slab.normalMapTiling = new Vec2(sizeX / 4, sizeZ / 4);
    slab.update();
    const node = new Entity(`far-ground-${name}`);
    node.addComponent("render", { type: "box", material: slab });
    node.setLocalScale(sizeX, 0.4, sizeZ);
    node.setLocalPosition(x, -0.25, z);
    group.addChild(node);
    const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
    if (render !== undefined) {
      render.castShadows = false;
      render.receiveShadows = true;
    }
  }
  return group;
};

/** Distant dunes: the horizon needs a silhouette, not a straight edge. */
export const buildDunes = (parent: Entity, bounds: { x: number; z: number }, lib: MaterialLibrary): Entity => {
  const group = new Entity("distant-dunes");
  parent.addChild(group);
  const count = 18;
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 + 0.4;
    const radius = Math.max(bounds.x, bounds.z) * (0.18 + ((index * 37) % 11) / 60);
    const width = 70 + ((index * 53) % 90);
    const height = 5 + ((index * 29) % 11);
    const dune = new Entity(`dune-${index}`);
    dune.addComponent("render", { type: "sphere", material: lib.dune });
    noShadow(dune);
    dune.setLocalScale(width, height * 2, width * 0.8);
    dune.setLocalPosition(Math.cos(angle) * radius, -height * 0.75, Math.sin(angle) * radius);
    group.addChild(dune);
  }
  return group;
};

export const horizonColour = (): Color => new Color(HORIZON_COLOUR.r, HORIZON_COLOUR.g, HORIZON_COLOUR.b);

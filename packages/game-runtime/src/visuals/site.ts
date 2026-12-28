/**
 * Atmosphere, light and terrain for an open desert site.
 *
 * Three things separate "a plane with props" from a place: a sun that casts
 * shadows, air that thickens toward the horizon so sky and ground meet in haze
 * instead of a hard line, and ground geometry that can have holes in it.
 */
import { BLEND_ADDITIVE, Color, Entity, FOG_EXP2, SHADOW_PCF3, StandardMaterial, Vec2, type Application } from "playcanvas";
import { createTexture } from "./textures.js";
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
    color: new Color(1, 0.88, 0.72),
    // With an environment atlas lighting the scene, the sun is no longer the
    // only source: it is the key, not the whole exposure.
    intensity: 0.78,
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
  fog.type = FOG_EXP2;
  // The fog takes the sky's own horizon colour, so the far ground dissolves
  // into the sky instead of meeting it at a line. A cooler fog was tried and
  // bleached the mid-ground: it read as overcast haze rather than dawn dust.
  fog.color = HORIZON_COLOUR;
  // A real sky already carries the haze at the horizon; dense fog on top of it
  // washes the ground to white by the middle distance.
  fog.density = 0.0012;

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
export interface GroundGrid {
  /** Edge length of one cell in metres. */
  readonly size: number;
  /** World x/z the grid is laid out from. */
  readonly origin: readonly [number, number];
}

/** The grid a manifest gets when it does not describe one. */
export const DEFAULT_GROUND_GRID: GroundGrid = { size: 16, origin: [0, 0] };

export const buildGround = (app: Application, parent: Entity, bounds: { x: number; z: number }, cuts: readonly Cut[], material: StandardMaterial, grid: GroundGrid = DEFAULT_GROUND_GRID): Entity => {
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

  const xList = [...xs].sort((a, b) => a - b);
  const zList = [...zs].sort((a, b) => a - b);
  const detail = 4;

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
      // Each slab gets its own tiling so the sand detail stays at 4 m per tile
      // however big the slab is. A shared material would stretch one tile across
      // two hundred metres.
      const slab = material.clone();
      slab.diffuseMapTiling = new Vec2(width / detail, depth / detail);
      slab.normalMapTiling = new Vec2(width / detail, depth / detail);
      // Every slab samples from a different corner of the texture. Shared
      // tiling repeats the same grain in a grid, which reads as a pattern from
      // a few metres away; the hash keeps the world identical on every load.
      const offsetX = ((ix * 37 + iz * 11) % 7) / 7;
      const offsetZ = ((ix * 13 + iz * 29) % 5) / 5;
      slab.diffuseMapOffset = new Vec2(offsetX, offsetZ);
      // The relief keeps a tighter scale than the colour: it is the only thing
      // still carrying detail once the colour map has blurred out.
      slab.normalMapTiling = new Vec2(width / 1.1, depth / 1.1);
      slab.normalMapOffset = new Vec2(offsetX, offsetZ);
      const macro = 0.9 + 0.2 * macroNoise((x0 + x1) / 2, (z0 + z1) / 2);
      slab.diffuse = new Color(slab.diffuse.r * macro, slab.diffuse.g * macro, slab.diffuse.b * macro);
      slab.update();
      const node = new Entity(`ground-slab-${ix}-${iz}`);
      node.addComponent("render", { type: "box", material: slab });
      node.setLocalScale(width, 0.4, depth);
      node.setLocalPosition((x0 + x1) / 2, -0.2, (z0 + z1) / 2);
      group.addChild(node);
      const render = (node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
      if (render !== undefined) {
        render.castShadows = false;
        render.receiveShadows = true;
      }
    }
  }
  void app;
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

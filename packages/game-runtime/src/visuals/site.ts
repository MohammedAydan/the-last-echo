/**
 * Atmosphere, light and terrain for an open desert site.
 *
 * Three things separate "a plane with props" from a place: a sun that casts
 * shadows, air that thickens toward the horizon so sky and ground meet in haze
 * instead of a hard line, and ground geometry that can have holes in it.
 */
// FOG_EXP2 is gone with the fog itself: the air is solved in `atmosphere.ts`
// from the sky's own horizon band, and this file no longer sets it.
import { BLEND_ADDITIVE, Color, Entity, Mesh, MeshInstance, PRIMITIVE_TRIANGLES, SHADOW_PCF3, StandardMaterial, Vec2, type Application } from "playcanvas";
import { SHADOW_MAP_SIZE, SHADOW_TEXEL_METRES, shadowNormalOffsetFor } from "./shadow-bias.js";
import { createRelief, fbm, type Cut } from "@echo/terrain";
import { createTexture } from "./textures.js";
import type { MaterialLibrary } from "./materials.js";
import { isTwoSetGround, setSurfaceMetres } from "./materials.js";
import { groundMacroTone } from "./ground-tone.js";

/**
 * Where the sun stands, in the compass the skyline established: +Z is north,
 * +X is east, and the azimuth is degrees clockwise from north.
 *
 * 14 degrees, and this is a measurement rather than an argument. The arm was
 * shot from one pose in one run at azimuths 14 and 117 and intensities 2.07 and
 * 3.0 (`?sunaz=`, `?sun=`), and the frames answered it: at 117 the three
 * pyramids are near-black silhouettes at either intensity, and at 14 with an
 * intensity of 3.0 their faces are lit stone. The reasoning that put this at 117
 * - that a December sunrise at Giza is 117 degrees, and that a sun behind the
 * player lights the stone - is sound about the compass and wrong about this
 * frame, and the frame is what the player sees.
 *
 * 117 is still reachable with `?sunaz=117`; it is no longer the default.
 */
export const SUN_AZIMUTH_DEG = 14;
export const SUN_ELEVATION_DEG = 22;
/**
 * How far the sun's shadow map reaches, in metres.
 *
 * Exported because it is an invariant, not a taste: the caster budget in
 * `boot.ts` decides which objects pay for a shadow draw, and a budget that
 * reaches further than the map is paying for draws the map has no pixels to
 * show. The two numbers are one number, so they are one constant.
 */
export const SUN_SHADOW_DISTANCE = 32;

// The haze takes the dust colour measured from aarfontein_sunrise one degree
// above the horizon on the anti-sun side, #c4a898, converted to linear because
// that is the space the fog and the clear colour are applied in. The sun side
// of a real dawn warms to #fbf3cf, but a fog has one colour: the warmth comes
// from the sky itself rather than from the air.
export const HORIZON_COLOUR = new Color(0.552, 0.445, 0.314);

/** The sun's angles, in degrees, in the convention the light and the sky share. */
export interface SunAngles {
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
}

/** The level's own sun, for a level that has not measured one. */
export const SUN_ANGLES: SunAngles = { azimuthDeg: SUN_AZIMUTH_DEG, elevationDeg: SUN_ELEVATION_DEG };

/**
 * The sun's intensity, with no arm on it.
 *
 * One number in one place because it is read in two: the light it is set to, and
 * the probe that says what the light got. Two literals would be two sources of
 * truth for the same quantity, and the day one of them was edited the frame would
 * disagree with the number that claims to describe it - which is the failure this
 * file has already had once, when the probe published the constants while the
 * light was built from the sky's own sun.
 *
 * 3.0, measured: at azimuth 14 the three pyramids' faces read as lit stone at
 * 3.0 and as near-black silhouettes at 2.07, and the fill scaling in
 * `buildLighting` is written against this number.
 */
export const SUN_INTENSITY = 3.0;

/** Unit vector toward a sun at these angles. */
export const sunDirectionAt = (azimuthDeg: number, elevationDeg: number): readonly [number, number, number] => {
  const azimuth = (azimuthDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  return [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)];
};

/** Unit vector from the site toward the level's sun. */
export const sunDirection = (): readonly [number, number, number] => sunDirectionAt(SUN_AZIMUTH_DEG, SUN_ELEVATION_DEG);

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

/**
 * `?sun=` is a measurement arm, not a setting.
 *
 * The sun is the only lever that raises the lit side without raising the
 * ambient: the environment atlas is scaled separately (`ATLAS_FILL_GAIN`) and
 * `scene.skyboxIntensity` moves the drawn sky and the atlas together. Whether a
 * shadow reads at all is the ratio between the two, so the sweep that settles it
 * is three intensities from one pose, and three builds to get them is three
 * chances for the pose to differ.
 *
 * With no parameter the intensity is the number below, unchanged. The value is
 * published so the frame carries the number it was drawn at instead of relying
 * on the URL that was typed.
 */
const sunIntensityArm = (): number | null => {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  // `?lights=off` is the sun and the environment together; `?sun=0` is the sun
  // alone, and it has to be expressible - a zero that reads as "no parameter"
  // would make the one frame that matters the one frame that cannot be shot.
  if (params.get("lights") === "off") return 0;
  const raw = params.get("sun");
  if (raw === null) return null;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/** One shadow-casting sun, one cool sky fill, and filmic tone mapping. */
/**
 * The sun the scene is lit by.
 *
 * Its angles come from the sky asset, not from the level: a level that names a
 * sky and a sun separately can name two different suns, and the frame then
 * shows a disc in one place and shadows pointing away from another. Measured
 * on `qwantani_sunrise_puresky`: the file's sun sits at azimuth 36 and the
 * level's constant at 14, which is two suns twenty-two degrees apart.
 * `boot.ts` samples the file and hands the answer in here, so there is one
 * source of truth and a new sky cannot arrive out of step with the light.
 */
export const buildLighting = (app: Application, parent: Entity, sunAngles: SunAngles = SUN_ANGLES): LightingHandle => {
  app.scene.ambientLight = new Color(0.18, 0.17, 0.16);
  const arm = sunIntensityArm();
  const sunIntensity = arm ?? SUN_INTENSITY;
  // `?shadows=0` is a measurement arm, not a setting. A frame whose ground is
  // dark has two possible owners: the light is not reaching the surface, or the
  // shadow term is taking it away. Turning the sun's shadow off separates them
  // from one pose in one build, and the answer is a number - the ground's mean
  // luma in the two frames - rather than an argument about which subsystem is
  // at fault.
  const shadowsOff = typeof window === "undefined"
    ? false
    : new URLSearchParams(window.location.search).get("shadows") === "0";
  // The angles the light is actually aimed with, not the constants that stand
  // in for them. This used to publish `SUN_ELEVATION_DEG`, so a frame lit by the
  // sky's 1.9 degree sun reported 22 - the number that was supposed to expose the
  // disagreement was the one hiding it.
  (globalThis as { __ECHO_SUN__?: unknown }).__ECHO_SUN__ = {
    intensity: sunIntensity,
    arm: arm !== null,
    elevationDeg: sunAngles.elevationDeg,
    azimuthDeg: sunAngles.azimuthDeg,
    // What the light falls back to when nothing measured a sun, so a frame can
    // say "22 because nobody told me" rather than "22, measured".
    defaultElevationDeg: SUN_ANGLES.elevationDeg,
    aimedFromSky: sunAngles !== SUN_ANGLES,
    // The shadow lookup's offset is derived from the sun, so a frame can read
    // what it got and check it against the texel it has to clear.
    shadowTexelMetres: SHADOW_TEXEL_METRES,
    normalOffsetBias: shadowNormalOffsetFor(sunAngles.elevationDeg),
  };

  const sun = new Entity("sun-light");
  sun.addComponent("light", {
    type: "directional",
    color: new Color(1, 0.94, 0.88),
    // With an environment atlas lighting the scene, the sun is no longer the
    // only source: it is the key, not the whole exposure.
    //
    // 3.0, measured: the arm was shot at 2.07 and 3.0 from one pose, and at the
    // bearing above 3.0 is the intensity at which the pyramids' faces read as
    // lit stone rather than as near-black. The history below is why 2.07 was
    // where it was, and it is kept because the fill scaling it describes is
    // still true.
    //
    // 2.07, not 1.05, because the atlas' fill was scaled to 0.504 in the bake
    // (`ATLAS_FILL_GAIN`, boot.ts). Measured contributions before: sun 0.373,
    // atlas 0.700, fill 0.028, lit 1.101, shadow 0.728, lit-to-shadow 1.51. The
    // fill scale takes the shadow side to 0.367, and this intensity takes the
    // sun to 0.734 so the lit side stays at 1.101 and the ratio becomes 3.00.
    // The lit side is deliberately unchanged: it is what keeps the exposure, the
    // sky's own luma and the sunlit sand where they are, so the frame moves in
    // one direction only. At a 22 degree sun, clear-sky diffuse is a tenth to a
    // fifth of the global horizontal irradiance, which puts flat sand at 4 to 5:
    // 3.00 is a step toward that, not past it.
    intensity: sunIntensity,
    castShadows: !shadowsOff,
    shadowDistance: SUN_SHADOW_DISTANCE,
    shadowResolution: SHADOW_MAP_SIZE,
    shadowType: SHADOW_PCF3,
    // Neither unit here is a distance along the ground, and the earlier note in
    // this spot was wrong about both. For a directional light the engine applies
    // `shadowBias` as a polygon offset while it draws the shadow map -
    // `shadowDepthState.depthBias = shadowBias * -1e3`, so 200 depth-buffer
    // units - and the shader's comparison path says "depth bias is already
    // applied on render" and never reads it. It moves no sample point.
    // `normalOffsetBias` is the one that moves: the shader offsets the sample by
    // `normal * shadowParams.y`, so 0.05 is five centimetres along the surface
    // normal, which at a 3.75 cm texel is 1.33 texels.
    shadowBias: 0.2,
    normalOffsetBias: shadowNormalOffsetFor(sunAngles.elevationDeg),
  });
  // PlayCanvas aims a directional light along its node's -Y, not its -Z: the
  // renderer takes the world matrix's Y column and negates it
  // (`wtm.getY(directional._direction).mulScalar(-1)` in the engine). Aiming
  // this node with the sun's elevation as a pitch therefore put the light at
  // 90 - elevation, which is 68 degrees above the horizon instead of 22: the
  // scene was lit from almost overhead, the sky's own sun disc sat where the
  // light was not, and no shadow ever fell where the sun said it should. The
  // pitch that puts -Y along the sun is 90 - elevation, and the azimuth is
  // unchanged because it is a rotation about the axis the engine reads.
  sun.setEulerAngles(90 - sunAngles.elevationDeg, sunAngles.azimuthDeg, 0);
  sun.setLocalPosition(0, 40, 0);
  parent.addChild(sun);

  const fill = new Entity("sky-fill");
  fill.addComponent("light", {
    type: "directional",
    color: new Color(0.58, 0.62, 0.7),
    // Scaled with the atlas (0.028 -> 0.014), because it is the same light: the
    // sky's own cool fill, aimed from above and behind the sun. Moving one and
    // not the other would change the shadow's hue as well as its level, and the
    // hue is not what this change is about.
    intensity: 0.06,
    castShadows: false,
  });
  // The same convention as the sun above: a directional light points along its
  // node's -Y, so the pitch is 90 minus the elevation it should have. At -38 it
  // was sitting at 52 degrees instead of 38, which is a fill from closer to
  // overhead than intended.
  fill.setEulerAngles(90 - 38, sunAngles.azimuthDeg + 165, 0);
  parent.addChild(fill);

  // The air is not set here any more: it is solved from the sky's own horizon
  // band in `visuals/atmosphere.ts`, because a fog colour that was remembered
  // instead of measured is what put a warm wall under a cool sky.
  return {
    sun,
    dispose: () => {
      sun.destroy();
      fill.destroy();
    },
  };
};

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
export interface GroundGrid {
  /** Edge length of one cell in metres. */
  readonly size: number;
  /** World x/z the grid is laid out from. */
  readonly origin: readonly [number, number];
}

/** The grid a manifest gets when it does not describe one. */
export const DEFAULT_GROUND_GRID: GroundGrid = { size: 16, origin: [0, 0] };

/**
 * How far the ground's uv is pushed sideways, and over what distance.
 *
 * The tile repeats every 1.2 m, and a period the eye can name is a period the eye
 * will find: neighbouring tiles arrive in the same phase, so the pattern lines up
 * across them and the plateau reads as wallpaper however good the sand inside the
 * tile is. Shrinking the tile is the obvious answer and the wrong one - the
 * features inside it shrink with it, so the ripple that gives sand its character
 * mips away at a quarter of the distance.
 *
 * So the tile stays 1.2 m and the ripple stays 13 cm, and the uv is displaced by a
 * noise field that varies over twelve metres: two tiles a metre apart no longer
 * arrive in the same phase, and the period stops being findable without anything
 * inside the tile changing. It is the standard fix, and it costs one fbm per
 * vertex - the mesh is two metres a cell, so that is a smooth field, not a
 * per-pixel cost.
 *
 * The amplitude is a fraction of a tile, in world metres, because the uv this
 * displaces is in world metres: 0.18 m is 15% of a 1.2 m tile.
 */
const GROUND_UV_WARP_METRES = 12;
const GROUND_UV_WARP_AMPLITUDE = 0.18;

/** The displacement at a world point. Two seeds, so u and v do not move together. */
export const groundUvWarp = (x: number, z: number): readonly [number, number] => [
  (fbm(x / GROUND_UV_WARP_METRES, z / GROUND_UV_WARP_METRES, 2, 2, 41.7) - 0.5) * 2 * GROUND_UV_WARP_AMPLITUDE,
  (fbm(x / GROUND_UV_WARP_METRES + 17.3, z / GROUND_UV_WARP_METRES - 9.1, 2, 2, 73.9) - 0.5) * 2 * GROUND_UV_WARP_AMPLITUDE,
];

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
      // A material that mixes a second set keeps the detail slot for that set and
      // carries its own second sample of the tile inside its albedo chunk.
      const twoSet = isTwoSetGround(surface.material);
      const slab = surface.material.clone();
      slab.diffuseVertexColor = true;
      // One texture space for the whole plateau, not one per slab. The mesh
      // below carries world-metre UVs, so the tiling is one tile per `tile`
      // metres and there is no offset to speak of: the grain runs across a cell
      // edge exactly as it runs across the middle of a cell.
      setSurfaceMetres(slab, tile);
      // A second sample of the same map, rotated 90 degrees and 2.7x larger.
      // The two periods never line up, so the tile stops reading as a grid even
      // though it is one texture sampled twice.
      if (slab.diffuseMap !== null && !twoSet) {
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
      const relief = createRelief({ bounds, cuts });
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
          const py = relief(px, pz);
          positions[at * 3] = px;
          positions[at * 3 + 1] = py;
          positions[at * 3 + 2] = pz;
          const dx = (relief(px + 0.35, pz) - relief(px - 0.35, pz)) / 0.7;
          const dz = (relief(px, pz + 0.35) - relief(px, pz - 0.35)) / 0.7;
          const length = Math.hypot(dx, 1, dz);
          normals[at * 3] = -dx / length;
          normals[at * 3 + 1] = 1 / length;
          normals[at * 3 + 2] = -dz / length;
          // The tile is displaced, not resized: see groundUvWarp. Both
          // components are functions of the world point, so two slabs that share
          // an edge agree about the displacement along it.
          const [warpU, warpV] = groundUvWarp(px, pz);
          uvs[at * 2] = px + warpU;
          uvs[at * 2 + 1] = pz + warpV;
          const tone = groundMacroTone(px, pz, camp);
          colours[at * 4] = tone.r;
          colours[at * 4 + 1] = tone.g;
          colours[at * 4 + 2] = tone.b;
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
 * World metres one repeat of the far ground's maps covers.
 *
 * Twelve, not the plateau's 1.2: at 40 m a pixel row covers 1.17 m of ground
 * along depth and at 80 m about 4.7 m, so a 12 m tile with 6 m of content in it
 * puts 4 to 8 pixels across a feature for the whole range the far ground is
 * seen at. The near tile is one pixel wide at 40 m, which is aliasing rather
 * than detail. The terrain's rings and this ring are the same ground at the
 * same distances, so they take the same number and it is stated once.
 */
export const FAR_GROUND_TILE_METRES = 12;

/**
 * The plateau the level does not describe.
 *
 * `worldBounds` is the play area, not the world: Giza is 800 by 120 metres, so
 * looking along the short axis the built ground ended sixty metres out and the
 * sky's own lower hemisphere showed through beyond it as a dark band across
 * every frame. This is one ring, four draws, a little below the detailed ground
 * so it is only ever seen past the edge of it.
 *
 * USED: `scene.ts`, the arm where the terrain asset did not load. That is the
 * only state it belongs in - the terrain's rings carry the relief, the valley
 * and the village, and a flat plane laid over them would bury all three, which
 * is what the first version of this did. With no rings, `heightAt` answers 0
 * past `worldBounds` and nothing is drawn there, so the ring is the ground.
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
    // The metres travel with the surface: setSurfaceMetres carries the gloss
    // tiling and the second colour sample along with the colour and normal
    // ones, so a band cannot end up with two maps at 12 m and two at the source
    // material's 1.2 m.
    setSurfaceMetres(slab, FAR_GROUND_TILE_METRES);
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

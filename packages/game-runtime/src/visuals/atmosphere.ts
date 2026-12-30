/**
 * The air between the camera and everything else.
 *
 * A desert frame is mostly sky and distance, and the two ways that read as an
 * old game are both atmosphere faults rather than material ones: a fog that is
 * one flat colour from every direction, and a fog that saturates long before
 * the far clip so the far ground becomes a wall of that colour instead of
 * ground dissolving into sky.
 *
 * Both are fixed the same way, by asking the sky what colour the air is. The
 * skybox that is actually drawn is an equirectangular Radiance file, so its
 * horizon band can be read here, in linear radiance, and the fog colour set to
 * exactly what that band renders at after the skybox exposure. Fogged geometry
 * then converges on the sky it sits under, which is what removes the seam, and
 * the density is solved from the far clip instead of picked by eye, which is
 * what gives the distance a gradient instead of a wall.
 *
 * The honest limitation of this default path: the engine's fog has one colour,
 * so it cannot be warmer toward the sun than away from it. The sun-tinted air
 * lives in the volumetric path below, which is opt-in because `AGENTS.md`
 * forbids high-cost volumetrics as a default.
 */
import { BLEND_ADDITIVE, Color, Entity, FOG_EXP2, FOG_NONE, StandardMaterial, type Application, type CameraFrame, type LightComponent } from "playcanvas";

/** A colour in linear radiance, the space the fog and the skybox both work in. */
export type LinearRgb = readonly [number, number, number];

export interface HorizonSample {
  /** Mean of the horizon band over every azimuth, in linear radiance. */
  readonly mean: LinearRgb;
  /** The same band toward the sun, where a real dawn is warmest. */
  readonly sunward: LinearRgb;
  /** The same band away from the sun. */
  readonly antisun: LinearRgb;
  /** Where the band sat in the file, as a fraction of the image height. */
  readonly centre: number;
  /** How many rows were averaged. */
  readonly rows: number;
  /** Brightness ratio between the warmest and coolest azimuth, for the report. */
  readonly spread: number;
}

export interface RadianceImage {
  readonly width: number;
  readonly height: number;
  /** Linear RGB, three floats per pixel, row-major from the top. */
  readonly data: Float32Array;
}

const ldexp = (value: number, exponent: number): number => value * 2 ** exponent;

/**
 * Radiance (.hdr) reader for the 32-bit RGBE format the sky assets ship in.
 *
 * Only what a horizon sample needs: the header, the resolution line and the
 * pixels. Both scanline encodings are handled, because a file re-exported by a
 * different tool is not a reason for the air to fall back to a guess.
 */
export const parseRadiance = (bytes: Uint8Array): RadianceImage => {
  let cursor = 0;
  const readLine = (): string => {
    let line = "";
    while (cursor < bytes.length) {
      const code = bytes[cursor] as number;
      cursor += 1;
      if (code === 0x0a) break;
      line += String.fromCharCode(code);
    }
    return line;
  };
  const magic = readLine();
  if (magic !== "#?RADIANCE" && magic !== "#?RGBE") {
    throw new Error(`not a Radiance file: first line was "${magic.slice(0, 16)}"`);
  }
  // The header ends at a blank line; FORMAT is the only field that matters.
  let format = "";
  for (;;) {
    const line = readLine();
    if (line.length === 0) break;
    if (line.startsWith("FORMAT=")) format = line.slice("FORMAT=".length).trim();
  }
  if (format !== "32-bit_rle_rgbe") throw new Error(`unsupported Radiance format "${format}"`);
  const resolution = readLine().trim().split(/\s+/);
  if (resolution.length !== 4) throw new Error(`unreadable Radiance resolution line "${resolution.join(" ")}"`);
  const [firstAxis, firstCount, secondAxis, secondCount] = resolution as [string, string, string, string];
  const height = Number(firstCount);
  const width = Number(secondCount);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`unreadable Radiance size ${width}x${height}`);
  }
  if (firstAxis !== "-Y" || secondAxis !== "+X") {
    throw new Error(`unsupported Radiance orientation ${firstAxis} ${secondAxis}`);
  }
  const data = new Float32Array(width * height * 3);
  const scanline = new Uint8Array(width * 4);
  const decode = (source: Uint8Array, offset: number, index: number): void => {
    const exponent = source[offset + 3] as number;
    const scale = exponent === 0 ? 0 : ldexp(1, exponent - 136);
    data[index] = ((source[offset] as number) + 0.5) * scale;
    data[index + 1] = ((source[offset + 1] as number) + 0.5) * scale;
    data[index + 2] = ((source[offset + 2] as number) + 0.5) * scale;
  };
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 3;
    const newRle = width >= 8 && width <= 0x7fff
      && bytes[cursor] === 2 && bytes[cursor + 1] === 2
      && (((bytes[cursor + 2] as number) << 8) | (bytes[cursor + 3] as number)) === width;
    if (newRle) {
      cursor += 4;
      for (let channel = 0; channel < 4; channel += 1) {
        let x = 0;
        while (x < width) {
          const count = bytes[cursor] as number;
          cursor += 1;
          if (count > 128) {
            const run = count - 128;
            const value = bytes[cursor] as number;
            cursor += 1;
            for (let i = 0; i < run; i += 1) scanline[(x + i) * 4 + channel] = value;
            x += run;
          } else {
            for (let i = 0; i < count; i += 1) scanline[(x + i) * 4 + channel] = bytes[cursor + i] as number;
            cursor += count;
            x += count;
          }
        }
      }
      for (let x = 0; x < width; x += 1) decode(scanline, x * 4, rowStart + x * 3);
    } else {
      for (let x = 0; x < width; x += 1) {
        decode(bytes, cursor, rowStart + x * 3);
        cursor += 4;
      }
    }
  }
  return { width, height, data };
};

const azimuthOf = (x: number, width: number): number => ((x + 0.5) / width) * 360 - 180;

const angleBetween = (a: number, b: number): number => {
  const delta = Math.abs(((a - b + 540) % 360) - 180);
  return delta;
};

export interface SunSample {
  /** The brightest pixel's radiance in linear RGB. */
  readonly radiance: LinearRgb;
  /** Its azimuth in degrees, measured the same way the light's is. */
  readonly azimuthDeg: number;
  /** Its elevation in degrees above the horizon. */
  readonly elevationDeg: number;
}

/**
 * The brightest point in an equirect sky, which is the sun when the sun is in
 * the image.
 *
 * Measured rather than assumed, because the two files a level names are not
 * always the same sky: at Giza the file that lights the scene has its sun at
 * azimuth 36, elevation 1.9, and the file that is drawn has no sun in it at
 * all - its brightest point is 78 degrees below the horizon.
 */
export const sampleSun = (image: RadianceImage): SunSample => {
  let best = -1;
  let bestX = 0;
  let bestY = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const index = (y * image.width + x) * 3;
      const luminance = 0.2126 * (image.data[index] as number)
        + 0.7152 * (image.data[index + 1] as number)
        + 0.0722 * (image.data[index + 2] as number);
      if (luminance > best) {
        best = luminance;
        bestX = x;
        bestY = y;
      }
    }
  }
  const index = (bestY * image.width + bestX) * 3;
  return {
    radiance: [image.data[index] as number, image.data[index + 1] as number, image.data[index + 2] as number],
    azimuthDeg: ((bestX + 0.5) / image.width) * 360 - 180,
    elevationDeg: (0.5 - (bestY + 0.5) / image.height) * 180,
  };
};

export interface HorizonOptions {
  /** The sun's azimuth in degrees, so the sample can report its warm side. */
  readonly sunAzimuthDeg: number;
  /** Half-height of the band, in degrees above and below the horizon. */
  readonly bandDegrees?: number;
  /** The image row the skybox's horizon sits on, as a fraction of the height. */
  readonly centre?: number;
}

/**
 * Averages the sky's horizon band.
 *
 * The band is the part of the image that a fogged silhouette meets, so it is
 * the part the fog colour has to equal. The sunward and anti-sun halves are
 * kept apart rather than averaged into one number: the gap between them is how
 * much the single-colour fog cannot say, and it is what the volumetric path
 * spends its cost on.
 */
export const sampleHorizon = (image: RadianceImage, options: HorizonOptions): HorizonSample => {
  const bandDegrees = options.bandDegrees ?? 1.5;
  const centre = options.centre ?? 0.5;
  const rows = Math.max(1, Math.round((bandDegrees / 180) * image.height));
  const centreRow = Math.round(centre * image.height);
  const first = Math.max(0, centreRow - rows);
  const last = Math.min(image.height - 1, centreRow + rows);
  const mean: [number, number, number] = [0, 0, 0];
  const sunward: [number, number, number] = [0, 0, 0];
  const antisun: [number, number, number] = [0, 0, 0];
  let count = 0;
  let sunCount = 0;
  let antiCount = 0;
  let warmest = 0;
  let coolest = Number.POSITIVE_INFINITY;
  for (let y = first; y <= last; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const index = (y * image.width + x) * 3;
      const r = image.data[index] as number;
      const g = image.data[index + 1] as number;
      const b = image.data[index + 2] as number;
      mean[0] += r;
      mean[1] += g;
      mean[2] += b;
      count += 1;
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luminance > warmest) warmest = luminance;
      if (luminance < coolest) coolest = luminance;
      const away = angleBetween(azimuthOf(x, image.width), options.sunAzimuthDeg);
      if (away <= 30) {
        sunward[0] += r;
        sunward[1] += g;
        sunward[2] += b;
        sunCount += 1;
      } else if (away >= 150) {
        antisun[0] += r;
        antisun[1] += g;
        antisun[2] += b;
        antiCount += 1;
      }
    }
  }
  const divide = (values: [number, number, number], by: number): LinearRgb =>
    [values[0] / by, values[1] / by, values[2] / by] as const;
  return {
    mean: divide(mean, Math.max(1, count)),
    sunward: divide(sunward, Math.max(1, sunCount)),
    antisun: divide(antisun, Math.max(1, antiCount)),
    centre,
    rows: last - first + 1,
    spread: coolest > 0 ? warmest / coolest : 1,
  };
};

export interface AirOptions {
  /** The sky's horizon band in linear radiance, or null for the procedural dome. */
  readonly horizon: HorizonSample | null;
  /** What the skybox is multiplied by when it is drawn. */
  readonly skyboxIntensity: number;
  /** The camera's far clip: the distance the air has to fade everything into. */
  readonly farClip: number;
  /** The colour to use when there is no sampled sky. */
  readonly fallback: LinearRgb;
}

export interface AirHandle {
  readonly fogColor: LinearRgb;
  /** Luminance of the fog colour: what the sun glow is scaled against. */
  readonly horizonLuminance: number;
  readonly density: number;
  /** The fraction of the way to full fog at the far clip. */
  readonly farFraction: number;
  dispose(): void;
}

/**
 * The fraction of the way to the fog colour that the far clip lands at.
 *
 * Not 1.0: air that is completely opaque at the far clip is a wall with the
 * horizon painted on it. At 0.93 the last of the far ground is still a shape,
 * which is what tells the eye there is distance there and not a backdrop.
 */
const FAR_FRACTION = 0.93;

/** Distance the air is solved against, so a 4 km far clip does not thin it to nothing. */
const SOLVE_DISTANCE_CAP = 1800;

export const configureAir = (app: Application, options: AirOptions): AirHandle => {
  const fog = app.scene.fog;
  const horizon = options.horizon;
  // The fog is applied in linear scene radiance, and the skybox is drawn into
  // the same buffer already multiplied by its intensity, so the air has to be
  // scaled the same way or the two meet at two different brightnesses.
  const scale = horizon === null ? 1 : options.skyboxIntensity;
  const source = horizon === null ? options.fallback : horizon.mean;
  const colour: LinearRgb = [source[0] * scale, source[1] * scale, source[2] * scale];
  const distance = Math.min(options.farClip, SOLVE_DISTANCE_CAP);
  // PlayCanvas exp2 fog: factor = 1 - exp(-(density * depth)^2).
  const reach = Math.sqrt(-Math.log(1 - FAR_FRACTION));
  const density = reach / distance;
  fog.type = FOG_EXP2;
  fog.color = new Color(colour[0], colour[1], colour[2]);
  fog.density = density;
  (globalThis as { __ECHO_AIR__?: unknown }).__ECHO_AIR__ = {
    fogColor: colour,
    density,
    farFraction: FAR_FRACTION,
    solveDistance: distance,
    horizon: horizon === null ? null : {
      mean: horizon.mean,
      sunward: horizon.sunward,
      antisun: horizon.antisun,
      spread: horizon.spread,
      rows: horizon.rows,
      centre: horizon.centre,
    },
    skyboxIntensity: options.skyboxIntensity,
  };
  return {
    fogColor: colour,
    horizonLuminance: 0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2],
    density,
    farFraction: FAR_FRACTION,
    dispose: () => {
      fog.type = FOG_NONE;
    },
  };
};

export interface VolumetricOptions {
  /** The sun's light component: what the fog scatters and shadow-samples. */
  readonly light: LightComponent | null;
  /** The sky's horizon band, which tints the air the same way the flat fog is tinted. */
  readonly horizon: HorizonSample | null;
  readonly fallback: LinearRgb;
  /** The sun's azimuth, so the forward-scatter lobe points the right way. */
  readonly sunAzimuthDeg: number;
  /** The level's far clip, which caps how far the march is worth running. */
  readonly farClip: number;
}

export interface VolumetricHandle {
  readonly enabled: boolean;
  dispose(): void;
}

/**
 * Height fog with the sun in it, and shafts from the lamp heads.
 *
 * Opt-in, and off by default: `AGENTS.md` forbids high-cost volumetrics as a
 * default, and the capture checks that judge a frame run on a software
 * rasteriser where a raymarch is not affordable at all. It is here because it
 * is the only path that can put light in the air between the camera and the
 * pit, and because a scene can have it and not pay for it.
 *
 * The flat fog is switched off while this is on: the pass writes distance fog
 * of its own, and two fogs over one silhouette is a grey band at the horizon.
 */
export const configureVolumetricAir = (
  app: Application,
  frame: CameraFrame,
  options: VolumetricOptions,
): VolumetricHandle => {
  const fog = frame.volumetricFog;
  const horizon = options.horizon;
  const tint = horizon === null ? options.fallback : horizon.mean;
  fog.light = options.light;
  fog.tint = new Color(tint[0], tint[1], tint[2]);
  // Dust holds light: it scatters a good deal forward, which is what makes the
  // sun side of a dawn frame glow and the anti-sun side stay flat and cool.
  fog.anisotropy = 0.72;
  fog.density = 0.014;
  fog.heightBase = 0;
  fog.heightFalloff = 0.045;
  fog.extinction = 0.65;
  fog.intensity = 1.1;
  fog.ambientColor = new Color(tint[0] * 0.5, tint[1] * 0.5, tint[2] * 0.55);
  fog.ambientIntensity = 0.4;
  fog.maxDistance = Math.min(options.farClip, 700);
  // Twelve steps at half resolution: the shape the cost model priced at about
  // 0.17 ms, and TAA is on in the frame this runs in, so the steps are resolved
  // temporally instead of paid for in steps.
  fog.steps = 12;
  fog.scale = 0.5;
  fog.localOmniLights = true;
  fog.localIntensity = 1.4;
  fog.localSteps = 8;
  app.scene.fog.type = FOG_NONE;
  (globalThis as { __ECHO_AIR__?: unknown }).__ECHO_AIR__ = {
    ...((globalThis as { __ECHO_AIR__?: Record<string, unknown> }).__ECHO_AIR__ ?? {}),
    volumetric: {
      light: options.light === null ? null : true,
      density: fog.density,
      heightFalloff: fog.heightFalloff,
      anisotropy: fog.anisotropy,
      maxDistance: fog.maxDistance,
      steps: fog.steps,
      scale: fog.scale,
      localOmniLights: fog.localOmniLights,
    },
  };
  return {
    enabled: options.light !== null,
    dispose: () => {
      fog.light = null;
      fog.localOmniLights = false;
    },
  };
};

/**
 * The sun, drawn where the light comes from.
 *
 * The procedural dome had a disc and three additive shells; the HDR path
 * replaced the dome and kept neither, so the sky the player sees has no sun in
 * it at all. Measured on the files the level names: the drawn skybox
 * (`sky.dawn.desert_01_groundclamp`) peaks at radiance 8.3, and the brightest
 * point in it is 78 degrees BELOW the horizon - the sun is not in the image.
 * The sun is in the file that only lights the scene (peak 1050, azimuth 36,
 * elevation 1.9), and that file is never drawn.
 *
 * So the glow cannot be a falloff added around an existing disc. It is the sun.
 * It goes where the light goes - azimuth 14, elevation 22, the direction every
 * shadow in the level is cast from - because a sun drawn anywhere else would
 * disagree with the shadows, which is a worse lie than no sun.
 *
 * The profile is a stack of additive shells whose summed radiance peaks at
 * just under two, so ACES rolls the core off instead of clipping it flat and a
 * frame without tone mapping still shows a gradient rather than a white disc.
 */
export interface SunGlowOptions {
  /** Unit vector from the site toward the light. */
  readonly direction: readonly [number, number, number];
  /** Where the dome sits, so the glow sits just inside it. */
  readonly distance: number;
  /** Scene radius, which is what the shell sizes are relative to. */
  readonly radius: number;
  /** The sun's measured radiance, for the record and for the colour. */
  readonly radiance: LinearRgb;
  /** The sky's own horizon luminance, which the glow is scaled against. */
  readonly horizonLuminance: number;
}

export interface SunGlowHandle {
  dispose(): void;
}

/** The sun at 22 degrees is warmer than noon and far whiter than the horizon. */
const SUN_COLOUR: LinearRgb = [1, 0.78, 0.55];

/**
 * Six shells from a hard core out to a wide aureole.
 *
 * The scales double roughly every step and the opacities fall by about the
 * same ratio, so the summed profile is close to inverse-square: bright at the
 * core, still measurable eight radii out, with no visible ring at any step.
 */
const GLOW_SHELLS: readonly (readonly [number, number])[] = [
  [0.0035, 0.42],
  [0.008, 0.3],
  [0.018, 0.2],
  [0.04, 0.12],
  [0.085, 0.06],
  [0.18, 0.028],
];

export const buildSunGlow = (parent: Entity, options: SunGlowOptions): SunGlowHandle => {
  const materials: StandardMaterial[] = [];
  const shells: Entity[] = [];
  // Brighter sun, wider aureole, but never more than the tone mapper can roll
  // off: the peak is clamped so a bright sun spreads instead of blowing out.
  const horizon = Math.max(0.05, options.horizonLuminance);
  const sunLuminance = 0.2126 * options.radiance[0] + 0.7152 * options.radiance[1] + 0.0722 * options.radiance[2];
  const boost = Math.min(2.2, Math.max(0.6, Math.sqrt(sunLuminance / horizon) / 8));
  for (const [scale, opacity] of GLOW_SHELLS) {
    const material = new StandardMaterial();
    material.useLighting = false;
    material.useFog = false;
    material.emissive = new Color(SUN_COLOUR[0], SUN_COLOUR[1], SUN_COLOUR[2]);
    material.emissiveIntensity = 1;
    material.opacity = Math.min(0.95, opacity * boost);
    material.blendType = BLEND_ADDITIVE;
    material.depthWrite = false;
    material.update();
    materials.push(material);
    const shell = new Entity("sun-glow");
    shell.addComponent("render", { type: "sphere", material, castShadows: false, receiveShadows: false });
    shell.setLocalScale(options.radius * scale, options.radius * scale, options.radius * scale);
    shell.setLocalPosition(
      options.direction[0] * options.distance,
      options.direction[1] * options.distance,
      options.direction[2] * options.distance,
    );
    parent.addChild(shell);
    shells.push(shell);
  }
  (globalThis as { __ECHO_AIR__?: unknown }).__ECHO_AIR__ = {
    ...((globalThis as { __ECHO_AIR__?: Record<string, unknown> }).__ECHO_AIR__ ?? {}),
    sunGlow: {
      direction: options.direction,
      sunLuminance: Math.round(sunLuminance * 10) / 10,
      horizonLuminance: Math.round(horizon * 100) / 100,
      boost: Math.round(boost * 100) / 100,
      shells: GLOW_SHELLS.length,
      peak: Math.round(GLOW_SHELLS.reduce((sum, [, opacity]) => sum + Math.min(0.95, opacity * boost), 0) * 100) / 100,
    },
  };
  return {
    dispose: () => {
      for (const shell of shells) shell.destroy();
      for (const material of materials) material.destroy();
    },
  };
};

export interface LightingPrepOptions {
  /** How far to turn the sky so its warm side sits behind the light's azimuth. */
  readonly azimuthShiftDeg: number;
  /** Radiance above which a texel is treated as the sun's disc and clamped. */
  readonly clampRadiance: number;
}

export interface LightingPrep {
  /** The bytes to hand the environment-atlas bake. */
  readonly bytes: Uint8Array;
  /** The rotation actually applied, after rounding to whole texels. */
  readonly shiftedDegrees: number;
  /** How many texels were the disc, for the record. */
  readonly clampedTexels: number;
}

/**
 * Prepares the file that lights the scene, as distinct from the one that is drawn.
 *
 * Two operations, both byte-level, both because the ambient and the key were
 * disagreeing in ways nothing in the scene fails on:
 *
 * 1. **Rotate.** The environment's sun sits at azimuth 36 and the directional
 *    light at 14, so the warm quadrant of the ambient is twenty-two degrees
 *    from the sun that casts. A rotation of u is exact on an equirectangular
 *    file - the horizon stays horizontal and the gradient is untouched - and it
 *    puts the warm side where the light is.
 *
 * 2. **Clamp the disc.** A specular surface lit by an environment atlas shows a
 *    sun wherever that atlas has one, so brass reflected a sun twenty degrees
 *    from the one casting its shadow. The disc's energy is already carried by
 *    the directional light, so clamping it removes a second sun and costs the
 *    scene nothing.
 */
export const prepareLightingSky = (
  source: Uint8Array,
  width: number,
  height: number,
  options: LightingPrepOptions,
): LightingPrep => {
  const bytes = new Uint8Array(source.length);
  const shiftPixels = Math.round((options.azimuthShiftDeg / 360) * width);
  const shiftedDegrees = (shiftPixels / width) * 360;
  let clampedTexels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = (y * width + ((x + shiftPixels) % width + width) % width) * 4;
      const exponent = source[from + 3] as number;
      let r = source[from] as number;
      let g = source[from + 1] as number;
      let b = source[from + 2] as number;
      if (exponent > 0) {
        const scale = 2 ** (exponent - 136);
        const luminance = (0.2126 * (r + 0.5) + 0.7152 * (g + 0.5) + 0.0722 * (b + 0.5)) * scale;
        if (luminance > options.clampRadiance) {
          const factor = options.clampRadiance / luminance;
          r = Math.max(0, Math.min(255, Math.round((r + 0.5) * factor - 0.5)));
          g = Math.max(0, Math.min(255, Math.round((g + 0.5) * factor - 0.5)));
          b = Math.max(0, Math.min(255, Math.round((b + 0.5) * factor - 0.5)));
          clampedTexels += 1;
        }
      }
      bytes[to] = r;
      bytes[to + 1] = g;
      bytes[to + 2] = b;
      bytes[to + 3] = exponent;
    }
  }
  return { bytes, shiftedDegrees, clampedTexels };
};

/**
 * Folds a sky's highlights into the range an 8-bit cubemap can hold.
 *
 * `EnvLighting.generateSkyboxCubemap` allocates `PIXELFORMAT_RGBA8` with no
 * mipmaps, so everything above 1.0 in the file is clamped to a flat plateau at
 * bake time. Measured on `dawn_desert_01_groundclamp`: its horizon band peaks
 * at 8.3 and the band above it sits near 2.2, so the entire glow is above the
 * ceiling and arrives as one value. That is a sun glow with no falloff, and no
 * exposure applied afterwards can bring back a shape that was destroyed at the
 * bake.
 *
 * The knee is `v / (1 + v / M)`, which is monotone, fixes 0 and approaches M,
 * and is chosen so the file's own maximum lands just under 1.0. It preserves
 * the *shape* of the falloff at the cost of absolute brightness above 1.0,
 * which is the right trade: the shape is what the eye reads and the absolute
 * level is `skyboxIntensity`'s job.
 *
 * Deliberately not a shift-and-compensate: `processEnvironment` is shared by
 * the skybox and by the lit shaders' ambient, so `skyboxIntensity` is one knob
 * for both, and compensating a skybox exposure through it would brighten every
 * lit surface by the same factor.
 */
export interface SkyCompression {
  /** Linear 8-bit RGBA, ready to be read as a plain texture and baked. */
  readonly bytes: Uint8Array;
  /** The file's brightest linear value before the knee. */
  readonly peakBefore: number;
  /** The same texel after it. */
  readonly peakAfter: number;
  /** How many texels were above 1.0, which is how many were going to clip. */
  readonly aboveOne: number;
}

export const compressSkyHighlights = (source: Uint8Array, width: number, height: number): SkyCompression => {
  const count = width * height;
  const decode = (offset: number): [number, number, number] => {
    const exponent = source[offset + 3] as number;
    const scale = exponent === 0 ? 0 : 2 ** (exponent - 136);
    return [
      ((source[offset] as number) + 0.5) * scale,
      ((source[offset + 1] as number) + 0.5) * scale,
      ((source[offset + 2] as number) + 0.5) * scale,
    ];
  };
  let peak = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const values = decode(pixel * 4);
    for (const value of values) if (value > peak) peak = value;
  }
  const target = 0.98;
  const m = peak > target ? (peak * target) / (peak - target) : 0;
  // Straight 8-bit linear RGBA out, not RGBE back in: RGBE's mantissa is eight
  // bits across a whole octave, so re-encoding 0.98 lands on 0.75 and throws
  // away a third of the value it just computed. The cube is 8-bit anyway, so
  // writing 8-bit directly loses nothing the bake would not have lost.
  const bytes = new Uint8Array(count * 4);
  let aboveOne = 0;
  let peakAfter = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const values = decode(pixel * 4);
    const offset = pixel * 4;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = values[channel] as number;
      if (value > 1) aboveOne += 1;
      const folded = m > 0 ? value / (1 + value / m) : value;
      if (folded > peakAfter) peakAfter = folded;
      bytes[offset + channel] = Math.max(0, Math.min(255, Math.round(Math.min(1, folded) * 255)));
    }
    bytes[offset + 3] = 255;
  }
  return { bytes, peakBefore: peak, peakAfter, aboveOne: Math.floor(aboveOne / 3) };
};

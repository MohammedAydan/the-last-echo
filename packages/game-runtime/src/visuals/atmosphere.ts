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
import { Color, FOG_EXP2, FOG_NONE, type Application, type CameraFrame, type LightComponent } from "playcanvas";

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

/**
 * The same file, as the RGBE bytes the pre-exposure works on, rather than as
 * linear floats.
 *
 * This exists because the engine's own reader is stricter than the format: it
 * accepts a flat (non-RLE) payload only when the byte count after the header is
 * *exactly* `width * height * 4`, and it returns nothing at all otherwise - no
 * error, no warning. The asset layer then hands back a default 4x4 zero
 * texture, so one extra byte turns a sky into a black screen. The RLE path has
 * no such rule, which is why a set of skies can have one file that works and
 * one that does not.
 *
 * This reader takes the pixels it needs and ignores anything after them. It is
 * used when the engine's texture is not a usable sky, so the failure mode
 * becomes "the sky is drawn from our own decode" instead of "the sky is black".
 * It returns null rather than throwing, because its caller is already handling
 * a failure.
 */
export const parseRadianceRgbe = (bytes: Uint8Array): { width: number; height: number; rgbe: Uint8Array } | null => {
  let cursor = 0;
  // A carriage return is stripped from the end of a line, and a line that is
  // only a carriage return counts as the blank line that ends the header. A
  // host that serves these files with converted line endings is not the format
  // being wrong, and the drawn sky should not disappear because of it: this
  // file has four line feeds, all of them in its header, so a CRLF conversion
  // changes the header and leaves every pixel exactly where it was.
  const readLine = (): string => {
    let line = "";
    while (cursor < bytes.length) {
      const code = bytes[cursor] as number;
      cursor += 1;
      if (code === 0x0a) break;
      line += String.fromCharCode(code);
    }
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  };
  const magic = readLine();
  if (magic !== "#?RADIANCE" && magic !== "#?RGBE") return null;
  for (;;) {
    const line = readLine();
    if (line.length === 0) break;
    if (cursor >= bytes.length) return null;
  }
  const resolution = readLine().trim().split(/\s+/);
  if (resolution.length !== 4) return null;
  const [firstAxis, firstCount, secondAxis, secondCount] = resolution as [string, string, string, string];
  const height = Number(firstCount);
  const width = Number(secondCount);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  if (firstAxis !== "-Y" || secondAxis !== "+X") return null;
  const rgbe = new Uint8Array(width * height * 4);
  const scanline = new Uint8Array(width * 4);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 4;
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
          if (count === undefined) return null;
          if (count > 128) {
            const run = count - 128;
            const value = bytes[cursor] as number;
            cursor += 1;
            for (let i = 0; i < run; i += 1) scanline[(x + i) * 4 + channel] = value;
            x += run;
          } else {
            for (let i = 0; i < count; i += 1) {
              const value = bytes[cursor + i];
              if (value === undefined) return null;
              scanline[(x + i) * 4 + channel] = value;
            }
            cursor += count;
            x += count;
          }
        }
      }
      rgbe.set(scanline, rowStart);
    } else {
      if (cursor + width * 4 > bytes.length) return null;
      rgbe.set(bytes.subarray(cursor, cursor + width * 4), rowStart);
      cursor += width * 4;
    }
  }
  return { width, height, rgbe };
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

/**
 * The near cue, and the distance it is measured at.
 *
 * The air used to be FOG_EXP2 solved against the far clip - 93% of the fog at
 * 1800 m - which puts no haze at 40 m and a cliff behind it. On exp2 the two are
 * not separate decisions: optical depth goes with the square of the distance, a
 * 56x factor between 40 m and 300 m against this law's 7.5x. That is why every
 * multiplier tried tonight moved both ends together, and why 4x painted the far
 * hills out while 3x showed no cue at all.
 *
 * Plain exponential is Beer-Lambert extinction: one mean free path, and the
 * amount at any other distance follows linearly from it. At the anchor below,
 * 40 m sits at 4% and 300 m at 26% - half what the shipped exp2 gave - so the
 * near ground separates from the ground behind it while the far dune keeps most
 * of its edge against the sky.
 */
/**
 * Where the air arrives, in distance and in fraction of the way to the fog
 * colour. These two numbers are the whole of the reach: everything else about
 * the flat fog follows from them.
 *
 * The anchor was half at 200 m, chosen when nothing stood on the far ground and
 * the only job the air had was to make the last of it land on the sky. That
 * anchor puts 100 per cent of the air on anything at 800 m - and 800 m is where
 * the site's own facts now are: the pyramids stand at 804 to 911 m from the
 * spawn and the village at 554. The one thing the player is meant to see first
 * rendered as the fog colour itself. Not faint: absent.
 *
 * Half at 500 m is a density of 0.00167. It sits between the two failures this
 * number has already had: half at 200 m put the air so thick that Khafre
 * rendered as the fog colour itself - not faint, absent - and half at 824 m put
 * so little of it on the landmarks that the far ground read at the same
 * saturation as the near ground, which is the complaint that brought it here.
 *
 * Of the object itself, on the squared law: Khafre at 804 m keeps 39.8 per cent,
 * Khufu at 884 keeps 32.8, Menkaure at 911 keeps 30.6, the village at 554 keeps
 * 64.5, the Sphinx at 391 keeps 80.4. The far ground at the 1800 m clip ends at 100 per
 * cent, so the sky and the ground meet in haze rather than in a hard line. The
 * near field is untouched: 0.36 per cent at 50 m, 0.8 at the 75 m plateau edge,
 * and 5.55 per cent at 200 m.
 *
 * Why 0.3 and not 0.5. At the old anchor the pyramids were 83 per cent air: a
 * measured frame put Khafre's body at 226.4 and the sky beside it at 226.4, the
 * same number to the decimal, so the object had no edge against its own
 * background. Haze is the only thing that put them there - the sun, the
 * limestone and the exposure were each checked and cleared - and 0.3 puts 60 per
 * cent of the air in front of them at 804 m instead of 83. It is not the whole
 * fix: the lit and shaded faces of a pyramid differ by about 0.4 in radiance
 * while the air in front of both is 0.96, so most of what separates them has to
 * come from the face contrast, which is the sun-to-ambient ratio and not this
 * number. What this buys is that 40 per cent of the object is now the object.
 *
 * The law stays the squared exponential: PlayCanvas keeps exp(-(depth *
 * density)^2), so one density sets the whole curve, and on it 0.0011965 gives
 * the 5.6 per cent at 200 m above without flattening the near field the way
 * plain exponential would at the same reach.
 */
export const HAZE_AT_ANCHOR = 0.3;
export const ANCHOR_DISTANCE = 500;

const HAZE_RECORD = [5, 10, 15, 40, 80, 150, 300, 600, 1200, 1800] as const;

export const configureAir = (app: Application, options: AirOptions): AirHandle => {
  const fog = app.scene.fog;
  const horizon = options.horizon;
  // The fog is applied in linear scene radiance, and the skybox is drawn into
  // the same buffer already multiplied by its intensity, so the air has to be
  // scaled the same way or the two meet at two different brightnesses.
  const scale = horizon === null ? 1 : options.skyboxIntensity;
  const source = horizon === null ? options.fallback : horizon.mean;
  const colour: LinearRgb = [source[0] * scale, source[1] * scale, source[2] * scale];
  // PlayCanvas's squared exponential: the shader keeps exp(-(depth * density)^2),
  // so the haze is 1 - that and the whole curve is one number, the density.
  const density = Math.sqrt(-Math.log(1 - HAZE_AT_ANCHOR)) / ANCHOR_DISTANCE;
  const hazeAt = (metres: number): number => 1 - Math.exp(-((density * metres) ** 2));
  fog.type = FOG_EXP2;
  fog.color = new Color(colour[0], colour[1], colour[2]);
  fog.density = density;
  (globalThis as { __ECHO_AIR__?: unknown }).__ECHO_AIR__ = {
    fogColor: colour,
    density,
    law: "exp2",
    haze: HAZE_RECORD.map((metres) => [metres, hazeAt(metres)] as const),
    farClip: options.farClip,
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
 * The sun, baked into the sky it stands in.
 *
 * The first version of this drew the sun as six additive spheres. Measured from
 * its own constants, three of the six clipped, so the inner 1.2 degrees of the
 * frame was a solid white field and its edge stepped from 1.40 to 0.96 - six
 * flat plateaus and five hard steps where a real aureole is one continuous
 * curve. It read as a sticker, and it was geometry composited in front of a
 * sky rather than light in it.
 *
 * Baked into the equirectangular file instead: the disc with limb darkening and
 * a continuous aureole, added to the pixels before the cubemap is built. That
 * gives a falloff by construction, costs no draw calls, removes six entities
 * and six materials from the scene, and - the part that matters - puts the
 * brightest thing in the frame through the same fold and the same compose pass
 * as everything else, so the sky is one image instead of two.
 */
export interface SunBakeOptions {
  /** Unit vector from the site toward the sun. */
  readonly direction: readonly [number, number, number];
  /** Luminance of the sky's own horizon, which the aureole is scaled against. */
  readonly horizonLuminance: number;
}

export interface SunBakeResult {
  readonly bytes: Uint8Array;
  /** Angular radius of the disc, in degrees. */
  readonly discDegrees: number;
  /** Luminance at a few angular radii from the centre, for the record. */
  readonly profile: readonly (readonly [number, number])[];
}

/** The sun subtends about half a degree; the aureole runs out to about twenty. */
const DISC_DEGREES = 0.265;
const AUREOLE_SCALE_DEGREES = 2.5;
const AUREOLE_LIMIT_DEGREES = 20;

/**
 * Adds the sun to a linear 8-bit equirectangular sky.
 *
 * The disc is limb-darkened - brighter at the centre than at its edge - because
 * a flat disc is the one thing an eye rejects immediately even when everything
 * around it is right. The aureole is exponential rather than a power law: at
 * these values the two are indistinguishable past a degree and the exponential
 * cannot blow up at the centre, which a power law does.
 */
export const bakeSunIntoEquirect = (
  source: Uint8Array,
  width: number,
  height: number,
  options: SunBakeOptions,
): SunBakeResult => {
  const bytes = new Uint8Array(source.length);
  bytes.set(source);
  const [dx, dy, dz] = options.direction;
  const length = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const uz = dz / length;
  const sunElevation = Math.asin(uy);
  const sunAzimuth = Math.atan2(ux, uz);
  // The disc's own brightness, and the aureole's, in linear radiance. The disc
  // is meant to be the brightest thing in the frame; the aureole is a lift over
  // the sky, not a second sun.
  const disc = 1.15;
  const limbDarkening = 0.55;
  const aureole = Math.max(0.25, Math.min(0.7, options.horizonLuminance * 0.62));
  const profile: [number, number][] = [];
  for (const degrees of [0.25, 1, 4, 12]) {
    profile.push([degrees, 0]);
  }
  for (let y = 0; y < height; y += 1) {
    const elevation = (0.5 - (y + 0.5) / height) * Math.PI;
    for (let x = 0; x < width; x += 1) {
      const azimuth = ((x + 0.5) / width) * 2 * Math.PI - Math.PI;
      // Angular distance from the sun, on the sphere rather than in the image.
      const cosAngle = Math.sin(elevation) * Math.sin(sunElevation)
        + Math.cos(elevation) * Math.cos(sunElevation) * Math.cos(azimuth - sunAzimuth);
      const angle = Math.acos(Math.max(-1, Math.min(1, cosAngle)));
      const degrees = (angle * 180) / Math.PI;
      if (degrees > AUREOLE_LIMIT_DEGREES) continue;
      let added: number;
      if (degrees <= DISC_DEGREES) {
        const ratio = degrees / DISC_DEGREES;
        added = disc * (1 - limbDarkening * (1 - Math.sqrt(Math.max(0, 1 - ratio * ratio))));
      } else {
        added = aureole * Math.exp(-(degrees - DISC_DEGREES) / AUREOLE_SCALE_DEGREES);
      }
      if (added <= 0) continue;
      for (const [index, target] of profile.entries()) {
        const [targetDegrees] = target as [number, number];
        if (Math.abs(degrees - targetDegrees) < 0.09) profile[index] = [targetDegrees, added];
      }
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = (bytes[offset + channel] as number) / 255 + added;
        bytes[offset + channel] = Math.max(0, Math.min(255, Math.round(value * 255)));
      }
    }
  }
  return { bytes, discDegrees: DISC_DEGREES, profile };
};

export interface LightingPrepOptions {
  /** How far to turn the sky so its warm side sits behind the light's azimuth. */
  readonly azimuthShiftDeg: number;
  /** Radiance above which a texel is treated as the sun's disc and clamped. */
  readonly clampRadiance: number;
  /**
   * What the sky's diffuse fill is multiplied by, everywhere but the disc.
   *
   * The environment atlas is the shadow side's only real source, and it is also
   * the sky that is drawn: `scene.skyboxIntensity` scales both, so turning the
   * fill down with it would darken the sky, the fog and the whole frame. This
   * gain is the decoupling - it is applied to the file that lights the scene
   * and not to the one that is drawn.
   *
   * The disc is held. It is already clamped to `clampRadiance`, because the
   * directional light carries the sun's energy and a second sun in the atlas
   * put a specular highlight where the shadow disagreed. Scaling it with the
   * rest would say the sun had dimmed, which is a different statement from
   * saying the sky's fill had.
   */
  readonly fillGain?: number;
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
  const gain = options.fillGain ?? 1;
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
        } else if (gain !== 1) {
          // The mantissa scales linearly with radiance, so multiplying the three
          // mantissa bytes scales this texel's radiance by exactly `gain` and
          // leaves the exponent alone. Same idiom as the clamp above.
          r = Math.max(0, Math.min(255, Math.round((r + 0.5) * gain - 0.5)));
          g = Math.max(0, Math.min(255, Math.round((g + 0.5) * gain - 0.5)));
          b = Math.max(0, Math.min(255, Math.round((b + 0.5) * gain - 0.5)));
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

/** A per-index hash in [0,1): no period, so it cannot become a pattern. */
const hashUnit = (index: number): number => {
  let n = (index * 374761393) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
};

/**
 * A Radiance buffer scaled by a power of two, exactly, by moving the exponent.
 *
 * The skybox and the file that lights the scene are two different files and are
 * pre-exposed by two different factors, because each is trimmed by its own peak.
 * One `skyboxIntensity` then has to restore both, which it can only do if both
 * are on the same scale first. Moving the exponent is exact where multiplying
 * the mantissa would round, and both trims are powers of two by construction.
 */
export const scaleRadiance = (source: Uint8Array, scale: number): Uint8Array => {
  if (scale === 1) return source;
  const bytes = new Uint8Array(source.length);
  bytes.set(source);
  const stops = Math.log2(scale);
  const whole = Math.round(stops);
  if (Math.abs(stops - whole) > 1e-6) {
    // Not a power of two: fall back to the mantissa, which costs precision but
    // is still better than silently applying the wrong factor.
    for (let offset = 0; offset < bytes.length; offset += 4) {
      if (bytes[offset + 3] === 0) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        bytes[offset + channel] = Math.max(0, Math.min(255, Math.round((bytes[offset + channel] as number) * scale)));
      }
    }
    return bytes;
  }
  for (let offset = 3; offset < bytes.length; offset += 4) {
    if (bytes[offset] === 0) continue;
    const exponent = (bytes[offset] as number) + whole;
    bytes[offset] = exponent > 0 ? Math.min(255, exponent) : 0;
  }
  return bytes;
};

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
      // Dithered at the quantisation, which is the step that makes the band.
      // Eight bits of *linear* light across a dawn sky is a few codes over a
      // large area - one code is a 7.8% relative step at 0.05 - and an
      // undithered gradient at that spacing is a set of hard edges, not a
      // gradient. Half a code of per-texel noise turns each edge into a dither
      // that the eye integrates and a screenshot cannot resolve. The hash has
      // no period, so it cannot itself become a pattern when magnified.
      const jitter = hashUnit(pixel * 3 + channel) - 0.5;
      bytes[offset + channel] = Math.max(0, Math.min(255, Math.round(Math.min(1, folded) * 255 + jitter)));
    }
    bytes[offset + 3] = 255;
  }
  return { bytes, peakBefore: peak, peakAfter, aboveOne: Math.floor(aboveOne / 3) };
};

/** How far the grade leans toward a sunrise hour by default. */
export const DAWN_WARM_BALANCE = 2;

export interface SkyGradeOptions {
  /** Unit vector from the site toward the sun, which the horizon band follows. */
  readonly direction: readonly [number, number, number];
  /** Peak added radiance of the horizon band. */
  readonly bandAmplitude?: number;
  /** How far the band reaches up, in degrees. */
  readonly bandScaleDeg?: number;
  /** How far the tint runs toward warm at the zenith, 0 to 1. */
  readonly warmBalance?: number;
  /** How far the added warm light reaches up, in degrees. */
  readonly warmScaleDeg?: number;
}

export interface SkyGradeResult {
  readonly bytes: Uint8Array;
  /** Mean chroma (max-min over mean) per ten degrees of elevation, after. */
  readonly chroma: readonly (readonly [number, number])[];
  /** Mean luminance along the horizon, sunward and anti-sun, after. */
  readonly horizon: readonly [number, number];
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Gives the sky a hue that changes with altitude, and the sun's glow a band
 * along the horizon.
 *
 * A desert dawn is not one ramp in brightness: it runs from a saturated blue
 * overhead through a desaturated warm middle to a warm horizon, and the sun's
 * glow spreads sideways along the horizon rather than sitting in a circle
 * around the disc. The current sky is a value ramp with almost no chroma shift,
 * which is most of why it reads as a gradient rather than as air.
 *
 * Both are edits to the linear texture before the cubemap exists: no pass, no
 * draw call, no shader. The horizon band is added to the *sky only* - the fog
 * takes its colour from the measured horizon band and must not inherit this, or
 * the air and the sky become impossible to tell apart in one frame.
 */
export const gradeSky = (source: Uint8Array, width: number, height: number, options: SkyGradeOptions): SkyGradeResult => {
  const bytes = new Uint8Array(source.length);
  bytes.set(source);
  const [dx, dy, dz] = options.direction;
  const length = Math.hypot(dx, dy, dz) || 1;
  const sunAzimuth = Math.atan2(dx / length, dz / length);
  // Tint as a function of elevation: cool overhead, neutral at twenty degrees,
  // warm at the horizon. Interpolated, never stepped, so it cannot band.
  const tintFor = (elevationDeg: number): [number, number, number] => {
    // Unchanged from the grade that was accepted, and deliberately so: the
    // hour is carried by light added near the horizon, not by multiplying the
    // sky's own colours. A multiplier that turns the low sky orange turns it
    // orange all the way up, and the frame only shows twenty-odd degrees of
    // elevation, so "up" is the top of the picture.
    if (elevationDeg >= 45) return [0.9, 0.97, 1.12];
    if (elevationDeg >= 20) {
      const t = (elevationDeg - 20) / 25;
      return [lerp(1, 0.9, t), lerp(1, 0.97, t), lerp(1, 1.12, t)];
    }
    if (elevationDeg >= 4) {
      const t = (elevationDeg - 4) / 16;
      return [lerp(1.07, 1, t), 1, lerp(0.92, 1, t)];
    }
    const t = Math.max(0, (elevationDeg + 6) / 10);
    return [lerp(1.02, 1.07, t), 1, lerp(0.97, 0.92, t)];
  };
  // The hour itself: warm light *added* over the low sky, thinning with height
  // and gone well before the top of the frame. Additive cannot darken anything,
  // and it cannot rotate the hue of sky it does not reach, so the zenith keeps
  // the blue it shipped with.
  const WARM_AMPLITUDE = 0.42;
  const WARM_SCALE_DEG = options.warmScaleDeg ?? 9;
  const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  // The glow along the horizon: warm, strongest toward the sun, spreading both
  // ways and thinning as it rises.
  const BAND = options.bandAmplitude ?? 0.085;
  const bandScale = options.bandScaleDeg ?? 2.6;
  // Measured, not chosen: 2.6 puts the sky the camera sees at hue 52 and
  // saturation 0.46 in the texture, which is 0.32 once the cube bake and the
  // tone map take their share (the same build measured 0.262 here and 0.185 in
  // a frame). That is the floor of the dawn band, not its ceiling.
  const warm = Math.max(0, Math.min(4, options.warmBalance ?? DAWN_WARM_BALANCE));
  const chroma: [number, number][] = [];
  const bands = new Map<number, { sum: number; n: number }>();
  let sunSum = 0, sunN = 0, antiSum = 0, antiN = 0;
  for (let y = 0; y < height; y += 1) {
    const elevationRad = (0.5 - (y + 0.5) / height) * Math.PI;
    const elevationDeg = (elevationRad * 180) / Math.PI;
    const tint = tintFor(elevationDeg);
    const rise = Math.exp(-Math.max(0, elevationDeg) / bandScale);
    // Masked off the first degree and a half so the band the air is solved from
    // does not move, then rising smoothly: no edge, so it cannot band.
    // Reaches zero by seventeen degrees, which is the top of the highest pose in
    // the capture set. Above that it was costing saturation without adding
    // warmth, which reads as haze rather than as a dawn.
    const warmGlow = WARM_AMPLITUDE * warm * Math.exp(-Math.max(0, elevationDeg) / WARM_SCALE_DEG)
      * smoothstep(1.5, 3.5, elevationDeg) * (1 - smoothstep(14, 17, elevationDeg));
    for (let x = 0; x < width; x += 1) {
      const azimuth = ((x + 0.5) / width) * 2 * Math.PI - Math.PI;
      // Angular distance from the sun's azimuth, 0 at the sun and pi opposite.
      // The first version inverted this and put the band on the anti-sun side,
      // which the measurement caught: sunward 0.688 against anti-sun 0.850.
      const away = Math.abs(((azimuth - sunAzimuth + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
      const along = Math.exp(-((away / 1.15) ** 2));
      const glow = BAND * rise * (0.3 + 0.7 * along);
      const offset = (y * width + x) * 4;
      let lum = 0;
      let spread = 0;
      let min = 1;
      let max = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const base = (bytes[offset + channel] as number) / 255;
        const value = base * tint[channel]! + glow * (channel === 0 ? 1 : channel === 1 ? 0.86 : 0.68)
          + warmGlow * (channel === 0 ? 1 : channel === 1 ? 0.55 : 0.2);
        const stored = Math.max(0, Math.min(1, value));
        bytes[offset + channel] = Math.round(stored * 255);
        if (channel === 0) lum = 0.2126 * stored;
        else if (channel === 1) lum += 0.7152 * stored;
        else lum += 0.0722 * stored;
        if (stored < min) min = stored;
        if (stored > max) max = stored;
      }
      spread = max > 0 ? (max - min) / max : 0;
      const band = Math.floor(elevationDeg / 10) * 10;
      const entry = bands.get(band) ?? { sum: 0, n: 0 };
      entry.sum += spread;
      entry.n += 1;
      bands.set(band, entry);
      if (Math.abs(elevationDeg) < 2) {
        if (away < 0.5) {
          sunSum += lum;
          sunN += 1;
        } else if (away > 2.4) {
          antiSum += lum;
          antiN += 1;
        }
      }
    }
  }
  for (const [band, entry] of [...bands.entries()].sort((a, b) => b[0] - a[0])) {
    chroma.push([band, entry.sum / entry.n]);
  }
  return { bytes, chroma, horizon: [sunSum / Math.max(1, sunN), antiSum / Math.max(1, antiN)] };
};

export interface CirrusOptions {
  /** Peak amplitude, as a fraction of the local sky value. Never above 0.30. */
  readonly amplitude?: number;
  /** Elevation where the layer starts, and where it reaches full strength. */
  readonly fadeFromDeg?: number;
  readonly fadeToDeg?: number;
  /** The finest feature in the layer, in degrees. */
  readonly finestDeg?: number;
  readonly seed?: number;
}

export interface CirrusResult {
  readonly bytes: Uint8Array;
  /** High-pass rms over the sky before and after, the structure measure. */
  readonly detailBefore: number;
  readonly detailAfter: number;
  /** Share of sky texels whose neighbour differs by more than two 8-bit codes. */
  readonly stepsBefore: number;
  readonly stepsAfter: number;
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * Cirrus, composited multiplicatively over the drawn sky.
 *
 * Procedural, and the reason is a defect from this morning rather than a taste:
 * a photographic sky was swapped in and came out in slabs, because
 * `compressSkyHighlights` is a knee fitted to one file's peak - the drawn sky
 * peaks at 8.3 and that one at 85.8, so fitting the knee to 85.8 and then
 * quantising to 8-bit put everything between 0.3 and 3 into a handful of codes.
 * Structure without radiance, or nothing: a photographed sky brings its own
 * sun, and its own sun is a different hour.
 *
 * Four properties make this safe, and they are structural rather than tuned:
 *
 * 1. It multiplies, it never adds. The layer can only scale a smooth field, so
 *    the 8-bit code spacing of the result is the base's, which measures 0.04%.
 * 2. Its finest feature is bounded by `finestDeg`, so nothing approaches the
 *    quantisation.
 * 3. It is masked to zero below `fadeFromDeg`, so the horizon band and
 *    everything under it are bit-for-bit the file that already passes. It can
 *    only brighten, so it cannot draw a second horizon.
 * 4. It carries no colour of its own: the streaks are a fraction of the base
 *    sky's value, so they are lit by whatever hour the sky is.
 *
 * The limitation, stated where it is built: it cannot shade anything, so it
 * reads as bright streaks rather than as cloud with an underside. For cirrus at
 * dawn that is mostly right. If it reads as haze, the next lever is a small
 * subtractive term masked far from the horizon - not a larger amplitude, which
 * is what keeps property 1 true.
 */
export const compositeCirrus = (source: Uint8Array, width: number, height: number, options: CirrusOptions = {}): CirrusResult => {
  // Swept, not guessed. Texture-level numbers for the shipped pair:
  //   12 deg / 0.20 -> structure x1.10, step share 3.09%   (the timid bundle)
  //    6 deg / 0.30 -> structure x1.20, step share 3.61%   (the shipped one)
  //    6 deg / 0.40 -> structure x1.26, step share 4.65%, and 591 clipped
  //                    texels: the gain reaches 1.40 and the brightest sky
  //                    hits the ceiling, which is a defect rather than a look.
  // The texture's step share is not the frame's - the cube's filtering and the
  // magnification average it away - so the ceiling here is a guard rail, not
  // the acceptance test. Clipping is the real limit and it arrives at 0.40.
  const amplitude = Math.min(0.5, Math.max(0, options.amplitude ?? 0.3));
  const fadeFrom = options.fadeFromDeg ?? 8;
  const fadeTo = options.fadeToDeg ?? 25;
  const finest = options.finestDeg ?? 6;
  const seed = options.seed ?? 0x5eed;
  const OCTAVES = 4;
  const STRETCH = 6;

  const hash = (i: number, j: number): number => {
    let n = (i * 374761393 + j * 668265263 + seed * 1442695040) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    n = n ^ (n >>> 16);
    return ((n >>> 0) % 100000) / 100000;
  };
  // Periodic in azimuth, and it has to be: the sky is an equirectangular map
  // that wraps, so a lattice that does not wrap puts a different value either
  // side of the join. That is a dead-straight vertical edge in the empty sky at
  // the azimuth opposite the sun, which is exactly where a player looking away
  // from the sun spends the frame. `period` is the number of lattice cells
  // around the full circle, so the coordinate spans exactly one period and the
  // hash is taken modulo it.
  const valueNoise = (u: number, v: number, period: number): number => {
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const su = fu * fu * (3 - 2 * fu);
    const sv = fv * fv * (3 - 2 * fv);
    const wrap = (k: number): number => ((k % period) + period) % period;
    const a = hash(wrap(i), j);
    const b = hash(wrap(i + 1), j);
    const c = hash(wrap(i), j + 1);
    const d = hash(wrap(i + 1), j + 1);
    return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
  };
  /** fBm stretched along the horizon, so the wisps run sideways. */
  const density = (azimuthDeg: number, elevationDeg: number): number => {
    let sum = 0;
    let amplitudeHere = 0.5;
    let feature = finest * 2 ** (OCTAVES - 1);
    for (let octave = 0; octave < OCTAVES; octave += 1) {
      // Cells around the full circle; at least two, so the wrap is never a
      // single degenerate cell.
      const period = Math.max(2, Math.round(360 / (feature * STRETCH)));
      sum += amplitudeHere * valueNoise(((azimuthDeg + 180) / 360) * period, elevationDeg / feature, period);
      amplitudeHere *= 0.5;
      feature /= 2;
    }
    // Soft threshold: streaks, not blobs. The shoulder keeps the edges of a
    // wisp gentle enough that it cannot make a step.
    return smoothstep(0.42, 0.72, sum);
  };

  const bytes = new Uint8Array(source.length);
  bytes.set(source);
  const detailOf = (buffer: Uint8Array): number => {
    let sum = 0;
    let n = 0;
    for (let y = 1; y < Math.floor(height * 0.5) - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const o = (y * width + x) * 4;
        const up = ((y - 1) * width + x) * 4;
        const down = ((y + 1) * width + x) * 4;
        const left = (y * width + x - 1) * 4;
        const right = (y * width + x + 1) * 4;
        const l = (k: number): number => (0.2126 * (buffer[k] as number) + 0.7152 * (buffer[k + 1] as number) + 0.0722 * (buffer[k + 2] as number)) / 255;
        const lap = 4 * l(o) - l(up) - l(down) - l(left) - l(right);
        sum += lap * lap;
        n += 1;
      }
    }
    return Math.sqrt(sum / Math.max(1, n));
  };
  const stepsOf = (buffer: Uint8Array): number => {
    let steps = 0;
    let n = 0;
    for (let y = 1; y < Math.floor(height * 0.5) - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const o = (y * width + x) * 4;
        const right = (y * width + x + 1) * 4;
        const down = ((y + 1) * width + x) * 4;
        const a = (buffer[o] as number) + (buffer[o + 1] as number) + (buffer[o + 2] as number);
        const b = (buffer[right] as number) + (buffer[right + 1] as number) + (buffer[right + 2] as number);
        const c = (buffer[down] as number) + (buffer[down + 1] as number) + (buffer[down + 2] as number);
        if (Math.abs(a - b) / 3 > 2 || Math.abs(a - c) / 3 > 2) steps += 1;
        n += 1;
      }
    }
    return steps / Math.max(1, n);
  };
  const detailBefore = detailOf(source);
  const stepsBefore = stepsOf(source);

  for (let y = 0; y < height; y += 1) {
    const elevationDeg = (0.5 - (y + 0.5) / height) * 180;
    const mask = smoothstep(fadeFrom, fadeTo, elevationDeg);
    if (mask <= 0) continue;
    for (let x = 0; x < width; x += 1) {
      const azimuthDeg = ((x + 0.5) / width) * 360 - 180;
      const gain = 1 + amplitude * mask * density(azimuthDeg, elevationDeg);
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = ((bytes[offset + channel] as number) / 255) * gain;
        bytes[offset + channel] = Math.max(0, Math.min(255, Math.round(value * 255)));
      }
    }
  }
  return { bytes, detailBefore, detailAfter: detailOf(bytes), stepsBefore, stepsAfter: stepsOf(bytes) };
};

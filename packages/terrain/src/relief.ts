/**
 * The plateau's relief: how high the open ground is at a point, with the cuts
 * taken out of it.
 *
 * Moved from `packages/game-runtime/src/visuals/site.ts`. The maths is unchanged;
 * only the way a caller gets at it changed, and that is deliberate — see
 * `createRelief` below.
 */
import { fbm } from "./noise.js";

/** The playable area in metres, as the level manifest describes it. */
export interface Bounds {
  readonly x: number;
  readonly z: number;
}

/** A rectangle a structure takes out of the plateau, in world metres. */
export interface Cut {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

/**
 * The landform octaves: the wavelengths the ground's shape lives at.
 *
 * The field this was added to had one scale and it was the wrong one. Measured
 * band by band on the old field, the relief's amplitude was flat from a metre to
 * three hundred: 0.056 m RMS at 1 m, 0.104 at 5 to 10 m, 0.084 at 20 to 40 m,
 * 0.063 at 170 to 340 m. Every scale contributed about a tenth of a metre, so no
 * scale dominated, the total depth over 800 m was 84 cm, and from a player's eye
 * the ground was a sheet crumpled by the same amount everywhere. Real ground is
 * the other way round: a form fifty metres across is metres deep, a form five
 * metres across is tens of centimetres. Amplitude has to grow with wavelength.
 *
 * These three terms are that. Their wavelengths are 30, 85 and 256 m and their
 * amplitudes 0.30, 0.65 and 0.95 m, so the ratio between the five metre ripple
 * and the ninety metre form is about one to four. They add shape, not texture:
 * their own slopes are 3.6, 2.7 and 1.3 degrees, all gentler than the ripple's,
 * so the near ground keeps the grain it had and gains a landform under it.
 */
export const RELIEF_LANDFORMS = [
  { frequency: 17, amplitude: 0.3 },
  { frequency: 6, amplitude: 0.65 },
  { frequency: 2, amplitude: 0.95 },
] as const;

/** The pocket the camp and the pit stand in: the level's 58 by 38 m of flat. */
export const POCKET_HALF_X = 29;
export const POCKET_HALF_Z = 19;

const smoothstep01 = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Metres over which the relief field repeats, so it tiles without a seam. */
export const RELIEF_SPAN = 512;

/** How far the field's own coordinates are warped, as a fraction of the span. */
export const RELIEF_WARP = 0.045;

/**
 * The stair notch: the trench a quarry flight sits in, cut into the plateau.
 *
 * The pit is not walked into, it is dropped into. The flight begins at `x0` and
 * its head is `drop` below the plateau, so the first treads sit under the
 * surface a player is standing on: they step off the rim at `x0` and fall 1.28 m
 * onto the stair head, then walk the rest. That is the entry to the level, and a
 * notch cut as a floor mesh beside the terrain is a second surface to keep in
 * agreement with this one; the notch belongs in the field the ground, the props
 * and the rock mask all read.
 *
 * The floor is the flight itself - a stepped height field, `riser` per `tread` -
 * so the ground under the stair boxes and the boxes agree, and the risers are
 * faces the rock mask exposes on its own.
 */
export interface ReliefNotch {
  /** West edge, where the plateau ends and the drop begins. */
  readonly x0: number;
  /** East edge, where the notch meets the pit floor. */
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** Metres the stair head sits below the plateau at `x0`. */
  readonly drop: number;
  /** Metres per riser. */
  readonly riser: number;
  /** Metres per tread, along +x. */
  readonly tread: number;
  /** The level the flight descends to. The floor never goes below it. */
  readonly floor: number;
}

/**
 * The pit's west flight, as the level's numbers close.
 *
 * The pit's west wall is at x 3.00 and the flight begins at x 1.40, so the run is
 * 1.60 m. The entry is a 1.28 m fall onto the stair head, and the pit floor is
 * 2.80 m below the rim (the `pit_main` structure: 2.8 m deep). The flight
 * therefore covers 2.80 - 1.28 = 1.52 m in six risers of 0.2533 - under
 * `STEP_HEIGHT` 0.35, which is the number the entry was specified on: a foot
 * lands on the next tread, and a 0.2533 m rise is a step rather than a jump.
 *
 * The first five treads sit between x 1.40 and 2.73, all of them below the
 * plateau a player is standing on. That is the design: the pit is dropped into,
 * not walked into.
 *
 * The masonry kit's staircase is 12 treads of 0.30 from x 1.40 to 5.00 starting
 * at the rim. It cannot sit in this notch: its head is at the rim and the notch's
 * head is 1.28 m lower. The kit needs six treads from -1.28 to the floor, and
 * that is masonry's to change; until it does, the notch is the terrain and the
 * kit's stairs stand 1.06 m proud of it at the head.
 */
export const PIT_STAIR_NOTCH: ReliefNotch = {
  x0: 1.4,
  // Seven treads of 0.2667: the head at -1.28 and six risers below it, the last
  // tread ending at 3.267 just inside the pit, where the pit's own floor takes
  // over. Ending the notch at the wall would cut the last riser off.
  x1: 1.4 + 7 * (1.6 / 6),
  z0: 3.9,
  z1: 5.3,
  drop: 1.28,
  riser: 0.2533,
  tread: 1.6 / 6,
  floor: -2.8,
};

/** The world a relief is sampled in. Fixed for a level, not per call. */
export interface ReliefWorld {
  readonly bounds: Bounds;
  /** The cuts already dug; the relief fades to nothing within three metres of one. */
  readonly cuts?: readonly Cut[];
  /** The stair trench, where one is cut. Its floor is a flight, not a slope. */
  readonly notch?: ReliefNotch;
}

/**
 * Binds a world and returns `(x, z) => height`.
 *
 * Why a sampler and not `(x, z, cuts, bounds)`: the world is fixed for a level and
 * was being re-passed on every call, four times per ground vertex when the normal
 * is computed. A closure binds it once and leaves the hot path as `(x, z) => number`
 * with no allocation per call, which the performance rules require. It also makes
 * the signature extensible: a later field on `ReliefWorld` — a region mask, a
 * second cut set — costs nothing at any call site, because callers hold a function
 * rather than a parameter list. That is the change that would otherwise be
 * expensive once a dozen libraries call this.
 */
export const createRelief = (world: ReliefWorld): ((x: number, z: number) => number) => {
  const cuts = world.cuts ?? [];
  const bounds = world.bounds;
  const notch = world.notch;

  /** The plateau itself: the field, faded to nothing at the boundary and the cuts. */
  const plateau = (x: number, z: number): number => {
    const u = x / RELIEF_SPAN;
    const v = z / RELIEF_SPAN;
    const warpU = (fbm(u * 5, v * 5, 3, 2, 12.9) - 0.5) * RELIEF_WARP;
    const warpV = (fbm(u * 5 + 0.37, v * 5 + 0.11, 3, 2, 44.1) - 0.5) * RELIEF_WARP;
    const field = fbm(u + warpU, v + warpV, 96, 4, 71.3) - 0.5;
    const tilt = Math.sin(x * 0.021 + z * 0.013);
    let landform = 0;
    for (let index = 0; index < RELIEF_LANDFORMS.length; index += 1) {
      const term = RELIEF_LANDFORMS[index]!;
      landform += term.amplitude * (fbm(u + warpU, v + warpV, term.frequency, 2, 21.3 + index * 13.7) - 0.5) * 2;
    }
    // The landform is the ground around the pocket, not the floor of it. All 27
    // of the level's structures stand inside 58 by 38 m, authored at fixed
    // heights on the assumption that the ground under them is where it was: a
    // metre of landform under a spoil heap's ramp is a step the player cannot
    // climb, and it put two props 0.9 m in the air when it was tried. The
    // landform fades in over the ten metres outside the pocket.
    const pocket = Math.max(Math.abs(x) / POCKET_HALF_X, Math.abs(z) / POCKET_HALF_Z);
    landform *= smoothstep01(1, 1.35, pocket);
    let value = 0.85 * field + 0.06 * tilt + landform;
    const edge = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
    // Twelve metres, not six: the landform octaves are metres deep, and ramping
    // metres of relief to zero over six metres put a 21 degree berm round the
    // plateau's whole edge. The boundary still meets the far ground at zero.
    const fade = edge < 12 ? Math.max(0, edge) / 12 : 1;
    if (fade < 1) value *= fade;
    for (const cut of cuts) {
      const dx = Math.max(cut.x0 - x, 0, x - cut.x1);
      const dz = Math.max(cut.z0 - z, 0, z - cut.z1);
      const distance = Math.hypot(dx, dz);
      if (distance < 3) value *= distance / 3;
    }
    // The stair notch's lip: the plateau is level with the notch's head where the
    // two meet, so the entry drop is the 1.28 m the level specifies rather than
    // that plus whatever landform happened to be sitting on the lip.
    if (notch !== undefined && z > notch.z0 && z < notch.z1 && x < notch.x0 && notch.x0 - x < 3) {
      value *= (notch.x0 - x) / 3;
    }
    return value;
  };

  return (x: number, z: number): number => {
    // The notch is the flight, and it replaces the plateau inside its footprint
    // rather than blending with it: the drop at its west edge is a face, not a
    // ramp, because the level's entry is a fall.
    if (notch !== undefined && x >= notch.x0 && x < notch.x1 && z > notch.z0 && z < notch.z1) {
      const step = Math.floor((x - notch.x0) / notch.tread);
      return Math.max(notch.floor, -notch.drop - notch.riser * step);
    }
    return plateau(x, z);
  };
};

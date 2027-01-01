/**
 * The height fields every generated surface is built from.
 *
 * Pure functions of (u, v) in 0-1, periodic in both, with no engine and no
 * texture in sight. They live apart from `materials.ts` so that what a surface
 * is made of can be measured in a unit test instead of only looked at in a
 * frame: a field that produces a normal map too flat to catch the light is a
 * fact about the field, and it should fail a test rather than a screenshot.
 *
 * Every field tiles seamlessly. `sampleField` walks 0-1, and each field is built
 * from periodic noise (`fbm` wraps) or from whole numbers of cycles, so the last
 * texel meets the first.
 */
import { fbm } from "@echo/terrain";

export type Sample = (u: number, v: number) => number;

/** Deterministic value in 0-1 for an integer cell. */
export const hash2 = (x: number, y: number): number => {
  const value = Math.sin(x * 127.1 + y * 311.7 + 41.7) * 43758.5453;
  return value - Math.floor(value);
};

/**
 * Wind-rippled sand: fine grain over broad dunes, ripples running across v.
 *
 * Three scales in one field, because a surface that is one scale reads as
 * noise. The broad drift is metres, the ripple is tens of centimetres, the
 * grain is millimetres. What the normal map can carry of it is set by the
 * normal pass, not here.
 */
export const sandHeight: Sample = (u, v) => {
  const macro = fbm(u, v, 3, 3, 21.3);
  const grain = fbm(u, v, 128, 3, 3.1);
  // Two cycles, not six: the warp has to vary over a longer distance than the
  // ripple it bends. Six was right on the 1.2 m tile, where it put the bend every
  // 20 cm; on a 0.3 m tile the same count puts it every 5 cm, faster than the
  // 15 cm ripple it is bending, and a phase that turns faster than the wave it
  // shifts closes the crests into loops instead of waving them.
  const warp = fbm(u, v, 3, 2, 9.7);
  // Wind ripples run broad and shallow: at 0.3 m per tile two cycles is a 15 cm
  // wavelength, which is what sand does at arm's length. Tight ripples read as
  // wood grain.
  //
  // Two cycles, not nine. Nine was right at the 1.2 m tile it was written for -
  // 1.2 / 9 is the same 13 cm - and it is wrong here: carrying the old count to
  // the smaller tile would have made the ripple 33 mm, four times tighter than
  // any sand, and four times denser to alias at distance. The wavelength is the
  // physical thing and it stays; the tile is what moved.
  const ripple = Math.sin((v * 4 + warp * 2.6) * Math.PI * 2) * 0.5 + 0.5;
  // Crests are sharper than troughs: a sine is symmetric, wind-blown sand is
  // not. The crest carries the sharp edge a person recognises as sand.
  const crest = Math.pow(ripple, 1.6);
  // The ripple's weight carries its slope, and slope is amplitude over
  // wavelength. Two cycles on a 0.3 m tile is a 15 cm wavelength where the 1.2 m
  // tile gave 13 cm with nine cycles, so the same amplitude would have left the
  // ripple four and a half times flatter - and the normal pass, which scales to a
  // percentile, would have handed that margin to the grain and painted the ripple
  // out. The weight is the 0.22 the nine-cycle tile needed times 9 / 2.
  return macro * 0.44 + grain * 0.34 + crest * 0.495;
};

/**
 * The grain of the sand, alone, for the detail normal.
 *
 * The 0.3 m tile carries the ripple and the drift. This carries what a person
 * standing on it sees: loose grains, a broken crust, the small pits where a
 * grain has been lifted out. It is isotropic and periodic, and it is sampled
 * at a third of a metre so it never lines up with the tile underneath it.
 */
export const sandGrain: Sample = (u, v) => {
  const grains = fbm(u, v, 96, 2, 12.7);
  const crust = fbm(u, v, 24, 3, 61.3);
  // Ridged noise, not a sine lattice. Two multiplied sines are a regular grid,
  // and a grid at 0.3 m reads as woven cloth on the ground: the tiling mistake
  // one scale down. Folding the noise about its midpoint gives irregular clumps
  // with sharp edges between them, which is what a crust of loose grains is.
  const folded = Math.abs(fbm(u, v, 40, 2, 5.3) * 2 - 1);
  const pits = 1 - Math.min(1, folded);
  return grains * 0.5 + pits * 0.3 + crust * 0.2;
};
/**
 * The far ground's own sand, at the scale a pixel can still resolve there.
 *
 * At 40 m from a 1.8 m eye one pixel row covers about 1.2 m of ground along
 * depth, and at 60 m it covers 2.6: the 1.2 m tile is at or below one pixel and
 * the mips have averaged it to a single value, which is why the ground past the
 * plateau reads as one flat colour. What a surface needs there is content at
 * 4-8 m, which is 4 to 8 pixels along depth at that incidence, so this field
 * carries nothing finer than about 3 m and nothing coarser than the tile.
 *
 * It is the same wind as the near ground: the crests run across the same axis as
 * the ripple, because a far dune field that disagrees with the ripple under the
 * player's feet about which way the wind blows is two deserts.
 */
export const farSandHeight: Sample = (u, v) => {
  const drift = fbm(u, v, 2, 3, 91.7);
  const swell = fbm(u, v, 4, 2, 33.1);
  const crest = Math.pow(Math.sin((v * 2 + fbm(u, v, 3, 2, 7.3) * 0.9) * Math.PI * 2) * 0.5 + 0.5, 1.4);
  return drift * 0.5 + swell * 0.24 + crest * 0.26;
};

/** Excavated sand: coarser, clumpier, less ripple, darker. */
export const sandCutHeight: Sample = (u, v) => {
  const clumps = fbm(u, v, 12, 4, 51.7);
  const grain = fbm(u, v, 96, 3, 7.3);
  return clumps * 0.62 + grain * 0.38;
};

/** Earth layers as they appear in a section: five beds, cut by the pick. */
export const STRATA_COLOURS: readonly (readonly [number, number, number])[] = [
  [146, 132, 110],
  [163, 142, 116],
  [124, 112, 96],
  [176, 158, 132],
  [138, 126, 108],
];

/**
 * A cut face. Horizontal beds give the section its layers; the short diagonal
 * strokes are pick and trowel marks, so a wall reads as worked ground rather
 * than as a flat plane of colour.
 */
/** Where a bed boundary sits, in v, after the wander is applied. */
const strataBand = (u: number, v: number): number => {
  const layers = STRATA_COLOURS.length;
  // The beds wander. A joint that runs as a ruled line across six metres is a
  // machined groove however it is shaded, so the coordinate that decides where a
  // joint is carries two octaves of low-frequency noise.
  const wander = (fbm(u, v, 3, 2, 17.9) - 0.5) * 0.09 + (fbm(u, v, 2, 1, 41.3) - 0.5) * 0.04;
  return (v + wander) * layers;
};

/**
 * How much of a joint there is at a point: 0 in the middle of a bed, 1 on a
 * joint, and 0 again where the joint has broken away.
 *
 * This used to be the ridge `(1 - edge) * 0.2`, which raised the surface at every
 * boundary. The same height field feeds the normal map and the albedo, so a line
 * drawn in the "colour" function was a raised ridge in the relief, and at the
 * pit's framing a ridge at full normal-map contrast is what the eye reads: the
 * cleanest frontal face carried 27 resolvable lines while its albedo carried five
 * bands, which is what corrugation looks like. A joint is a recess, and it is
 * broken, because a groove that runs the length of a wall unbroken is a line.
 */
export const strataJoint: Sample = (u, v) => {
  const band = strataBand(u, v);
  const inside = band - Math.floor(band);
  const distance = Math.min(inside, 1 - inside);
  // Soft, not a tent: a shallow rounded recess, not a V cut.
  const falloff = Math.max(0, 1 - distance / 0.09);
  const soft = falloff * falloff * (3 - 2 * falloff);
  const broken = fbm(u, v, 24, 3, 7.1);
  return soft * Math.max(0, broken * 1.9 - 0.5);
};

export const strataHeight: Sample = (u, v) => {
  const grain = fbm(u, v, 96, 3, 5.7);
  // Pick and trowel marks: five cycles across the face, not twenty-six. At the
  // contrast a normal map gives them, twenty-six cycles is a second ribbing laid
  // over the first, and it is half of what the eye was counting.
  const strokes = Math.sin((u * 5 - v * 2.5) * Math.PI * 2) * 0.5 + 0.5;
  const tooled = fbm(u * 3, v * 6, 8, 2, 33.1) > 0.54 ? 0.05 : 0;
  return 0.42 + grain * 0.24 + strokes * tooled - strataJoint(u, v) * 0.07;
};

/** Mudbrick courses: 8 rows of staggered bricks with recessed mortar. */
export const mudbrickHeight: Sample = (u, v) => {
  const rows = 8;
  const row = Math.floor(v * rows);
  const offset = (row % 2) * 0.5;
  const column = Math.floor((u * 4 + offset) % 4);
  const brick = hash2(column, row);
  const mortarV = Math.abs(((v * rows) % 1) - 0.5) > 0.42;
  const mortarU = Math.abs((((u * 4 + offset) % 4) % 1) - 0.5) > 0.44;
  const erosion = fbm(u, v, 24, 3, 13.9);
  if (mortarU || mortarV) return 0.12 + erosion * 0.1;
  return 0.62 + brick * 0.22 + erosion * 0.16;
};

/** Cut limestone blocks, wider courses than mudbrick. */
export const limestoneHeight: Sample = (u, v) => {
  const rows = 5;
  const row = Math.floor(v * rows);
  const offset = (row % 2) * 0.5;
  const column = Math.floor((u * 3 + offset) % 3);
  const block = hash2(column, row);
  const jointV = Math.abs(((v * rows) % 1) - 0.5) > 0.46;
  const jointU = Math.abs((((u * 3 + offset) % 3) % 1) - 0.5) > 0.47;
  const wear = fbm(u, v, 18, 3, 29.1);
  if (jointV || jointU) return 0.2 + wear * 0.08;
  return 0.58 + block * 0.16 + wear * 0.22;
};

/** Weathered timber: grain running along u, split ends, sun-bleached. */
export const timberHeight: Sample = (u, v) => {
  const grain = fbm(u * 0.25, v * 6, 24, 4, 41.3);
  const knots = fbm(u, v, 6, 2, 5.7);
  return grain * 0.7 + knots * 0.3;
};

/** Woven canvas: a fine cross weave with dirt mottling. */
export const canvasHeight: Sample = (u, v) => {
  const threads = 96;
  const cellU = u * threads;
  const cellV = v * threads;
  const iu = Math.floor(cellU);
  const iv = Math.floor(cellV);
  // Position across one yarn: 0 at its edge, 0.5 at its crown. A yarn is round,
  // so the crown is the high point and the gap between two yarns is the low one.
  const acrossU = cellU - iu;
  const acrossV = cellV - iv;
  // A yarn is round: a narrow crown and a deep gap either side. sin^1.5 rather
  // than sin, because a plain sine gives a fat flat-topped bar and the weave reads
  // as a brick wall instead of as threads.
  const warp = Math.pow(Math.sin(Math.PI * acrossU), 1.5);
  const weft = Math.pow(Math.sin(Math.PI * acrossV), 1.5);
  // Plain weave, over and under. Two multiplied sines cannot do this at any
  // pitch: sin(u)*sin(v) is separable, so every crossing looks identical and the
  // field reads as a checkerboard of bumps. A real weave alternates which yarn is
  // on top in the next cell, so the selector is the parity of the cell, not a
  // product of the two axes.
  const warpOnTop = (iu + iv) % 2 === 0;
  // The yarn that is under is not a fainter copy of the one on top: it is the
  // same yarn, dropped by most of the other one's thickness. Taking the higher of
  // the two levels is what makes a crossing a crossing - the surface at each cell
  // centre is the crown of whichever yarn is up, and the ridge runs along that
  // yarn's axis. Adding a scaled copy of the under yarn instead put every cell
  // centre at the same height, which is a grid of identical bumps wearing a
  // weave's clothes.
  const underDrop = 0.45;
  const warpLevel = warp - (warpOnTop ? 0 : underDrop);
  const weftLevel = weft - (warpOnTop ? underDrop : 0);
  // Slubs where a thread is doubled, and a slow wander in the weave, so it is not
  // a printed grid. Both periodic in the tile, like every field here.
  const slub = fbm(u * 2, v * 2, 32, 2, 88.3);
  const wander = fbm(u, v, 6, 2, 21.7);
  const thread = 0.82 + slub * 0.18;
  const weave = Math.max(warpLevel, weftLevel) * thread;
  const dirt = fbm(u, v, 5, 3, 63.1);
  // The weave is the majority of the field now. It used to be 18% of it, which is
  // why a tent read as a painted box with a faint pattern: the structure was the
  // minor term in its own map.
  return weave * 0.62 + dirt * 0.3 + wander * 0.08;
};
/**
 * Twisted hemp: strands running diagonally, three plies to the rope.
 *
 * A rope is not a brown cylinder. It is three bundles of fibre wound one way,
 * each bundle wound the other way inside itself, and the lay of that winding is
 * what a person reads as "rope" at a metre. The `plies` term is the winding; the
 * `fibre` term is what the winding is made of.
 */
export const ropeHeight: Sample = (u, v) => {
  const lay = Math.sin((u * 5 + v * 22) * Math.PI * 2) * 0.5 + 0.5;
  // Three plies across u, so the strand pattern repeats with the rope's lay
  // rather than fighting it.
  const plies = Math.abs(Math.sin(u * Math.PI * 2 * 3)) * 0.5 + 0.5;
  const fibre = fbm(u * 4, v * 64, 8, 2, 34.3);
  const fuzz = fbm(u, v, 128, 2, 17.9);
  return lay * 0.42 + plies * 0.2 + fibre * 0.24 + fuzz * 0.14;
};

/** Painted steel with wear and a few rust blooms. */
export const steelHeight: Sample = (u, v) => {
  const dents = fbm(u, v, 6, 2, 71.3);
  const grain = fbm(u, v, 64, 2, 23.1);
  return dents * 0.4 + grain * 0.6;
};

/**
 * Loose grains on a surface, for the detail normal every material shares.
 *
 * One texture for the whole library rather than one per surface: at a third of
 * a metre the eye cannot tell this from a bespoke field, and a shared 256-pixel
 * map costs 256 KB instead of nine maps.
 */
export const grainDetail: Sample = (u, v) => {
  const grains = fbm(u, v, 64, 2, 8.9);
  const pits = Math.abs(Math.sin(u * Math.PI * 2 * 32) * Math.sin(v * Math.PI * 2 * 32));
  return grains * 0.7 + pits * 0.3;
};

/**
 * Fibre, for cloth, cord and timber: stretched along u, broken across it.
 *
 * An anisotropic detail is what separates a woven thing from a grainy one, and
 * it is the term that makes a thread read as a thread rather than as a groove.
 */
export const fibreDetail: Sample = (u, v) => {
  const threads = Math.sin(v * Math.PI * 2 * 24) * 0.5 + 0.5;
  const fuzz = fbm(u * 2, v * 16, 48, 2, 44.7);
  return threads * 0.55 + fuzz * 0.45;
};

/**
 * Cavity: how deep a texel sits relative to its neighbourhood.
 *
 * Not the height itself. A grain's shadow comes from being *below* the grains
 * around it, which is what darkens a real surface at a joint, a pit or a crack,
 * and it is the term whose absence makes a generated texture read as a print of
 * a texture rather than as a surface.
 */
export const cavityOf = (heights: Float32Array, size: number, radius: number): Float32Array => {
  const out = new Float32Array(size * size);
  const wrap = (value: number): number => ((value % size) + size) % size;
  const span = radius * 2 + 1;
  // A box blur is separable, and the mean over a square window is the mean of
  // the row means, so the same answer comes from two passes of a running sum
  // instead of (2r+1)^2 taps a pixel. At the library's 512 surfaces that is 81
  // taps down to two, and the tap loop was most of what building the materials
  // cost: it ran 73 million times across the twelve surfaces, each tap through
  // four modulo operations.
  const rows = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const base = y * size;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx += 1) sum += heights[base + wrap(dx)] as number;
    for (let x = 0; x < size; x += 1) {
      rows[base + x] = sum;
      sum += (heights[base + wrap(x + radius + 1)] as number) - (heights[base + wrap(x - radius)] as number);
    }
  }
  const count = span * span;
  for (let x = 0; x < size; x += 1) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy += 1) sum += rows[wrap(dy) * size + x] as number;
    for (let y = 0; y < size; y += 1) {
      const index = y * size + x;
      const local = sum / count;
      out[index] = Math.max(0, local - (heights[index] as number));
      sum += (rows[wrap(y + radius + 1) * size + x] as number) - (rows[wrap(y - radius) * size + x] as number);
    }
  }
  return out;
};

/**
 * The gloss field for a surface, from its height field.
 *
 * Sand is rougher where it is loose and slightly smoother on a wind-polished
 * crest; cloth is glossier on a thread's crown than in the gap beside it; rope
 * is glossier on the outside of a strand. In every case the variation follows the
 * relief, because it is the same physical thing: a crest presents a flatter
 * surface to the light than a trough does. The result is remapped into the
 * descriptor's own roughness range, so a material cannot quietly leave the range
 * it declares.
 */
export const glossField = (heights: Float32Array, size: number, minRoughness: number, maxRoughness: number): Float32Array => {
  let low = Infinity;
  let high = -Infinity;
  for (let index = 0; index < heights.length; index += 1) {
    const value = heights[index] ?? 0;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  const span = high - low > 1e-6 ? high - low : 1;
  const out = new Float32Array(size * size);
  for (let index = 0; index < out.length; index += 1) {
    const normalised = Math.min(1, Math.max(0, ((heights[index] ?? 0) - low) / span));
    const roughness = maxRoughness - (maxRoughness - minRoughness) * normalised;
    out[index] = 1 - roughness;
  }
  return out;
};

/** Wrapped central differences of a height field, the raw slope before scaling. */
export const gradientField = (heights: Float32Array, size: number): { x: Float32Array; y: Float32Array } => {
  const at = (x: number, y: number): number => heights[(((y % size) + size) % size) * size + (((x % size) + size) % size)] ?? 0;
  const x = new Float32Array(size * size);
  const y = new Float32Array(size * size);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const index = row * size + column;
      x[index] = at(column + 1, row) - at(column - 1, row);
      y[index] = at(column, row + 1) - at(column, row - 1);
    }
  }
  return { x, y };
};

export interface TiltStats {
  /** The 95th-percentile tilt the map is normalised to, in degrees. */
  readonly p95Degrees: number;
  /** The median tilt: how steep the typical texel of this surface is. */
  readonly medianDegrees: number;
  /** The share of texels tilted more than five degrees, which is what catches light. */
  readonly litShare: number;
}

/**
 * The tilt a normal map built from this field would carry.
 *
 * The same arithmetic the texture pass uses — normalise the gradient so its 95th
 * percentile sits at `tiltDegrees`, then read the angles back — so a test that
 * calls this is measuring the map that ships rather than a model of it.
 */
export const tiltStats = (heights: Float32Array, size: number, tiltDegrees: number): TiltStats => {
  const gradient = gradientField(heights, size);
  const magnitudes = new Float32Array(size * size);
  for (let index = 0; index < magnitudes.length; index += 1) {
    magnitudes[index] = Math.hypot(gradient.x[index] ?? 0, gradient.y[index] ?? 0);
  }
  const sorted = Array.from(magnitudes).sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  const target = Math.tan((Math.min(75, Math.max(0, tiltDegrees)) * Math.PI) / 180);
  const scale = p95 > 0 ? target / p95 : 0;
  const angles = sorted.map((magnitude) => (Math.atan(magnitude * scale) * 180) / Math.PI);
  const median = angles[Math.floor(angles.length / 2)] ?? 0;
  const lit = angles.filter((angle) => angle > 5).length;
  return {
    p95Degrees: Math.round((angles[Math.min(angles.length - 1, Math.floor(angles.length * 0.95))] ?? 0) * 10) / 10,
    medianDegrees: Math.round(median * 10) / 10,
    litShare: Math.round((lit / angles.length) * 1000) / 1000,
  };
};

/**
 * The marks a player leaves in the sand: a print at the planted foot and a puff
 * of dust off it.
 *
 * A figure that walks across sand without disturbing it reads as a sprite
 * sliding over a picture, which is the same complaint as a prop that floats: the
 * surface and the thing on it do not touch. The audio system already hears
 * `echo:footstep`, and the player controller already fires it with the position,
 * the surface and how loud the step was, so this listens to the same event and
 * draws what the ear is already being told.
 *
 * Nothing here is a texture or a particle framework. A print is two soft discs
 * of geometry, a sole and a heel, whose alpha falls off from the centre to the
 * rim; a puff is six of the same discs expanding and fading. Both live in one
 * mesh each, so the whole effect costs two draw calls and no new asset, and
 * neither needs a licence.
 *
 * The ground is not a plane. It is a clipmap with wind ripples as real geometry,
 * so a print that assumes a height either sinks under a crest or hovers over a
 * trough; each print samples the surface at its own footprint and sits on the
 * highest of those samples, which is the only choice that never buries it.
 */
import { Entity, MeshInstance, type Application, type StandardMaterial } from "playcanvas";
import { meshEntity } from "./mesh.js";
import { SEED_CAPACITY, type SeededMark } from "./ground-marks.js";
import { createPrintSlots } from "./print-slots.js";

/** The step event the player controller fires. Read structurally: this file does not own that contract. */
export interface FootstepLike {
  readonly surface: string;
  readonly position: readonly number[];
  readonly noise?: number;
}

/** Surfaces a boot leaves a print in. Stone, wood and metal do not take one. */
const PRINT_SURFACES = new Set(["sand", "mud"]);
/** Surfaces a step kicks anything up off. */
const DUST_SURFACES = new Set(["sand", "mud", "gravel", "rubble", "debris"]);

/** Prints kept alive: 64 is about 50 m of walking, and the oldest is gone by then. */
export const PRINT_CAPACITY = 64;
const PRINT_LIFETIME = 26;
const PRINT_FADE = 8;
export const SOLE_SEGMENTS = 12;
export const HEEL_SEGMENTS = 8;

/** One print: a sole fan and a heel fan. */
export const PRINT_VERTS = SOLE_SEGMENTS + 2 + HEEL_SEGMENTS + 2;

export const PUFF_CAPACITY = 5;
export const PUFF_DISCS = 6;
export const PUFF_SEGMENTS = 8;
export const PUFF_VERTS = PUFF_DISCS * (PUFF_SEGMENTS + 2);
const PUFF_LIFETIME = 0.85;

/** Half the distance between the two prints of one stride, metres. */
const FOOT_SPLIT = 0.115;
/** A boot print: 11 cm across, 25 cm of sole, with the heel behind it. */
const SOLE_HALF_WIDTH = 0.055;
const SOLE_HALF_LENGTH = 0.125;
const HEEL_HALF_WIDTH = 0.045;
const HEEL_HALF_LENGTH = 0.05;
const HEEL_BACK = 0.115;

/**
 * Writes one radial fan of `segments + 2` vertices: a centre at `centre` and a
 * rim at zero height offset, squashed into an ellipse and turned by the foot's
 * own frame.
 *
 * `right` and `forward` are the two horizontal axes of the ellipse in world
 * space, so a print follows the direction the player is walking without any
 * trigonometry on the caller's side. Only positions are written: the alpha is
 * the caller's, because a print's alpha changes every frame with its age.
 */
export const fan = (
  positions: Float32Array,
  centre: readonly [number, number, number],
  right: readonly [number, number],
  forward: readonly [number, number],
  halfWidth: number,
  halfLength: number,
  segments: number,
  vertexBase: number,
): void => {
  positions[vertexBase * 3] = centre[0];
  positions[vertexBase * 3 + 1] = centre[1];
  positions[vertexBase * 3 + 2] = centre[2];
  for (let segment = 0; segment <= segments; segment += 1) {
    const angle = (segment / segments) * Math.PI * 2;
    const u = Math.cos(angle) * halfWidth;
    const v = Math.sin(angle) * halfLength;
    const index = vertexBase + 1 + segment;
    positions[index * 3] = centre[0] + right[0] * u + forward[0] * v;
    positions[index * 3 + 1] = centre[1];
    positions[index * 3 + 2] = centre[2] + right[1] * u + forward[1] * v;
  }
};

/** Sets a fan's alpha: solid at the centre, nothing at the rim. */
export const fanAlpha = (target: Float32Array, vertexBase: number, segments: number, coreAlpha: number, stride = 1): void => {
  target[vertexBase * stride] = coreAlpha;
  for (let segment = 1; segment <= segments + 1; segment += 1) target[(vertexBase + segment) * stride] = 0;
};

/** Indices for `slots` print slots: the sole fan, then the heel fan. */
const printIndices = (slots: number): number[] => {
  const indices: number[] = [];
  for (let slot = 0; slot < slots; slot += 1) {
    const base = slot * PRINT_VERTS;
    for (let segment = 0; segment < SOLE_SEGMENTS; segment += 1) indices.push(base, base + 1 + segment, base + 2 + segment);
    const heel = base + SOLE_SEGMENTS + 2;
    for (let segment = 0; segment < HEEL_SEGMENTS; segment += 1) indices.push(heel, heel + 1 + segment, heel + 2 + segment);
  }
  return indices;
};

const puffIndices = (): number[] => {
  const indices: number[] = [];
  for (let fan = 0; fan < PUFF_CAPACITY * PUFF_DISCS; fan += 1) {
    const centre = fan * (PUFF_SEGMENTS + 2);
    for (let segment = 0; segment < PUFF_SEGMENTS; segment += 1) {
      indices.push(centre, centre + 1 + segment, centre + 2 + segment);
    }
  }
  return indices;
};

interface SoftMesh {
  readonly node: Entity;
  readonly mesh: {
    setPositions: (positions: Float32Array) => void;
    setColors: (colors: Float32Array, components: number) => void;
  };
  readonly positions: Float32Array;
  readonly colors: Float32Array;
}

const buildSoft = (
  app: Application,
  root: Entity,
  name: string,
  material: StandardMaterial,
  vertexCount: number,
  indices: readonly number[],
): SoftMesh => {
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 4);
  const normals = new Float32Array(vertexCount * 3);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    normals[vertex * 3 + 1] = 1;
    colors[vertex * 4] = 1;
    colors[vertex * 4 + 1] = 1;
    colors[vertex * 4 + 2] = 1;
  }
  const node = meshEntity(
    app,
    root,
    name,
    {
      positions: Array.from(positions),
      normals: Array.from(normals),
      uvs: new Array(vertexCount * 2).fill(0),
      indices,
      colors: Array.from(colors),
      colorComponents: 4,
    },
    material,
  );
  const render = (node as Entity & { render?: { meshInstances: MeshInstance[] } }).render;
  const instance = render?.meshInstances[0];
  if (instance !== undefined) {
    instance.castShadows = false;
    instance.receiveShadows = false;
    // The vertices move and the bounding box was computed once: culling would
    // drop the whole effect as soon as the player looked away from the origin.
    instance.cull = false;
  }
  const mesh = instance?.mesh as unknown as SoftMesh["mesh"];
  return { node, mesh, positions, colors };
};

interface Print {
  readonly born: number;
  /** Per-vertex alpha before the age fade, so the print keeps its soft rim. */
  readonly unit: Float32Array;
}

interface Puff {
  readonly born: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Six discs at six offsets: a puff of one disc reads as a painted ring. */
  readonly discs: { readonly ox: number; readonly oz: number; readonly rise: number; readonly size: number; readonly phase: number }[];
}

/**
 * Writes the seeded marks into the print buffers, and returns how many it wrote.
 *
 * Pure and exported because this is the code that was wrong and invisible: the
 * alpha of a seeded mark was written into the colour buffer with `fanAlpha` at a
 * stride of four, which puts a single alpha value at `base * 4` - the red
 * channel - and leaves the real alpha at `base * 4 + 3` at zero. Every seeded
 * mark was drawn fully transparent, and no live print ever showed it because the
 * walking path builds a separate one-alpha-per-vertex array and writes the alpha
 * channel itself.
 *
 * The rule this function keeps: colour is written only where it belongs. Red,
 * green and blue stay at one, the alpha channel gets the mark's alpha at the
 * centre and zero at the rim, and a groove or a patch leaves its heel fan empty.
 */
export const writeSeedMarks = (
  positions: Float32Array,
  colors: Float32Array,
  marks: readonly SeededMark[],
  groundUnder: (x: number, z: number, right: readonly [number, number], forward: readonly [number, number]) => number,
): number => {
  const fanInto = (
    slot: number,
    x: number,
    z: number,
    right: readonly [number, number],
    forward: readonly [number, number],
    halfWidth: number,
    halfLength: number,
    alpha: number,
    segments: number,
    offset: number,
  ): void => {
    const base = slot * PRINT_VERTS + offset;
    const y = groundUnder(x, z, right, forward) + 0.009;
    fan(positions, [x, y, z], right, forward, halfWidth, halfLength, segments, base);
    for (let vertex = 0; vertex <= segments + 1; vertex += 1) {
      colors[(base + vertex) * 4 + 3] = vertex === 0 ? alpha : 0;
    }
  };

  let written = 0;
  for (const mark of marks) {
    const slot = written;
    if (mark.kind === "boot") {
      const rad = (mark.yaw * Math.PI) / 180;
      const forward: readonly [number, number] = [Math.sin(rad), Math.cos(rad)];
      const right: readonly [number, number] = [Math.cos(rad), -Math.sin(rad)];
      fanInto(slot, mark.x + forward[0] * 0.03, mark.z + forward[1] * 0.03, right, forward, SOLE_HALF_WIDTH, SOLE_HALF_LENGTH, mark.alpha, SOLE_SEGMENTS, 0);
      fanInto(slot, mark.x - forward[0] * HEEL_BACK, mark.z - forward[1] * HEEL_BACK, right, forward, HEEL_HALF_WIDTH, HEEL_HALF_LENGTH, mark.alpha * 0.8, HEEL_SEGMENTS, SOLE_SEGMENTS + 2);
    } else if (mark.kind === "drag") {
      const rad = (mark.yaw * Math.PI) / 180;
      const forward: readonly [number, number] = [Math.sin(rad), Math.cos(rad)];
      const right: readonly [number, number] = [Math.cos(rad), -Math.sin(rad)];
      fanInto(slot, mark.x, mark.z, right, forward, mark.width / 2, mark.length / 2, mark.alpha, SOLE_SEGMENTS, 0);
      for (let vertex = 0; vertex < HEEL_SEGMENTS + 2; vertex += 1) {
        colors[(slot * PRINT_VERTS + SOLE_SEGMENTS + 2 + vertex) * 4 + 3] = 0;
      }
    } else {
      fanInto(slot, mark.x, mark.z, [1, 0], [0, 1], mark.radius, mark.radius, mark.alpha, SOLE_SEGMENTS, 0);
      for (let vertex = 0; vertex < HEEL_SEGMENTS + 2; vertex += 1) {
        colors[(slot * PRINT_VERTS + SOLE_SEGMENTS + 2 + vertex) * 4 + 3] = 0;
      }
    }
    written += 1;
  }
  return written;
};

export interface FootprintLayerOptions {
  readonly app: Application;
  readonly root: Entity;
  /** The one answer for where the sand's surface is: the scene's own `heightAt`. */
  readonly heightAt: (x: number, z: number) => number;
  /** The camera the prints are seen from; its forward sets which way a boot points. */
  readonly camera: Entity;
  readonly printMaterial: StandardMaterial;
  readonly dustMaterial: StandardMaterial;
  /**
   * Marks that were there before the player arrived. They occupy their own
   * slots at the front of the buffer, the walking ring never overwrites them,
   * and they never fade: a camp that has been worked for weeks does not tidy
   * itself up while the player stands still.
   */
  readonly seed?: readonly SeededMark[];
}

export interface FootprintLayer {
  /** How many prints are alive right now, seeded marks excluded. */
  readonly prints: number;
  /** How many marks were seeded into the ground at build time. */
  readonly seeded: number;
  /** How many dust puffs are alive right now. */
  readonly puffs: number;
  /** Draw calls this layer adds: one for the prints, one for the dust. */
  readonly drawCalls: number;
  /** Prints drawn since the layer was created: the counter a capture can read. */
  readonly totalPrints: number;
  dispose: () => void;
}

export const createFootprintLayer = (options: FootprintLayerOptions): FootprintLayer => {
  const { app, root, heightAt, camera } = options;
  let now = 0;
  /**
   * When the print colours were last pushed to the GPU, in seconds.
   *
   * The fade is the only thing that changes in that buffer, and it runs over
   * eight seconds. Uploading the whole ring every frame to advance it by one
   * frame's worth is 60 full-buffer uploads a second for a value that moves by
   * 0.2 percent - and it starts at the first footstep and, before this, never
   * stopped. A buffer the previous frame may still be reading stalls the
   * pipeline, so a player standing still paid nothing and a player walking paid
   * for it every frame.
   */
  let printsUploadedAt = Number.NEGATIVE_INFINITY;
  /** Twenty uploads a second: invisible for an eight second fade, a third of the cost. */
  const PRINTS_UPLOAD_SECONDS = 0.05;

  const seed = options.seed ?? [];
  const seedCount = Math.min(seed.length, SEED_CAPACITY);
  // Seeds take the front of the buffer and the ring gets the rest: one mesh, one
  // draw, and no way for a footstep to erase a mark somebody made last week.
  const slotRing = createPrintSlots(seedCount, PRINT_CAPACITY);
  const slots = slotRing.total;
  const prints = buildSoft(app, root, "footprints", options.printMaterial, slots * PRINT_VERTS, printIndices(slots));
  const dust = buildSoft(app, root, "footstep-dust", options.dustMaterial, PUFF_CAPACITY * PUFF_VERTS, puffIndices());

  const ring: (Print | null)[] = new Array(slots).fill(null);
  let livePrints = 0;
  let totalPrints = 0;
  let leftFoot = false;

  const puffs: (Puff | null)[] = new Array(PUFF_CAPACITY).fill(null);
  let nextPuff = 0;
  let livePuffs = 0;

  const groundUnder = (x: number, z: number, right: readonly [number, number], forward: readonly [number, number]): number => {
    // Highest of five samples: a print lifted a centimetre over a ripple trough
    // is invisible, one buried under a crest loses the whole point.
    let high = heightAt(x, z);
    for (const [u, v] of [[0.1, 0], [-0.1, 0], [0, 0.14], [0, -0.14]] as const) {
      const sample = heightAt(x + right[0] * u + forward[0] * v, z + right[1] * u + forward[1] * v);
      if (sample > high) high = sample;
    }
    return high;
  };

  // The marks that were already there. Written once, at build time, into the
  // front of the buffer; the walking ring starts after them and never reaches
  // back. The writer is a pure function so a test can read what it wrote.
  const seededCount = writeSeedMarks(prints.positions, prints.colors, seed.slice(0, SEED_CAPACITY), groundUnder);
  if (seededCount > 0) {
    prints.mesh.setPositions(prints.positions);
    prints.mesh.setColors(prints.colors, 4);
  }

  const onStep = (step: FootstepLike): void => {
    const x = step.position[0] ?? 0;
    const z = step.position[2] ?? 0;
    // The camera's own forward: the player walks where the view points, and the
    // event carries no direction of its own.
    const forwardVec = camera.forward;
    const forwardLength = Math.hypot(forwardVec.x, forwardVec.z);
    const forward: readonly [number, number] = forwardLength < 1e-4
      ? [0, 1]
      : [forwardVec.x / forwardLength, forwardVec.z / forwardLength];
    // Right-hand side of the walking direction, so the prints alternate feet.
    const right: readonly [number, number] = [forward[1], -forward[0]];
    const side = leftFoot ? 1 : -1;
    leftFoot = !leftFoot;
    const fx = x + right[0] * FOOT_SPLIT * side;
    const fz = z + right[1] * FOOT_SPLIT * side;
    const y = groundUnder(fx, fz, right, forward);

    if (PRINT_SURFACES.has(step.surface)) {
      const slot = slotRing.next();
      const base = slot * PRINT_VERTS;
      fan(
        prints.positions,
        [fx + forward[0] * 0.03, y + 0.009, fz + forward[1] * 0.03],
        right,
        forward,
        SOLE_HALF_WIDTH,
        SOLE_HALF_LENGTH,
        SOLE_SEGMENTS,
        base,
      );
      fan(
        prints.positions,
        [fx - forward[0] * HEEL_BACK, y + 0.009, fz - forward[1] * HEEL_BACK],
        right,
        forward,
        HEEL_HALF_WIDTH,
        HEEL_HALF_LENGTH,
        HEEL_SEGMENTS,
        base + SOLE_SEGMENTS + 2,
      );
      const unit = new Float32Array(PRINT_VERTS);
      fanAlpha(unit, 0, SOLE_SEGMENTS, 0.9);
      fanAlpha(unit, SOLE_SEGMENTS + 2, HEEL_SEGMENTS, 0.72);
      ring[slot] = { born: now, unit };
      livePrints = Math.min(PRINT_CAPACITY, livePrints + 1);
      totalPrints += 1;
      prints.mesh.setPositions(prints.positions);
      // One upload per new print, not one per frame: the position buffer has to
      // land now, the colours can wait for the next write.
      printsUploadedAt = Number.NEGATIVE_INFINITY;
    }

    if (DUST_SURFACES.has(step.surface)) {
      const loud = Math.max(0.25, Math.min(1, step.noise ?? 0.5));
      const discs: Puff["discs"][number][] = [];
      for (let index = 0; index < PUFF_DISCS; index += 1) {
        const angle = (index / PUFF_DISCS) * Math.PI * 2 + Math.random() * 0.6;
        const reach = (0.04 + Math.random() * 0.09) * loud;
        discs.push({
          ox: Math.cos(angle) * reach,
          oz: Math.sin(angle) * reach,
          rise: 0.02 + Math.random() * 0.07,
          size: 0.045 + Math.random() * 0.05,
          phase: Math.random() * 0.3,
        });
      }
      puffs[nextPuff] = { born: now, x: fx, y: y + 0.02, z: fz, discs };
      nextPuff = (nextPuff + 1) % PUFF_CAPACITY;
      livePuffs = Math.min(PUFF_CAPACITY, livePuffs + 1);
    }
  };

  const writePrints = (force: boolean): void => {
    // A print that expired this pass has to reach the buffer even if the
    // interval says "not yet": its slot is the last thing that will ever be
    // written to it, and the gate stops calling this function the moment the
    // live count reaches zero.
    let expiredAny = false;
    // Seeded slots are written once, at build time, and never again: they have
    // no birth, so there is nothing to fade.
    for (let slot = slotRing.liveRegion[0]; slot < slotRing.liveRegion[1]; slot += 1) {
      const print = ring[slot] ?? null;
      const base = slot * PRINT_VERTS;
      if (print === null) {
        for (let vertex = 0; vertex < PRINT_VERTS; vertex += 1) prints.colors[(base + vertex) * 4 + 3] = 0;
        continue;
      }
      const age = now - print.born;
      const fade = age >= PRINT_LIFETIME ? 0 : age > PRINT_LIFETIME - PRINT_FADE ? (PRINT_LIFETIME - age) / PRINT_FADE : 1;
      if (fade <= 0) {
        ring[slot] = null;
        livePrints = Math.max(0, livePrints - 1);
        expiredAny = true;
      }
      for (let vertex = 0; vertex < PRINT_VERTS; vertex += 1) {
        prints.colors[(base + vertex) * 4 + 3] = print.unit[vertex]! * fade;
      }
    }
    // The fade is the only thing that changed, and it changed by one frame's
    // worth. Upload at most twenty times a second, and always when a print was
    // just added, so a new footprint appears on the frame it was made.
    if (!force && !expiredAny && now - printsUploadedAt < PRINTS_UPLOAD_SECONDS) return;
    prints.mesh.setColors(prints.colors, 4);
    printsUploadedAt = now;
  };

  const writeDust = (): void => {
    // Every puff's slot is fixed, so an expired puff is written fully
    // transparent rather than being removed from the buffer.
    for (let slot = 0; slot < PUFF_CAPACITY; slot += 1) {
      const puff = puffs[slot] ?? null;
      const base = slot * PUFF_VERTS;
      const age = puff === null ? Number.POSITIVE_INFINITY : now - puff.born;
      if (puff === null || age >= PUFF_LIFETIME) {
        if (puff !== null) {
          puffs[slot] = null;
          livePuffs = Math.max(0, livePuffs - 1);
        }
        for (let vertex = 0; vertex < PUFF_VERTS; vertex += 1) dust.colors[(base + vertex) * 4 + 3] = 0;
        continue;
      }
      // Dust opens fast and dies slow: the first third of its life takes it to
      // full size, the rest is the fade.
      const life = age / PUFF_LIFETIME;
      const spread = Math.min(1, age / (PUFF_LIFETIME * 0.35));
      const alpha = (1 - life) * (1 - life) * 0.5;
      let cursor = 0;
      for (const disc of puff.discs) {
        const radius = disc.size * (0.4 + spread * 1.9);
        const centreX = puff.x + disc.ox * (0.5 + spread * 1.4);
        const centreY = puff.y + disc.rise * spread;
        const centreZ = puff.z + disc.oz * (0.5 + spread * 1.4);
        const vertexBase = base + cursor;
        dust.positions[vertexBase * 3] = centreX;
        dust.positions[vertexBase * 3 + 1] = centreY;
        dust.positions[vertexBase * 3 + 2] = centreZ;
        dust.colors[vertexBase * 4 + 3] = alpha;
        for (let segment = 0; segment <= PUFF_SEGMENTS; segment += 1) {
          const angle = (segment / PUFF_SEGMENTS) * Math.PI * 2 + disc.phase;
          const index = vertexBase + 1 + segment;
          dust.positions[index * 3] = centreX + Math.cos(angle) * radius;
          dust.positions[index * 3 + 1] = centreY;
          dust.positions[index * 3 + 2] = centreZ + Math.sin(angle) * radius;
          dust.colors[index * 4 + 3] = 0;
        }
        cursor += PUFF_SEGMENTS + 2;
      }
    }
    dust.mesh.setPositions(dust.positions);
    dust.mesh.setColors(dust.colors, 4);
  };

  app.on("echo:footstep", onStep);

  const onUpdate = (dt: number): void => {
    now += dt;
    // Live prints, not prints ever made. `totalPrints` never falls back to zero,
    // so gating on it meant a player who took one step at the spawn kept
    // re-uploading a buffer that had been fully transparent for twenty-six
    // seconds - for the rest of the session.
    if (livePrints > 0) writePrints(false);
    if (livePuffs > 0) writeDust();
  };
  app.on("update", onUpdate);

  return {
    get prints() {
      return livePrints;
    },
    get seeded() {
      return seededCount;
    },
    get puffs() {
      return livePuffs;
    },
    get totalPrints() {
      return totalPrints;
    },
    drawCalls: 2,
    dispose: () => {
      app.off("echo:footstep", onStep);
      app.off("update", onUpdate);
      prints.node.destroy();
      dust.node.destroy();
    },
  };
};

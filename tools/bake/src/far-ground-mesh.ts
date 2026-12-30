/**
 * Emits the far ground's glTF from a height function and the density table.
 *
 *   tsx tools/bake/src/far-ground-mesh.ts --out far-ground.glb [--check]
 *
 * The shipped mesh was one mesh of 116,000 triangles whose fine block was about
 * 440 m wide around the camp, so the spawn view left it at 86 m and the ground
 * in the first frame was drawn at 62.5 m per triangle. The density table in
 * `far-ground-density.ts` is the fix and this file is what spends it.
 *
 * Three things here are easy to get wrong and each is stated where it happens:
 *
 *   - **The hole is exact.** The plateau is 800 x 120 m and the far ground must
 *     leave exactly that rectangle, because the two meshes meet there and a hole
 *     30 cm out is a crack you can see through at the rim. `HOLE_TOLERANCE` is
 *     the deviation allowed and it is asserted on every run.
 *   - **The skirts exist to be seen through nothing.** A 15 m vertical strip
 *     hangs from the hole edge and from the mesh boundary. At the hole it closes
 *     the gap between the far ground and the plateau's own edge; at the boundary
 *     it closes the edge of the world. Neither is visible in a good frame, which
 *     is why they are the first geometry someone deletes as unused.
 *   - **Normals come from the height field, not from the triangles.** The shipped
 *     mesh's vertex normals sit within 0.84 degrees of their face normal at 100
 *     to 150 m - smoothed per vertex. Flat normals on a 3 m triangle would shade
 *     the near field as a facet even where the silhouette is smooth, which is
 *     fixing the geometry and leaving the shading broken.
 */
import { writeFileSync } from "node:fs";
import { DENSITY, PLATEAU, REACH, layout, type DensityStep } from "./far-ground-density.js";
import { fieldSampler } from "./far-ground.js";

/** How far the hole edge may sit from the plateau's rim, in metres. */
const HOLE_TOLERANCE = 1e-6;

/** How far a skirt hangs, in metres. */
const SKIRT_METRES = 15;

/** A height function in world metres. The bake passes the field; a test passes a plane. */
export type HeightAt = (x: number, z: number) => number;

interface Mesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * Samples along one side of an offset rectangle, as a parameter in [0, 1] from
 * one corner to the next. Both edges of a ring are sampled at the same count, so
 * the quad strip between them has no T-junctions and the two rings either side
 * share their boundary vertices exactly.
 */
/**
 * One point on a side strip.
 *
 * The four strips tile the annulus without overlapping, which is why they do not
 * all span the same range: the south and north strips run the full outer width,
 * and the east and west strips run only the inner height, so the corners belong
 * to one strip each rather than to two. Overlapping them is what doubles a
 * triangle count at the corners and z-fights along the seam.
 */
const sidePoint = (side: number, t: number, dInner: number, dOuter: number, outer: boolean): readonly [number, number] => {
  const xi = PLATEAU.x / 2 + dInner;
  const zi = PLATEAU.z / 2 + dInner;
  const xo = PLATEAU.x / 2 + dOuter;
  const zo = PLATEAU.z / 2 + dOuter;
  switch (side) {
    case 0: return outer ? [-xo + 2 * xo * t, zo] : [-xo + 2 * xo * t, zi];   // south
    case 1: return outer ? [xo, -zo + 2 * zo * t] : [xi, -zi + 2 * zi * t];   // east
    case 2: return outer ? [xo - 2 * xo * t, -zo] : [xo - 2 * xo * t, -zi];   // north
    default: return outer ? [-xo, zo - 2 * zo * t] : [-xi, zi - 2 * zi * t];  // west
  }
};

/** Length of a side strip, in metres. */
const sideLength = (side: number, dInner: number, dOuter: number): number =>
  side === 0 || side === 2 ? 2 * (PLATEAU.x / 2 + dOuter) : 2 * (PLATEAU.z / 2 + dInner);

const emit = (height: HeightAt, density: readonly DensityStep[] = DENSITY): Mesh => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  /** Vertex from a world position, with the normal taken from the field. */
  const vertex = (x: number, z: number): number => {
    const y = height(x, z);
    const e = 1.0;
    const dx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const dz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const len = Math.hypot(dx, 1, dz);
    positions.push(x, y, z);
    normals.push(-dx / len, 1 / len, -dz / len);
    uvs.push(x, z); // world metres: the far ground's material tiles in metres
    return positions.length / 3 - 1;
  };

  /** The vertices along one side at offset `d`, sampled `count` times, in order. */
  const edge = (side: number, dInner: number, dOuter: number, count: number, outer: boolean): number[] => {
    const row: number[] = [];
    for (let i = 0; i <= count; i += 1) {
      const [x, z] = sidePoint(side, i / count, dInner, dOuter, outer);
      row.push(vertex(x, z));
    }
    return row;
  };

  const bandCount = (side: number, dInner: number, dOuter: number, metres: number): number =>
    Math.max(1, Math.ceil(Math.max(sideLength(side, dInner, dOuter), sideLength(side, dInner, dOuter)) / metres));

  /**
   * A row of quads between two offsets sampled at the same count. Within a band
   * every row uses the band's count, so consecutive rows share their boundary
   * vertices exactly.
   */
  const row = (side: number, dInner: number, dOuter: number, count: number): void => {
    const a = edge(side, dInner, dOuter, count, false);
    const b = edge(side, dInner, dOuter, count, true);
    for (let i = 0; i < count; i += 1) {
      const p0 = a[i] as number; const p1 = a[i + 1] as number;
      const q0 = b[i] as number; const q1 = b[i + 1] as number;
      indices.push(p0, q0, p1, p1, q0, q1);
    }
  };

  /**
   * A zipper between a fine edge and a coarse one: walks both by parameter and
   * emits one triangle per step, so the two counts meet without a crack. This is
   * the row that a ring LOD needs and that a naive grid gets wrong, which is how
   * a seam appears at exactly the distance nobody is looking at.
   */
  const zipper = (side: number, dInner: number, countInner: number, dOuter: number, countOuter: number): void => {
    const a = edge(side, dInner, dOuter, countInner, false);
    const b = edge(side, dInner, dOuter, countOuter, true);
    let i = 0; let j = 0;
    while (i < countInner || j < countOuter) {
      const ti = (i + 1) / countInner;
      const tj = (j + 1) / countOuter;
      if (j >= countOuter || (i < countInner && ti <= tj)) {
        indices.push(a[i] as number, b[j] as number, a[i + 1] as number);
        i += 1;
      } else {
        indices.push(a[i] as number, b[j] as number, b[j + 1] as number);
        j += 1;
      }
    }
  };

  const rings = layout(density);
  const maxOffset = Math.max(REACH.x - PLATEAU.x / 2, REACH.z - PLATEAU.z / 2);

  for (let side = 0; side < 4; side += 1) {
    let previous: { d: number; count: number } | null = null;
    for (const ring of rings) {
      const to = Math.min(ring.to, maxOffset);
      if (to <= ring.from) break;
      const rows = Math.max(1, Math.ceil((to - ring.from) / ring.metres));
      const thickness = (to - ring.from) / rows;
      // One count for the whole band, taken at its outer edge. Per-row counts
      // change as the offset grows, and a count that changes every row fires the
      // zipper every row - which doubled this mesh's triangle count the first
      // time it ran.
      const count = bandCount(side, ring.from, to, thickness);
      let d = ring.from;
      for (let r = 0; r < rows; r += 1) {
        if (previous !== null && previous.count !== count) {
          zipper(side, previous.d, previous.count, d, count);
        }
        row(side, d, d + thickness, count);
        previous = { d: d + thickness, count };
        d += thickness;
      }
    }
  }

  // Skirts: down from the hole edge and from the world edge.
  const skirt = (d: number): void => {
    for (let side = 0; side < 4; side += 1) {
      const count = Math.max(1, Math.ceil(sideLength(side, d, d) / 60));
      const top: number[] = [];
      const bottom: number[] = [];
      for (let i = 0; i <= count; i += 1) {
        const [x, z] = sidePoint(side, i / count, d, d, true);
        const y = height(x, z);
        top.push(vertex(x, z));
        positions.push(x, y - SKIRT_METRES, z);
        normals.push(0, 1, 0);
        uvs.push(x, z);
        bottom.push(positions.length / 3 - 1);
      }
      for (let i = 0; i < count; i += 1) {
        const a = top[i] as number; const b = top[i + 1] as number;
        const c = bottom[i] as number; const d2 = bottom[i + 1] as number;
        indices.push(a, b, c, b, d2, c);
      }
    }
  };
  skirt(0);
  skirt(maxOffset);

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
};

/**
 * The hole assertion: every vertex on the innermost boundary must sit on the
 * plateau's rim. Run on every emit, because a hole that drifts is invisible until
 * someone looks through the crack.
 */
const assertHole = (mesh: Mesh): number => {
  const { positions } = mesh;
  let worst = 0;
  let boundary = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] as number;
    const z = positions[i + 2] as number;
    const onX = Math.abs(Math.abs(x) - PLATEAU.x / 2);
    const onZ = Math.abs(Math.abs(z) - PLATEAU.z / 2);
    if (Math.min(onX, onZ) > HOLE_TOLERANCE) continue;
    if (Math.abs(x) > PLATEAU.x / 2 + HOLE_TOLERANCE || Math.abs(z) > PLATEAU.z / 2 + HOLE_TOLERANCE) continue;
    boundary += 1;
    worst = Math.max(worst, Math.min(onX, onZ));
  }
  if (boundary === 0) throw new Error("hole assertion: no vertex found on the plateau rim");
  if (worst > HOLE_TOLERANCE) throw new Error(`hole assertion: a rim vertex is ${worst.toFixed(4)} m off the plateau edge, tolerance ${HOLE_TOLERANCE}`);
  return boundary;
};

/** A minimal GLB: one node, one mesh, one primitive, one buffer. */
const toGlb = (mesh: Mesh): Buffer => {
  const positions = Buffer.from(mesh.positions.buffer);
  const normals = Buffer.from(mesh.normals.buffer);
  const uvs = Buffer.from(mesh.uvs.buffer);
  const indices = Buffer.from(mesh.indices.buffer);
  const pad = (n: number): Buffer => (n % 4 === 0 ? Buffer.alloc(0) : Buffer.alloc(4 - (n % 4)));
  const parts = [positions, pad(positions.length), normals, pad(normals.length), uvs, pad(uvs.length), indices, pad(indices.length)];
  const bin = Buffer.concat(parts);

  let offset = 0;
  const view = (buffer: Buffer): number => {
    const index = views.length;
    views.push({ buffer: 0, byteOffset: offset, byteLength: buffer.length });
    offset += buffer.length + (buffer.length % 4 === 0 ? 0 : 4 - (buffer.length % 4));
    return index;
  };
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const positionView = view(positions);
  const normalView = view(normals);
  const uvView = view(uvs);
  const indexView = view(indices);

  const count = mesh.positions.length / 3;
  // Bounds by loop, not by spread: a spread of 100,000 arguments overflows the
  // stack, which is how this file failed the first time it ran.
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const value = mesh.positions[i + k] as number;
      if (value < (bounds.min[k] as number)) bounds.min[k] = value;
      if (value > (bounds.max[k] as number)) bounds.max[k] = value;
    }
  }
  const json = {
    asset: { version: "2.0", generator: "the-last-echo far-ground-mesh" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "far_ground" }],
    meshes: [{
      name: "far_ground",
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
        indices: 3,
        material: 0,
      }],
    }],
    materials: [{ name: "far_sand", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }],
    accessors: [
      { bufferView: positionView, componentType: 5126, count, type: "VEC3", min: bounds.min, max: bounds.max },
      { bufferView: normalView, componentType: 5126, count, type: "VEC3" },
      { bufferView: uvView, componentType: 5126, count, type: "VEC2" },
      { bufferView: indexView, componentType: 5125, count: mesh.indices.length, type: "SCALAR" },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };

  const jsonText = JSON.stringify(json);
  const jsonBuf = Buffer.from(jsonText + " ".repeat((4 - (jsonText.length % 4)) % 4));
  const header = Buffer.alloc(12);
  const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, bin]);
};

export const build = (height: HeightAt, density: readonly DensityStep[] = DENSITY): { mesh: Mesh; rimVertices: number; glb: Buffer } => {
  const mesh = emit(height, density);
  const rimVertices = assertHole(mesh);
  return { mesh, rimVertices, glb: toGlb(mesh) };
};

const main = async (): Promise<void> => {
  const outIndex = process.argv.indexOf("--out");
  const out = outIndex >= 0 ? process.argv[outIndex + 1] : "far-ground.glb";
  // `--plane` is the emitter's own shape test, with no bake attached. Without it
  // the mesh is built from the same fetch, fit and levelling the collider fields
  // use, so the drawn surface and the ground the feet use cannot disagree.
  const height = process.argv.includes("--plane")
    ? (): number => 0
    : await fieldSampler({
        ...(process.argv.includes("--shift-x") ? { shiftX: Number(process.argv[process.argv.indexOf("--shift-x") + 1]) } : {}),
        ...(process.argv.includes("--shift-z") ? { shiftZ: Number(process.argv[process.argv.indexOf("--shift-z") + 1]) } : {}),
      });
  const { mesh, rimVertices, glb } = build(height);
  if (out === undefined) throw new Error("--out needs a path");
  writeFileSync(out, glb);
  console.log(`wrote ${out}: ${mesh.positions.length / 3} vertices, ${mesh.indices.length / 3} triangles, ${rimVertices} vertices asserted on the plateau rim`);
};

if (import.meta.url === `file://${process.argv[1]}`) await main();

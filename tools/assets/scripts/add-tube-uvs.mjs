// Give tube primitives the UVs they are missing.
//
// A primitive with no TEXCOORD_0 does not fail. It renders flat, and flat reads
// as a bad material, so the defect hides inside the material rather than in the
// mesh where it belongs. The tent's guy ropes and pegs are the case: 256 and 92
// triangles of POSITION-only geometry under a rope material that can never map
// onto them.
//
// The unwrap is the one the runtime's cord.ts already uses for the rope barriers
// and guy ropes it builds in code, so one material works on both: u runs once
// around the tube, v runs along it in lay-lengths.
//
//   node tools/assets/scripts/add-tube-uvs.mjs <file.glb> [more.glb ...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

/** One full turn of the strands, in metres. Must match cord.ts. */
const LAY_METRES = 0.085;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Vertex pairs (from-ring, to-ring) sharing an axis are one tube. */
function tubesFrom(positions) {
  const count = positions.length / 3;
  if (count % 2 !== 0) return null;
  const tubes = [];
  let current = null;
  for (let pair = 0; pair < count / 2; pair += 1) {
    const a = pair * 2;
    const b = a + 1;
    const ax = positions[b * 3] - positions[a * 3];
    const ay = positions[b * 3 + 1] - positions[a * 3 + 1];
    const az = positions[b * 3 + 2] - positions[a * 3 + 2];
    const len = Math.hypot(ax, ay, az);
    if (len < 1e-9) return null;
    const dir = [ax / len, ay / len, az / len];
    const same =
      current !== null &&
      Math.abs(dir[0] - current.dir[0]) < 1e-6 &&
      Math.abs(dir[1] - current.dir[1]) < 1e-6 &&
      Math.abs(dir[2] - current.dir[2]) < 1e-6;
    if (!same) {
      current = { dir, pairs: [] };
      tubes.push(current);
    }
    current.pairs.push({ a, b, len });
  }
  // A tube needs at least three sides to be a tube.
  if (tubes.some((t) => t.pairs.length < 3)) return null;
  return tubes;
}

/**
 * Fallback for a decimated tube: the pair structure is gone, so wrap around the
 * primitive's longest axis instead. On a four-triangle rope at distance that is
 * the same thing as the real unwrap; on anything with shape left it is not, and
 * the tube path above is used instead.
 */
function unwrapAboutLongestAxis(positions) {
  const count = positions.length / 3;
  if (count < 3) return null;
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k], positions[i * 3 + k]);
      max[k] = Math.max(max[k], positions[i * 3 + k]);
    }
  }
  const spans = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const ax = spans[0] >= spans[1] && spans[0] >= spans[2] ? 0 : spans[1] >= spans[2] ? 1 : 2;
  const u1 = (ax + 1) % 3;
  const u2 = (ax + 2) % 3;
  const centre = [(max[u1] + min[u1]) / 2, (max[u2] + min[u2]) / 2];
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const angle = Math.atan2(positions[i * 3 + u2] - centre[1], positions[i * 3 + u1] - centre[0]);
    uvs[i * 2] = (angle + Math.PI) / (Math.PI * 2);
    uvs[i * 2 + 1] = (positions[i * 3 + ax] - min[ax]) / LAY_METRES;
  }
  return uvs;
}

function unwrap(positions) {
  const tubes = tubesFrom(positions);
  if (tubes === null) return unwrapAboutLongestAxis(positions);
  const uvs = new Float32Array((positions.length / 3) * 2);
  let travelled = 0;
  for (const tube of tubes) {
    const sides = tube.pairs.length;
    for (let s = 0; s < sides; s += 1) {
      const { a, b, len } = tube.pairs[s];
      const u = s / sides;
      uvs[a * 2] = u;
      uvs[a * 2 + 1] = travelled / LAY_METRES;
      uvs[b * 2] = u;
      uvs[b * 2 + 1] = (travelled + len) / LAY_METRES;
    }
    travelled += tube.pairs[0].len;
  }
  return uvs;
}

let fixed = 0;
for (const path of process.argv.slice(2)) {
  const doc = await io.read(path);
  let touched = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getAttribute('TEXCOORD_0') !== null) continue;
      const positions = prim.getAttribute('POSITION')?.getArray();
      if (positions === undefined) continue;
      const uvs = unwrap(positions);
      if (uvs === null) {
        console.log(`  skip ${path} [${mesh.getName()}] ${positions.length / 3} verts: not a tube`);
        continue;
      }
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs));
      touched += 1;
      fixed += 1;
    }
  }
  if (touched > 0) {
    await io.write(path, doc);
    console.log(`  ${path}: ${touched} primitive(s) given UVs`);
  } else {
    console.log(`  ${path}: nothing to do`);
  }
}
console.log(`${fixed} primitive(s) fixed`);

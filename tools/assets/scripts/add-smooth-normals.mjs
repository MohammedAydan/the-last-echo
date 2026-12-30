// Give a scan-derived prop smooth vertex normals.
//
// finalize-scan.mjs dropped the NORMAL attribute along with the capture's normal
// map, on the assumption that the engine computes its own. The engine does, but
// it fills them flat, and a woven basket is exactly the surface where that reads.
// The geometry is final here, so the normals are computed from it: area-weighted
// face normals accumulated per vertex, which smooths a curved surface and leaves
// a hard edge hard wherever the vertices are split.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const [inPath, outPath] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inPath);
const root = doc.getRoot();

let written = 0;
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    if (!pos) continue;
    const count = pos.getCount();
    const p = pos.getArray();
    const idx = prim.getIndices()?.getArray();
    const acc = new Float64Array(count * 3);
    const tri = (a, b, c) => {
      const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
      const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2];
      const cx = p[c * 3], cy = p[c * 3 + 1], cz = p[c * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      // Un-normalised cross product: its length is twice the triangle's area,
      // which is what weights each face's contribution.
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const i of [a, b, c]) {
        acc[i * 3] += nx; acc[i * 3 + 1] += ny; acc[i * 3 + 2] += nz;
      }
    };
    if (idx) {
      for (let i = 0; i + 2 < idx.length; i += 3) tri(idx[i], idx[i + 1], idx[i + 2]);
    } else {
      for (let i = 0; i + 2 < count; i += 3) tri(i, i + 1, i + 2);
    }
    const out = new Float32Array(count * 3);
    // A vertex touched only by degenerate triangles accumulates nothing, and a
    // zero normal shades black. Coincident vertices are common in a decimated
    // scan, so the fallback is the normal of another vertex at the same
    // position, and only then straight up.
    const byPosition = new Map();
    for (let i = 0; i < count; i += 1) {
      const x = acc[i * 3], y = acc[i * 3 + 1], z = acc[i * 3 + 2];
      const len = Math.hypot(x, y, z);
      if (len < 1e-9) continue;
      out[i * 3] = x / len; out[i * 3 + 1] = y / len; out[i * 3 + 2] = z / len;
      const key = `${Math.round(p[i * 3] * 1e4)}:${Math.round(p[i * 3 + 1] * 1e4)}:${Math.round(p[i * 3 + 2] * 1e4)}`;
      if (!byPosition.has(key)) byPosition.set(key, [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]]);
    }
    let filled = 0;
    for (let i = 0; i < count; i += 1) {
      if (out[i * 3] !== 0 || out[i * 3 + 1] !== 0 || out[i * 3 + 2] !== 0) continue;
      const key = `${Math.round(p[i * 3] * 1e4)}:${Math.round(p[i * 3 + 1] * 1e4)}:${Math.round(p[i * 3 + 2] * 1e4)}`;
      const borrowed = byPosition.get(key);
      if (borrowed) {
        out[i * 3] = borrowed[0]; out[i * 3 + 1] = borrowed[1]; out[i * 3 + 2] = borrowed[2];
      } else {
        out[i * 3 + 1] = 1;
      }
      filled += 1;
    }
    if (filled > 0) console.log(`${mesh.getName()}: ${filled} vertex normal(s) filled from a coincident vertex or straight up`);
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(out).setBuffer(pos.getBuffer()));
    written += 1;
  }
}
await io.write(outPath ?? inPath, doc);
console.log(`${outPath ?? inPath}: smooth normals written for ${written} primitive(s)`);

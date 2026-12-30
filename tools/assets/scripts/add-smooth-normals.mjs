// Give a scan-derived prop normals, without welding its two sides together.
//
// finalize-scan.mjs drops the NORMAL attribute along with the capture's normal
// map, on the assumption that the engine computes its own. The engine does, flat.
//
// The obvious repair - accumulate every incident face at a vertex and normalise -
// is wrong for these two assets, and the render says so: a woven basket is a thin
// shell, its inner and outer surfaces share vertices after decimation, and their
// contributions cancel. The accumulated normal comes out near zero or pointing
// the wrong way, and 39 percent of the basket's faces ended up lit from behind.
//
// So the faces at each vertex are clustered by which side of the surface they are
// on - the sign of the face normal against the accumulated one - and the vertex
// is split once per cluster. The outer surface smooths into the outer surface,
// the inner into the inner, and the edge between them stays hard because it is
// now two vertices rather than one.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const [inPath, outPath] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inPath);
const root = doc.getRoot();

const normalise = (x, y, z) => {
  const length = Math.hypot(x, y, z);
  return length < 1e-9 ? null : [x / length, y / length, z / length];
};

for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const position = prim.getAttribute('POSITION');
    const indices = prim.getIndices();
    if (!position || !indices) continue;
    const positions = position.getArray();
    const vertexCount = position.getCount();
    const index = Array.from(indices.getArray());
    const faceCount = Math.floor(index.length / 3);

    // Face normals, un-normalised so their length weights them by area.
    const faceNormal = new Float64Array(faceCount * 3);
    for (let f = 0; f < faceCount; f += 1) {
      const a = index[f * 3], b = index[f * 3 + 1], c = index[f * 3 + 2];
      const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
      const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
      faceNormal[f * 3] = uy * vz - uz * vy;
      faceNormal[f * 3 + 1] = uz * vx - ux * vz;
      faceNormal[f * 3 + 2] = ux * vy - uy * vx;
    }

    // One accumulated normal per vertex, to decide which side each face is on.
    const sum = new Float64Array(vertexCount * 3);
    for (let f = 0; f < faceCount; f += 1) {
      for (let e = 0; e < 3; e += 1) {
        const v = index[f * 3 + e];
        sum[v * 3] += faceNormal[f * 3];
        sum[v * 3 + 1] += faceNormal[f * 3 + 1];
        sum[v * 3 + 2] += faceNormal[f * 3 + 2];
      }
    }

    // Split each vertex once per side: corner -> new vertex.
    const cornerVertex = new Int32Array(faceCount * 3).fill(-1);
    const outPositions = [];
    const outUvs = [];
    const outNormals = [];
    const uvs = prim.getAttribute('TEXCOORD_0')?.getArray();
    const slot = new Map();
    let next = 0;
    for (let f = 0; f < faceCount; f += 1) {
      for (let e = 0; e < 3; e += 1) {
        const v = index[f * 3 + e];
        const dot = sum[v * 3] * faceNormal[f * 3] + sum[v * 3 + 1] * faceNormal[f * 3 + 1] + sum[v * 3 + 2] * faceNormal[f * 3 + 2];
        const side = dot < 0 ? 1 : 0;
        const key = `${v}:${side}`;
        let target = slot.get(key);
        if (target === undefined) {
          target = next;
          next += 1;
          slot.set(key, target);
          outPositions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
          if (uvs) outUvs.push(uvs[v * 2], uvs[v * 2 + 1]);
          outNormals.push(0, 0, 0);
        }
        cornerVertex[f * 3 + e] = target;
      }
    }

    // Accumulate again, now per split vertex, so each side smooths on its own.
    for (let f = 0; f < faceCount; f += 1) {
      for (let e = 0; e < 3; e += 1) {
        const t = cornerVertex[f * 3 + e];
        outNormals[t * 3] += faceNormal[f * 3];
        outNormals[t * 3 + 1] += faceNormal[f * 3 + 1];
        outNormals[t * 3 + 2] += faceNormal[f * 3 + 2];
      }
    }
    let degenerate = 0;
    for (let i = 0; i < next; i += 1) {
      const n = normalise(outNormals[i * 3], outNormals[i * 3 + 1], outNormals[i * 3 + 2]);
      if (n === null) {
        outNormals[i * 3] = 0; outNormals[i * 3 + 1] = 1; outNormals[i * 3 + 2] = 0;
        degenerate += 1;
      } else {
        outNormals[i * 3] = n[0]; outNormals[i * 3 + 1] = n[1]; outNormals[i * 3 + 2] = n[2];
      }
    }

    position.setArray(new Float32Array(outPositions));
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(outNormals)).setBuffer(position.getBuffer()));
    if (uvs) prim.getAttribute('TEXCOORD_0').setArray(new Float32Array(outUvs));
    indices.setArray(Uint32Array.from(cornerVertex));
    console.log(`${mesh.getName()}: ${vertexCount} vertices split to ${next} (${degenerate} degenerate), ${faceCount} faces`);
  }
}
await io.write(outPath ?? inPath, doc);

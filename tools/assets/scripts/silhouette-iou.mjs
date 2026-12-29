// Silhouette overlap between prop variants: the check for "are these actually
// different bags, or the same bag four times".
//
//   node tools/assets/scripts/silhouette-iou.mjs <a.glb> <b.glb> [...]
//
// Each mesh is projected along four view directions, sampled on its triangles
// and rasterised to a 128 x 128 mask, then every pair is compared by IoU. The
// pair's score is its worst view, because one view is enough to spot the copy.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const files = process.argv.slice(2);
const GRID = 128;

// view bases: [right, up, forward] - we drop the forward axis
const VIEWS = {
  front: [[1, 0, 0], [0, 1, 0]],
  side: [[0, 0, 1], [0, 1, 0]],
  top: [[1, 0, 0], [0, 0, 1]],
  threeQuarter: [[0.7071, 0, -0.7071], [0, 1, 0]],
};

const masks = [];
for (const file of files) {
  const doc = await io.read(file);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const P = prim.getAttribute("POSITION").getArray();
  const I = prim.getIndices().getArray();
  const perView = {};
  for (const [name, [R, U]] of Object.entries(VIEWS)) {
    const pts = [];
    for (let i = 0; i < I.length; i += 3) {
      const v = [0, 1, 2].map((k) => {
        const o = I[i + k] * 3;
        return [P[o], P[o + 1], P[o + 2]];
      });
      // 15 barycentric samples per triangle is plenty at this grid size
      for (let a = 0; a <= 4; a += 1) {
        for (let b = 0; b <= 4 - a; b += 1) {
          const wa = a / 4, wb = b / 4, wc = 1 - wa - wb;
          const x = wa * v[0][0] + wb * v[1][0] + wc * v[2][0];
          const y = wa * v[0][1] + wb * v[1][1] + wc * v[2][1];
          const z = wa * v[0][2] + wb * v[1][2] + wc * v[2][2];
          pts.push([x * R[0] + y * R[1] + z * R[2], x * U[0] + y * U[1] + z * U[2]]);
        }
      }
    }
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const [a, b] of pts) {
      minA = Math.min(minA, a); maxA = Math.max(maxA, a);
      minB = Math.min(minB, b); maxB = Math.max(maxB, b);
    }
    const span = Math.max(maxA - minA, maxB - minB) || 1;
    const mask = new Uint8Array(GRID * GRID);
    for (const [a, b] of pts) {
      const gx = Math.min(GRID - 1, Math.max(0, Math.floor(((a - minA) / span) * (GRID - 1))));
      const gy = Math.min(GRID - 1, Math.max(0, Math.floor(((b - minB) / span) * (GRID - 1))));
      mask[gy * GRID + gx] = 1;
    }
    perView[name] = mask;
  }
  masks.push({ file, perView });
}

const iou = (m1, m2) => {
  let inter = 0, uni = 0;
  for (let i = 0; i < m1.length; i += 1) {
    const a = m1[i], b = m2[i];
    if (a && b) inter += 1;
    if (a || b) uni += 1;
  }
  return uni === 0 ? 1 : inter / uni;
};

let worst = 0;
for (let i = 0; i < masks.length; i += 1) {
  for (let j = i + 1; j < masks.length; j += 1) {
    const views = {};
    for (const name of Object.keys(VIEWS)) views[name] = Number(iou(masks[i].perView[name], masks[j].perView[name]).toFixed(3));
    const max = Math.max(...Object.values(views));
    worst = Math.max(worst, max);
    const a = masks[i].file.split("/").pop(), b = masks[j].file.split("/").pop();
    console.log(`${a} vs ${b}: worst ${max.toFixed(3)}  (${Object.entries(views).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  }
}
console.log(`\nworst pair overall: ${worst.toFixed(3)} ${worst <= 0.8 ? "PASS (<= 0.80)" : "FAIL (> 0.80)"}`);

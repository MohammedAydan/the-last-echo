// Red then green for the gate, on shapes whose answer is known.
//
// The box cases need nothing but node. The depth case needs meshoptimizer, which
// the repo already depends on: it is the only way to make a proxy that keeps its
// outline and loses its surface.
import { compare } from "./proxy-gate.mjs";
import { camera as structureCamera, heapLike, weld } from "./meshes.mjs";
import { simplifyTo } from "./simplify.mjs";

/** Axis-aligned box centred at `centre`, `grid` subdivisions per edge. */
function box(centre, size, grid = 1, pull = null) {
  const [cx, cy, cz] = centre;
  const [w, h, d] = size;
  const positions = [];
  const indices = [];
  const faces = [
    { o: [-w / 2, -h / 2, d / 2], u: [w, 0, 0], v: [0, h, 0] },
    { o: [w / 2, -h / 2, -d / 2], u: [-w, 0, 0], v: [0, h, 0] },
    { o: [w / 2, -h / 2, d / 2], u: [0, 0, -d], v: [0, h, 0] },
    { o: [-w / 2, -h / 2, -d / 2], u: [0, 0, d], v: [0, h, 0] },
    { o: [-w / 2, h / 2, d / 2], u: [w, 0, 0], v: [0, 0, -d] },
    { o: [-w / 2, -h / 2, -d / 2], u: [w, 0, 0], v: [0, 0, d] }
  ];
  for (const f of faces) {
    const base = positions.length / 3;
    for (let j = 0; j <= grid; j++) {
      for (let i = 0; i <= grid; i++) {
        const a = i / grid;
        const b = j / grid;
        let x = f.o[0] + f.u[0] * a + f.v[0] * b;
        let y = f.o[1] + f.u[1] * a + f.v[1] * b;
        let z = f.o[2] + f.u[2] * a + f.v[2] * b;
        if (pull !== null && y > h / 2 - 1e-6) {
          // Lower the top face by `pull` metres: the silhouette's top edge moves
          // by exactly that much, which is the deviation being tested.
          y -= pull;
        }
        positions.push(x + cx, y + cy, z + cz);
      }
    }
    for (let j = 0; j < grid; j++) {
      for (let i = 0; i < grid; i++) {
        const p00 = base + j * (grid + 1) + i;
        indices.push(p00, p00 + 1, p00 + grid + 2, p00, p00 + grid + 2, p00 + grid + 1);
      }
    }
  }
  return { positions, indices };
}

const camera = (distance) => ({
  eye: [0, 1.3, -distance],
  target: [0, 1.3, 0],
  fovDeg: 68,
  width: 1600,
  height: 900,
  near: 0.05,
  far: 4200
});

const TENT = [3, 2.6, 3];
const centre = [0, 1.3, 0];
const near = box(centre, TENT, 20); // 4800 triangles
const same = box(centre, TENT, 1); // 12 triangles, identical silhouette

const show = (label, r) => {
  console.log(
    `${label}\n   near ${r.nearTriangles} tris / proxy ${r.proxyTriangles} tris | ` +
      `near ${r.nearPixels} px (perimeter ${r.perimeterPixels}), diff ${r.xorPixels} px = ${r.fringe}x perimeter, ` +
      `${r.thicknessPx} px thick | depth p99.9 ${r.depthPxP999} px | ${r.ok ? "PASS" : "FAIL"}` +
      (r.failures.length ? `\n   -> ${r.failures.join("; ")}` : "")
  );
};

console.log("== green: a 12-triangle proxy of a 4800-triangle box, same shape ==");
show("33 m", compare(near, same, camera(33)));

console.log("\n== green: the top edge 5 cm low, at its switch distance ==");
const low5 = box(centre, TENT, 1, 0.05);
show("33 m (deviation 5 cm)", compare(near, low5, camera(33)));

console.log("\n== the law the switch distance comes from: deviation x 667 / distance = pixels ==");
for (const d of [10, 20, 33, 66, 132]) {
  const r = compare(near, low5, camera(d));
  console.log(
    `   ${String(d).padStart(3)} m: law says ${(0.05 * 667 / d).toFixed(2)} px of deviation; measured ${r.thicknessPx} px thick, ${r.fringe}x perimeter, depth ${r.depthPxP999} px -> ${r.ok ? "PASS" : "FAIL"}`
  );
}

console.log("\n== red: a proxy 10% too small ==");
show("33 m", compare(near, box(centre, [2.7, 2.34, 2.7], 1), camera(33)));

console.log("\n== red: a proxy that keeps the height but halves the depth ==");
show("33 m", compare(near, box([0, 1.3, 0.75], [3, 2.6, 1.5], 1), camera(33)));

console.log("\n== red: the depth gate, on a proxy whose silhouette survives ==");
// The case that made the depth criterion necessary. A heap simplified to 640
// triangles keeps its outline to within a pixel and moves its surface far
// enough that a silhouette-only gate would ship it.
const heapNear = weld(heapLike());
const heapProxy = await simplifyTo(heapNear, 640);
const heapReport = compare(heapNear, heapProxy, structureCamera(25));
show("heap, 640 tris, 25 m", heapReport);
console.log(
  `   silhouette: ${heapReport.thicknessPx} px thick, ${heapReport.fringe}x perimeter ` +
    `(${heapReport.thicknessPx <= 2 && heapReport.fringe <= 1.5 ? "passes" : "fails"}) | ` +
    `depth: ${heapReport.depthPxP999} px at p99.9 (${heapReport.depthPxP999 <= 1 ? "passes" : "fails"})`
);

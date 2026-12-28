// A pile of sandbags, for judging whether four variants read as one repeated
// object or as a heap of sacks.
//
//   node tools/assets/scripts/build-sandbag-stack.mjs <out.glb> <bag1.glb> <bag2.glb> ...
//
// The bags are placed the way a wall foot goes down: two side by side, one
// bridging them, one on top.
import { NodeIO } from "@gltf-transform/core";
import { mergeDocuments } from "@gltf-transform/functions";

const [outPath, ...inputs] = process.argv.slice(2);
const io = new NodeIO();

const { Document } = await import("@gltf-transform/core");
const doc = new Document();
doc.createBuffer();
const scene = doc.createScene("scene");

// Bottom row sits on the ground, the next bag bridges the pair, the last caps it.
const PLACEMENTS = [
  { x: -0.17, y: 0.072, z: -0.02, yaw: 0.10, roll: 0.00, scale: 1.0 },
  { x: 0.17, y: 0.070, z: 0.09, yaw: 0.62, roll: -0.05, scale: 0.98 },
  { x: 0.00, y: 0.168, z: 0.02, yaw: -0.28, roll: 0.07, scale: 1.0 },
  { x: 0.03, y: 0.258, z: -0.01, yaw: 0.95, roll: -0.06, scale: 0.96 },
];

for (let i = 0; i < inputs.length; i += 1) {
  const part = await io.read(inputs[i]);
  await mergeDocuments(doc, part);
}
const nodes = doc.getRoot().listNodes().filter((n) => n.getMesh());
for (let i = 0; i < nodes.length; i += 1) {
  const p = PLACEMENTS[i % PLACEMENTS.length];
  const node = nodes[i];
  node.setTranslation([p.x, p.y, p.z]);
  // yaw about the world up, then roll about the bag's own long axis
  const qy = [0, Math.sin(p.yaw / 2), 0, Math.cos(p.yaw / 2)];
  const qr = [Math.sin(p.roll / 2), 0, 0, Math.cos(p.roll / 2)];
  const [ax, ay, az, aw] = qy;
  const [bx, by, bz, bw] = qr;
  node.setRotation([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]);
  node.setScale([p.scale, p.scale, p.scale]);
}
for (const extra of doc.getRoot().listScenes().slice(1)) extra.dispose();
const root = doc.getRoot().listScenes()[0];
if (root.listChildren().length === 0) for (const n of nodes) root.addChild(n);
// a GLB holds one buffer; the merge brought one per input
const keep = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
for (const acc of doc.getRoot().listAccessors()) acc.setBuffer(keep);
for (const b of doc.getRoot().listBuffers()) if (b !== keep) b.dispose();
await io.write(outPath, doc);
const tris = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
console.log(`wrote ${outPath}: ${nodes.length} bags, ${tris} triangles`);

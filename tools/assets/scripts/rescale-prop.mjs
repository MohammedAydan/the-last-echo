// Re-fit a prop to a documented real-world size. Wraps the whole assembly in one
// parent node carrying a per-axis scale and the shift that puts the base on
// y = 0, so every part - a crate's lid and latch, a generator's dial - scales
// together and no matrix maths has to touch the parts themselves.
//
//   node tools/assets/scripts/rescale-prop.mjs <in.glb> <out.glb> <x> <y> <z>
import { NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";

const [inP, outP, tx, ty, tz] = process.argv.slice(2);
const target = [Number(tx), Number(ty), Number(tz)];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inP);
const root = doc.getRoot();
const scene = root.listScenes()[0];
const b = getBounds(scene);
const before = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
const fit = [0, 1, 2].map((k) => target[k] / before[k]);
const origin = [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2];
const wrapper = doc
  .createNode("real_size")
  .setScale(fit)
  .setTranslation([-origin[0] * fit[0], -origin[1] * fit[1], -origin[2] * fit[2]]);
for (const child of scene.listChildren()) wrapper.addChild(child);
scene.addChild(wrapper);
await doc.transform(prune());
await io.write(outP, doc);
const after = getBounds(scene);
console.log(
  `${outP}: ${before.map((v) => v.toFixed(3)).join(" x ")} -> ` +
    `${[after.max[0] - after.min[0], after.max[1] - after.min[1], after.max[2] - after.min[2]].map((v) => v.toFixed(3)).join(" x ")} m, ` +
    `base y=${after.min[1].toFixed(3)}`,
);

// Gives the shipped sandbag variants the cues that make a bag read as a bag and
// not as a cushion: a seam groove along the sewn edge, a crown that sags where
// the fill settled, and a lean that is not perfectly symmetric.
//
// It operates on the shipped GLB rather than on the scan it came from, because
// the scan is not in the repository: build-sack-variants.mjs needs an input that
// was never committed, so the shipped file is the only copy of this shape. That
// makes this the reproducible step and the scan a lost source, recorded here
// rather than discovered again later.
//
//   node tools/assets/scripts/reshape-sandbag.mjs <in.glb> <out.glb> <variant>
import { NodeIO } from "@gltf-transform/core";

const [inPath, outPath, variant = "inflated"] = process.argv.slice(2);

// How far the crown dips as a fraction of the bag's height, how deep the seam
// groove cuts, and how far the fill leans to one side. A field sandbag is
// filled until it holds its shape, so the sag is shallow; the seam is a fold,
// not a cut.
const CUES = {
  inflated: { sag: 0.06, seam: 0.05, lean: 0.02 },
  compressed: { sag: 0.10, seam: 0.06, lean: -0.03 },
  slumped: { sag: 0.13, seam: 0.07, lean: 0.05 },
  flat: { sag: 0.16, seam: 0.08, lean: 0.01 },
};
const C = CUES[variant] ?? CUES.inflated;

const io = new NodeIO();
const doc = await io.read(inPath);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute("POSITION");
const a = pos.getArray();
const n = pos.getCount();

let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < n; i += 1) {
  minX = Math.min(minX, a[i * 3]); maxX = Math.max(maxX, a[i * 3]);
  minY = Math.min(minY, a[i * 3 + 1]); maxY = Math.max(maxY, a[i * 3 + 1]);
  minZ = Math.min(minZ, a[i * 3 + 2]); maxZ = Math.max(maxZ, a[i * 3 + 2]);
}
const L = maxX - minX || 1;
const Hh = maxY - minY || 1;
const halfZ = (maxZ - minZ) / 2 || 1;
const cx = (minX + maxX) / 2;
const cz = (minZ + maxZ) / 2;
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

for (let i = 0; i < n; i += 1) {
  const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
  const u = (x - (cx - L / 2)) / L;
  const v = (z - (cz - halfZ)) / (2 * halfZ);
  const top = smooth((y - minY) / Hh);

  const mid = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
  a[i * 3 + 1] = y - C.sag * Hh * mid * top;

  const seam = Math.exp(-((v - 0.5) ** 2) / 0.012);
  a[i * 3 + 1] -= C.seam * Hh * seam * top;

  a[i * 3 + 2] = z + C.lean * halfZ * mid * top;
}

pos.setArray(a);
await io.write(outPath, doc);
console.log(`${inPath} -> ${outPath} (${variant})`);

// Packs a baked albedo + normal into a 1 m quad GLB, the same shape buildMaterialGlb
// produces, for maps that do not come from a provider: the hieroglyph relief baked
// off a Sketchfab scan is the first one.
//
//   node tools/assets/scripts/bake-material-glb.mjs <albedo> <normal> <out.glb> [rotateDeg] [offsetU] [offsetV]
import { Document, NodeIO } from "@gltf-transform/core";
import sharp from "sharp";

const [albedoPath, normalPath, outPath, rotateArg = "0", offUArg = "0", offVArg = "0"] = process.argv.slice(2);
const rotate = (+rotateArg * Math.PI) / 180;
const offU = +offUArg, offV = +offVArg;

const encode = async (path, size) =>
  sharp(path).resize(size, size, { fit: "fill" }).jpeg({ quality: 92 }).toBuffer();

const albedo = await encode(albedoPath, 2048);
const normal = await encode(normalPath, 2048);
// Flat ORM: fully open AO, dry stone roughness, no metal.
const orm = await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 255, g: 216, b: 0 } } }).png().toBuffer();

const doc = new Document();
const buffer = doc.createBuffer();
// Quad with UVs rotated about the centre and shifted, so three variants do not
// tile identically.
const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
const uv = [];
for (const [u, v] of corners) {
  const cu = u - 0.5, cv = v - 0.5;
  uv.push(0.5 + cu * Math.cos(rotate) - cv * Math.sin(rotate) + offU, 0.5 + cu * Math.sin(rotate) + cv * Math.cos(rotate) + offV);
}
const texture = (name, bytes, mime) => doc.createTexture(name).setImage(new Uint8Array(bytes)).setMimeType(mime);
const material = doc.createMaterial("relief_hiero_wall")
  .setBaseColorTexture(texture("albedo", albedo, "image/jpeg"))
  .setNormalTexture(texture("normal", normal, "image/jpeg"))
  .setMetallicRoughnessTexture(texture("orm", orm, "image/png"))
  .setRoughnessFactor(1)
  .setMetallicFactor(1);
const primitive = doc.createPrimitive()
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array([-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5])).setBuffer(buffer))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])).setBuffer(buffer))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(uv)).setBuffer(buffer))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array([0, 1, 2, 0, 2, 3])).setBuffer(buffer))
  .setMaterial(material);
doc.createScene("scene").addChild(doc.createNode("quad").setMesh(doc.createMesh("quad").addPrimitive(primitive)));
await new NodeIO().write(outPath, doc);
console.log("wrote", outPath);

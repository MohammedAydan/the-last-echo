// Give a tent the canvas relief it has never had, without touching its geometry.
//
// The tent GLBs carry the canvas albedo and nothing else, so the largest cloth
// surfaces in the frame shade as a flat colour. The library material they were
// cut from, `assets/runtime/materials/fabric_canvas.glb`, has carried a normal
// map the whole time; it simply never travelled with the prop.
//
// Two things happen here, both on the map side only:
//
//   1. The albedo is embedded twice in every tent file - two identical images,
//      the canvas's and the lining's - and the same bytes again in the safari.
//      Both materials are pointed at one image, so the file stops carrying the
//      same photograph twice.
//   2. The library's normal map is resized to the albedo's own grid and bound on
//      both cloth materials, one image shared between them.
//
// The normal map is resized to the albedo's resolution rather than the
// library's 1024: the tent's albedo is the library base at 512 (256 on L1, 128
// on L2), and a normal map at a different resolution would describe a weave the
// colour does not have.
//
//   node tools/assets/scripts/dress-tent-maps.mjs <material.glb> <tent.glb>...
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune } from "@gltf-transform/functions";
import sharp from "sharp";
import { statSync } from "node:fs";

const CLOTH = ["mat.fabric.canvas_01", "mat.fabric.canvas_lining"];

const [materialPath, ...tentPaths] = process.argv.slice(2);
if (materialPath === undefined || tentPaths.length === 0) {
  console.error("usage: dress-tent-maps.mjs <material.glb> <tent.glb>...");
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

// The library's normal map, in the library's own image order: base, normal, ORM.
const library = await io.read(materialPath);
const libraryMaterial = library.getRoot().listMaterials().find((m) => m.getName() === CLOTH[0]);
const libraryNormal = libraryMaterial?.getNormalTexture();
if (libraryNormal === null || libraryNormal === undefined) {
  console.error(`${materialPath}: ${CLOTH[0]} has no normal map to carry`);
  process.exit(1);
}

for (const path of tentPaths) {
  const doc = await io.read(path);
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const materials = root.listMaterials().filter((m) => CLOTH.includes(m.getName()));
  if (materials.length === 0) {
    console.error(`${path}: no cloth material, nothing to dress`);
    process.exit(1);
  }

  // The albedo grid the normal map has to match: the canvas material's own
  // base colour, which is the resolution every cloth material in the file uses.
  const albedo = materials[0].getBaseColorTexture();
  const size = albedo === null ? 512 : albedo.getSize()[0];
  const normalBytes = await sharp(Buffer.from(libraryNormal.getImage()))
    .resize(size, size, { fit: "fill" })
    .jpeg({ quality: 92 })
    .toBuffer();
  const normalTexture = doc
    .createTexture(`${path.replace(/^.*\//, "").replace(/\.glb$/, "")}_canvas_normal`)
    .setMimeType("image/jpeg")
    .setImage(new Uint8Array(normalBytes));

  for (const material of materials) {
    material.setNormalTexture(normalTexture);
    material.setNormalScale(1);
  }

  // One image per file: both cloth materials already share the same photograph,
  // and the normal map above is already one texture, so dedup folds the two
  // albedo images into one and prune drops what is left unreferenced.
  //
  // `keepAttributes` is load-bearing. Prune's default is to drop a vertex
  // attribute no material reads, and the pole and the rope carry UVs with no
  // texture to spend them on: the first run of this script silently deleted
  // TEXCOORD_0 from both, which is the one thing the guy ropes were asked for.
  await doc.transform(dedup(), prune({ keepAttributes: true }));
  void buffer;

  await io.write(path, doc);
  const images = root.listTextures().map((t) => t.getSize().join("x"));
  console.log(
    `${path}: ${materials.length} cloth materials dressed at ${size}x${size}, ` +
      `${root.listTextures().length} textures (${images.join(", ")}), ${(statSync(path).size / 1024).toFixed(0)} KB`
  );
}

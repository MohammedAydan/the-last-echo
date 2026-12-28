// Final pass on a scan-derived prop: one base-colour texture at 512, no normal
// map from the capture (it reads as a light/dark patch on every triangle), the
// scan's normals dropped so the engine computes its own, and a named material.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';

const [inPath, outPath, materialName] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inPath);
const root = doc.getRoot();
const mat = root.listMaterials()[0];
const base = mat.getBaseColorTexture();
if (base) {
  const img = await sharp(Buffer.from(base.getImage())).resize(512, 512, { fit: 'fill' }).jpeg({ quality: 82 }).toBuffer();
  const tex = doc.createTexture('basecolor').setMimeType('image/jpeg').setImage(new Uint8Array(img));
  mat.setBaseColorTexture(tex);
}
mat.setNormalTexture(null);
if (materialName) mat.setName(materialName);
for (const m of root.listMaterials()) if (m !== mat) m.dispose();
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) p.setAttribute('NORMAL', null);
await doc.transform(prune());
await io.write(outPath, doc);
console.log(`${outPath}: 1 texture at 512, material ${mat.getName()}`);

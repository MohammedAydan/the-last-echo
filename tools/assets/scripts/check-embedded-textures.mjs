// Does a runtime GLB actually carry its images? A GLB whose materials point at
// textures but whose buffer has no images renders untextured, which reads as a
// black prop in the level.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const roots = process.argv.slice(2);
const rows = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (extname(p) === '.glb') rows.push(p);
  }
}
for (const r of roots) walk(r);
let missing = 0;
for (const path of rows) {
  let doc;
  try { doc = await io.read(path); } catch (e) { console.log(`UNREADABLE ${path}: ${e.message}`); continue; }
  const root = doc.getRoot();
  const textures = root.listTextures();
  const imageBytes = textures.reduce((n, t) => n + (t.getImage()?.byteLength ?? 0), 0);
  const wantsTexture = root.listMaterials().some((m) => m.getBaseColorTexture());
  const untextured = wantsTexture && textures.length === 0;
  const big = imageBytes > 0 && imageBytes < 4096;
  if (untextured || big) {
    missing += 1;
    console.log(`${untextured ? 'NO-IMAGES' : 'TINY-IMAGE'} ${path} textures=${textures.length} bytes=${imageBytes} materials=${root.listMaterials().map((m) => m.getName()).join(',')}`);
  }
}
console.log(`${rows.length} glb(s) scanned, ${missing} suspicious`);

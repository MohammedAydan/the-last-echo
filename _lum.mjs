import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const files = process.argv.slice(2);
for (const f of files) {
  const d = await io.read(f);
  const root = d.getRoot();
  const m = root.listMaterials()[0];
  const t = m?.getBaseColorTexture();
  let lum = 'no-tex', dims = '';
  if (t) {
    const { data, info } = await sharp(Buffer.from(t.getImage())).resize(64,64,{fit:'fill'}).raw().toBuffer({resolveWithObject:true});
    let s = 0; const ch = info.channels;
    for (let i = 0; i < data.length; i += ch) s += 0.2126*data[i] + 0.7152*data[i+1] + 0.0722*data[i+2];
    lum = (s / (data.length/ch)).toFixed(1);
    dims = `${info.width}x${info.height}`;
  }
  const factor = m?.getBaseColorFactor?.()?.map(v=>v.toFixed(2)).join(',') ?? '';
  console.log(f.split('/').pop().padEnd(28), 'lum', String(lum).padStart(6), dims.padEnd(10), 'factor', factor, 'rough', m?.getRoughnessFactor?.()?.toFixed?.(2), 'metal', m?.getMetallicFactor?.()?.toFixed?.(2), 'unlit', !!m?.getExtension('KHR_materials_unlit'));
}

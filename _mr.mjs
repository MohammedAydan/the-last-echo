import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const d = await io.read(f); const root = d.getRoot();
  const m = root.listMaterials()[0];
  const mr = m.getMetallicRoughnessTexture();
  const nrm = m.getNormalTexture();
  const occ = m.getOcclusionTexture();
  let metalMean = 'n/a';
  if (mr) {
    const { data, info } = await sharp(Buffer.from(mr.getImage())).resize(32,32,{fit:'fill'}).raw().toBuffer({resolveWithObject:true});
    let s=0, n=0; const ch=info.channels;
    for (let i=0;i<data.length;i+=ch){ s+=data[i+2]; n++; }  // blue = metal
    metalMean=(s/n).toFixed(1);
  }
  console.log(f.split('/').pop().padEnd(26), 'MR', mr?`yes(${m.getMetallicFactor().toFixed(2)}) metalch ${metalMean}`:'NONE', '| N', nrm?'yes':'no', '| AO', occ?'yes':'no');
}

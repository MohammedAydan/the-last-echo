import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const matDoc = await io.read('assets/runtime/materials/fabric_canvas.glb');
const mMat = matDoc.getRoot().listMaterials()[0];
const mTex = mMat.getBaseColorTexture();
console.log('canvas mat:', mMat.getName(), 'tex', mTex && mTex.getMimeType(), mTex && mTex.getSize());
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
const prim = root.listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION');
const P = pos.getArray();
let minY=1e9,maxY=-1e9; for(let i=1;i<P.length;i+=3){ if(P[i]<minY)minY=P[i]; if(P[i]>maxY)maxY=P[i]; }
const H = maxY-minY;
const n = pos.getCount();
const uv = new Float32Array(n*2);
const REP_U = 4, REP_V = 2;
for (let i=0;i<n;i++){
  const x=P[i*3], y=P[i*3+1], z=P[i*3+2];
  const a = Math.atan2(z, x);
  uv[i*2] = ((a + Math.PI) / (2*Math.PI)) * REP_U;
  uv[i*2+1] = ((y - minY) / H) * REP_V;
}
const buffer = root.listBuffers()[0];
prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv).setBuffer(buffer));
const c0 = prim.getAttribute('COLOR_0'); if (c0) prim.setAttribute('COLOR_0', null);
const mat = root.listMaterials()[0];
const tex = doc.createTexture('canvas').setMimeType(mTex.getMimeType()).setImage(mTex.getImage());
mat.setBaseColorTexture(tex).setBaseColorFactor([1,1,1,1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(true);
await doc.transform(prune());
await io.write(process.argv[3], doc);
console.log('wrote', process.argv[3], 'tris', prim.getIndices().getCount()/3);

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const matDoc = await io.read(process.env.MATERIAL_GLB || 'assets/runtime/materials/fabric_canvas.glb');
const mMat = matDoc.getRoot().listMaterials()[0];
const mTex = mMat.getBaseColorTexture();
console.log('canvas mat:', mMat.getName(), 'tex', mTex && mTex.getMimeType(), mTex && mTex.getSize());
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
const prims = root.listMeshes()[0].listPrimitives();
const P = [];
let minY=1e9, maxY=-1e9;
for (const pr of prims) { const a = pr.getAttribute('POSITION').getArray(); P.push(a);
  for (let i=1;i<a.length;i+=3){ if(a[i]<minY)minY=a[i]; if(a[i]>maxY)maxY=a[i]; } }

const H = maxY-minY || 1;
const REP_U = Number(process.env.REP_U || 4), REP_V = Number(process.env.REP_V || 2);
const buffer = root.listBuffers()[0];
for (let pi = 0; pi < prims.length; pi += 1) {
  const pr = prims[pi], A = P[pi];
  const n = pr.getAttribute('POSITION').getCount();
  const uv = new Float32Array(n*2);
  for (let i=0;i<n;i++){
    const x=A[i*3], y=A[i*3+1], z=A[i*3+2];
    const a = Math.atan2(z, x);
    uv[i*2] = ((a + Math.PI) / (2*Math.PI)) * REP_U;
    uv[i*2+1] = ((y - minY) / H) * REP_V;
  }
  pr.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv).setBuffer(buffer));
  const c0 = pr.getAttribute('COLOR_0'); if (c0) pr.setAttribute('COLOR_0', null);
}
for (const m of root.listMaterials()) { if (m !== root.listMaterials()[0]) m.dispose(); }
const mat = root.listMaterials()[0];
const tex = doc.createTexture('canvas').setMimeType(mTex.getMimeType()).setImage(mTex.getImage());
mat.setBaseColorTexture(tex).setBaseColorFactor([1,1,1,1]).setRoughnessFactor(Number(process.env.ROUGH || 0.95)).setMetallicFactor(Number(process.env.METAL || 0)).setDoubleSided(true);
// carry the library material's normal map too: a rusty bucket and a coil of rope
// read by their relief, not only their colour
const mNormal = mMat.getNormalTexture();
if (mNormal && !process.env.NO_NORMAL) mat.setNormalTexture(doc.createTexture('normal').setMimeType(mNormal.getMimeType()).setImage(mNormal.getImage()));
await doc.transform(prune());
await io.write(process.argv[3], doc);
console.log('wrote', process.argv[3], 'prims', prims.length);

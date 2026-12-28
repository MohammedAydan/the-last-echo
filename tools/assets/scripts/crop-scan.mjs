import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
const prim = root.listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION').getArray();
const I = prim.getIndices().getArray();
let maxY=-1e9, maxR=0;
for(let i=0;i<P.length;i+=3){ maxY=Math.max(maxY,P[i+1]); maxR=Math.max(maxR,Math.hypot(P[i],P[i+2])); }
const keep=[];
let dropped=0;
for(let t=0;t<I.length;t+=3){
  const a=I[t]*3,b=I[t+1]*3,c=I[t+2]*3;
  const cy=(P[a+1]+P[b+1]+P[c+1])/3;
  const cx=(P[a]+P[b]+P[c])/3, cz=(P[a+2]+P[b+2]+P[c+2])/3;
  const r=Math.hypot(cx,cz);
  const tall = cy > maxY*0.12;
  const wide = r > maxR*0.72;
  if (!tall || wide) { dropped++; continue; }
  keep.push(I[t],I[t+1],I[t+2]);
}
prim.getIndices().setArray(new Uint32Array(keep));
console.log('maxY',maxY.toFixed(2),'maxR',maxR.toFixed(2),'kept tris',keep.length/3,'dropped',dropped);
await doc.transform(prune());
await io.write(process.argv[3], doc);

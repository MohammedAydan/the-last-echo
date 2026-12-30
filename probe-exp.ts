import { readFileSync } from "node:fs";
const raw = new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr"));
// minimal parse: header then pixels (RLE)
let cursor = 0;
const readLine = () => { let s=""; while (cursor<raw.length) { const c = raw[cursor]!; cursor++; if (c===0x0a) break; s += String.fromCharCode(c); } return s; };
readLine(); for(;;){ const l = readLine(); if (!l.length) break; }
const res = readLine().trim().split(/\s+/); const height = Number(res[1]), width = Number(res[3]);
const exps = new Map<number, number>();
const scan = new Uint8Array(width*4);
for (let y=0;y<height;y++){
  const newRle = width>=8 && raw[cursor]===2 && raw[cursor+1]===2 && (((raw[cursor+2]!<<8)|raw[cursor+3]!)===width);
  if (newRle) { cursor+=4; for (let ch=0;ch<4;ch++){ let x=0; while(x<width){ const n=raw[cursor++]!; if (n>128){ const v=raw[cursor++]!; for(let i=0;i<n-128;i++) scan[(x++)*4+ch]=v; } else { for(let i=0;i<n;i++) scan[(x++)*4+ch]=raw[cursor++]!; } } } }
  for (let x=0;x<width;x++){ const e = scan[x*4+3]!; exps.set(e, (exps.get(e)??0)+1); }
}
const sorted = [...exps.entries()].sort((a,b)=>b[0]-a[0]).slice(0,8);
console.log("width", width, "height", height);
console.log("highest exponents:", sorted.map(([e,n])=>`${e}x${n}`).join(" "));
console.log("texels with exp 255:", exps.get(255) ?? 0, "of", width*height);

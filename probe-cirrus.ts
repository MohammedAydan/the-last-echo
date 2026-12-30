import { readFileSync } from "node:fs";
import { compressSkyHighlights, compositeCirrus, gradeSky, parseRadiance } from "./packages/game-runtime/src/visuals/atmosphere.js";
const img = parseRadiance(new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr")));
const W = img.width, H = img.height;
const enc = (v: number) => { if (v <= 0) return 0; let e = 136; while (v >= 2 ** (e - 135)) e++; while (v < 2 ** (e - 136) && e > 1) e--; return e; };
const bytes = new Uint8Array(W * H * 4);
for (let p = 0; p < W * H; p++) {
  const i = p*3, r = img.data[i]!, g = img.data[i+1]!, b = img.data[i+2]!;
  const e = enc(Math.max(r,g,b)); const sc = e ? 2**(e-136) : 0;
  bytes[p*4] = sc ? Math.min(255, Math.round(r/sc-0.5)) : 0;
  bytes[p*4+1] = sc ? Math.min(255, Math.round(g/sc-0.5)) : 0;
  bytes[p*4+2] = sc ? Math.min(255, Math.round(b/sc-0.5)) : 0;
  bytes[p*4+3] = e;
}
const folded = compressSkyHighlights(bytes, W, H);
const az = 14*Math.PI/180, el = 22*Math.PI/180;
const dir = [Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)];
const graded = gradeSky(folded.bytes, W, H, { direction: dir });
const c = compositeCirrus(graded.bytes, W, H);
let clip = 0; for (let i=0;i<c.bytes.length;i+=4) if (Math.max(c.bytes[i]!,c.bytes[i+1]!,c.bytes[i+2]!)>=255) clip++;
console.log(`structure x${(c.detailAfter/c.detailBefore).toFixed(2)}  steps ${(100*c.stepsBefore).toFixed(2)}% -> ${(100*c.stepsAfter).toFixed(2)}%  clipped ${clip}`);

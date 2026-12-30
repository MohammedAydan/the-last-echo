import { readFileSync } from "node:fs";
import { compressSkyHighlights, parseRadiance } from "./packages/game-runtime/src/visuals/atmosphere.js";
const img = parseRadiance(new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr")));
// encode the whole file to RGBE bytes the way preExposedSky would with no shift,
// then fold, and read the horizon band's mean back in linear radiance.
const enc = (v: number) => { if (v <= 0) return { m: 0, e: 0 }; let e = 128; while (v >= 2 ** (e - 127)) e++; const sc = 2 ** (e - 128); return { m: Math.min(255, Math.round(v / sc * 256 - 0.5)), e }; };
const bytes = new Uint8Array(img.width * img.height * 4);
for (let p = 0; p < img.width * img.height; p++) {
  const i = p * 3;
  const r = img.data[i]!, g = img.data[i+1]!, b = img.data[i+2]!;
  const mx = Math.max(r, g, b);
  if (mx <= 0) { continue; }
  let e = 128; while (mx >= 2 ** (e - 127)) e++;
  const sc = 2 ** (e - 128);
  bytes[p*4] = Math.min(255, Math.round(r / sc * 256 - 0.5));
  bytes[p*4+1] = Math.min(255, Math.round(g / sc * 256 - 0.5));
  bytes[p*4+2] = Math.min(255, Math.round(b / sc * 256 - 0.5));
  bytes[p*4+3] = e;
}
const folded = compressSkyHighlights(bytes, img.width, img.height);
const dec = (o: number) => [folded.bytes[o]! / 255, folded.bytes[o+1]! / 255, folded.bytes[o+2]! / 255];
let sum = [0,0,0], n = 0;
for (let y = Math.round(0.5*img.height)-4; y <= Math.round(0.5*img.height)+4; y++) for (let x=0;x<img.width;x++){ const v = dec((y*img.width+x)*4); sum[0]+=v[0]!; sum[1]+=v[1]!; sum[2]+=v[2]!; n++; }
const mean = sum.map(v=>v/n) as [number,number,number];
const lum = (c: readonly number[]) => 0.2126*c[0]! + 0.7152*c[1]! + 0.0722*c[2]!;
console.log("peakBefore", folded.peakBefore.toFixed(2), "peakAfter", folded.peakAfter.toFixed(2), "aboveOne", folded.aboveOne);
console.log("folded horizon mean", mean.map(v=>v.toFixed(3)).join(" "), "luma", lum(mean).toFixed(3));
console.log("raw horizon mean luma 2.311 -> fog/drawn ratio", (2.311 / lum(mean)).toFixed(2));
for (const d of [40,150,300,600,1200,1800,4200]) { const h = 1 - Math.exp(-(-Math.log(0.96)/40) * d); console.log(`haze at ${d} m: ${(h*100).toFixed(0)}%`); }

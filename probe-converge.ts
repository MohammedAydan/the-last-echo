import { readFileSync } from "node:fs";
import { compressSkyHighlights, gradeSky, parseRadiance, sampleHorizon } from "./packages/game-runtime/src/visuals/atmosphere.js";
const raw = new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr"));
const img = parseRadiance(raw);
const horizon = sampleHorizon(img, { sunAzimuthDeg: 14 });
const lum = (c: readonly [number, number, number]) => 0.2126*c[0] + 0.7152*c[1] + 0.0722*c[2];
console.log("file horizon mean", horizon.mean.map(v=>v.toFixed(3)).join(" "), "luma", lum(horizon.mean).toFixed(3));
console.log("sunward", horizon.sunward.map(v=>v.toFixed(2)).join(" "), "antisun", horizon.antisun.map(v=>v.toFixed(2)).join(" "));
// the same path boot.ts takes: find max exponent, shift, pre-expose, fold, grade
let maxExponent = 0;
for (let i = 3; i < raw.length; i += 4) { const e = raw[i]!; if (e > maxExponent) maxExponent = e; }
const shift = Math.max(0, maxExponent - 139);
const exposure = 2 ** shift;
console.log("maxExponent", maxExponent, "shift", shift, "exposure", exposure);
// re-encode at the shifted exponent, then fold, then grade, as boot.ts does
const enc = (v: number) => { if (v <= 0) return 0; let e = 136; while (v >= 2 ** (e - 135)) e++; while (v < 2 ** (e - 136) && e > 1) e--; return e; };
const bytes = new Uint8Array(img.width * img.height * 4);
for (let p = 0; p < img.width * img.height; p++) {
  const i = p*3, r = img.data[i]!, g = img.data[i+1]!, b = img.data[i+2]!;
  const e = enc(Math.max(r,g,b)); const sc = e ? 2**(e-136) : 0;
  bytes[p*4] = sc ? Math.min(255, Math.round(r/sc-0.5)) : 0;
  bytes[p*4+1] = sc ? Math.min(255, Math.round(g/sc-0.5)) : 0;
  bytes[p*4+2] = sc ? Math.min(255, Math.round(b/sc-0.5)) : 0;
  bytes[p*4+3] = Math.max(0, e - shift);
}
const folded = compressSkyHighlights(bytes, img.width, img.height);
const az = 14*Math.PI/180, el = 22*Math.PI/180;
const dir = [Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)];
const graded = gradeSky(folded.bytes, img.width, img.height, { direction: dir });
// linear value at the horizon row, straight up
const y = Math.round(0.5*img.height);
const rowMean = (buf: Uint8Array, yy: number) => { let r=0,g=0,b=0,n=0; for (let x=0;x<img.width;x++){ const o=(yy*img.width+x)*4; r+=buf[o]!/255; g+=buf[o+1]!/255; b+=buf[o+2]!/255; n++; } return [r/n,g/n,b/n] as [number,number,number]; };
const drawn = rowMean(graded.bytes, y).map(v => v * exposure) as unknown as [number,number,number];
console.log("drawn sky at horizon (linear, after exposure)", drawn.map(v=>v.toFixed(3)).join(" "), "luma", lum(drawn).toFixed(3));
const fog = horizon.mean;
console.log("fog colour (linear, unscaled)", fog.map(v=>v.toFixed(3)).join(" "), "luma", lum(fog).toFixed(3));
console.log("fog / drawn ratio", (lum(fog)/lum(drawn)).toFixed(2));

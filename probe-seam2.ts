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
const lum = (buf: Uint8Array, x: number, y: number) => 0.2126*buf[(y*W+x)*4]!/255 + 0.7152*buf[(y*W+x)*4+1]!/255 + 0.0722*buf[(y*W+x)*4+2]!/255;
const wrapStats = (name: string, buf: Uint8Array) => {
  let wrap = 0, interior = 0, n = 0, worst = 0;
  for (let y = 0; y < H * 0.5; y++) {
    const w = Math.abs(lum(buf, W-1, y) - lum(buf, 0, y));
    const i2 = Math.abs(lum(buf, W/2-1, y) - lum(buf, W/2, y));
    wrap += w; interior += i2; n++; worst = Math.max(worst, w);
  }
  console.log(`${name.padEnd(22)} wrap ${(wrap/n).toFixed(5)}  interior ${(interior/n).toFixed(5)}  worst wrap ${worst.toFixed(4)}`);
};
const folded = compressSkyHighlights(bytes, W, H);
wrapStats("folded", folded.bytes);
const az = 14*Math.PI/180, el = 22*Math.PI/180;
const dir = [Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)];
const graded = gradeSky(folded.bytes, W, H, { direction: dir });
wrapStats("graded", graded.bytes);
const cirrus = compositeCirrus(graded.bytes, W, H);
wrapStats("graded+cirrus", cirrus.bytes);

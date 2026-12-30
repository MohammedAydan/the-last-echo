import { readFileSync } from "node:fs";
import { compressSkyHighlights, compositeCirrus, gradeSky, parseRadiance } from "./packages/game-runtime/src/visuals/atmosphere.js";
const img = parseRadiance(new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr")));
const W = img.width, H = img.height;
const at = (x: number, y: number) => { const i = (y * W + x) * 3; return [img.data[i]!, img.data[i+1]!, img.data[i+2]!] as [number,number,number]; };
const lum = (c: [number,number,number]) => 0.2126*c[0] + 0.7152*c[1] + 0.0722*c[2];
console.log("size", W, H);
// The wrap column is where u=0 meets u=1. Compare the step across the wrap with
// the step between two ordinary interior columns at the same rows.
let wrapStep = 0, interiorStep = 0, rows = 0;
for (let y = 0; y < H * 0.5; y++) {
  const a = lum(at(W - 1, y)), b = lum(at(0, y));
  const c = lum(at(W/2 - 1, y)), d = lum(at(W/2, y));
  wrapStep += Math.abs(a - b); interiorStep += Math.abs(c - d); rows++;
}
console.log("mean |step| across the wrap column:", (wrapStep/rows).toFixed(5));
console.log("mean |step| between two interior columns:", (interiorStep/rows).toFixed(5));
for (const y of [10, 50, 100, 200]) {
  const a = at(W-1,y), b = at(0,y);
  console.log(`row ${y}: last col ${a.map(v=>v.toFixed(3)).join(",")}  first col ${b.map(v=>v.toFixed(3)).join(",")}`);
}

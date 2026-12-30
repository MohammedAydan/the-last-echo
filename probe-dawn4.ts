import { readFileSync } from "node:fs";
import { compressSkyHighlights, compositeCirrus, gradeSky, parseRadiance } from "./packages/game-runtime/src/visuals/atmosphere.js";
const img = parseRadiance(new Uint8Array(readFileSync("assets/runtime/env/sky/dawn_desert_01_groundclamp.hdr")));
const enc = (v: number) => { if (v <= 0) return 0; let e = 136; while (v >= 2 ** (e - 135)) e++; while (v < 2 ** (e - 136) && e > 1) e--; return e; };
const bytes = new Uint8Array(img.width * img.height * 4);
for (let p = 0; p < img.width * img.height; p++) {
  const i = p*3, r = img.data[i]!, g = img.data[i+1]!, b = img.data[i+2]!;
  const e = enc(Math.max(r,g,b)); const sc = e ? 2**(e-136) : 0;
  bytes[p*4] = sc ? Math.min(255, Math.round(r/sc-0.5)) : 0;
  bytes[p*4+1] = sc ? Math.min(255, Math.round(g/sc-0.5)) : 0;
  bytes[p*4+2] = sc ? Math.min(255, Math.round(b/sc-0.5)) : 0;
  bytes[p*4+3] = e;
}
const folded = compressSkyHighlights(bytes, img.width, img.height);
const az = 14*Math.PI/180, el = 22*Math.PI/180;
const dir = [Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)];
const region = (buf: Uint8Array, fromDeg: number, toDeg: number) => {
  let hx=0,hy=0,sat=0,lum=0,n=0;
  for (let y=0;y<img.height;y++) { const ed=(0.5-(y+0.5)/img.height)*180; if (ed<fromDeg||ed>toDeg) continue;
    for (let x=0;x<img.width;x+=2) { const o=(y*img.width+x)*4; const r=buf[o]!/255,g=buf[o+1]!/255,b=buf[o+2]!/255;
      const mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=0.2126*r+0.7152*g+0.0722*b,d=mx-mn; let h=0;
      if(d>1e-6){ if(mx===r)h=((g-b)/d)%6; else if(mx===g)h=(b-r)/d+2; else h=(r-g)/d+4; h*=60; if(h<0)h+=360; }
      const s=mx>0?d/mx:0; hx+=Math.cos(h*Math.PI/180)*s; hy+=Math.sin(h*Math.PI/180)*s; sat+=s; lum+=l; n++; } }
  return { hue:((Math.atan2(hy/n,hx/n)*180/Math.PI)+360)%360, sat:sat/n, luma:lum/n };
};
const variants: [string, Record<string, number>][] = [
  ["w2.6 peak26 upper1", { warmBalance: 2.6, upperBlue: 1 }],
  ["w2.6 peak26 upper.6", { warmBalance: 2.6, upperBlue: 0.6 }],
  ["w3.2 peak29 upper.6", { warmBalance: 3.2, upperBlue: 0.6 }],
];
for (const [name, opts] of variants) {
  const g = gradeSky(folded.bytes, img.width, img.height, { direction: dir, ...opts });
  const c = compositeCirrus(g.bytes, img.width, img.height);
  let clipped = 0;
  for (let i = 0; i < c.bytes.length; i += 4) { if (Math.max(c.bytes[i]!, c.bytes[i+1]!, c.bytes[i+2]!) >= 255) clipped++; }
  const vis = region(c.bytes, 0, 30), vis45 = region(c.bytes, 0, 45), hz = region(c.bytes, 0, 1.5), top = region(c.bytes, 55, 90), mid = region(c.bytes, 8, 20);
  console.log(`${name.padEnd(20)} vis0-30 ${vis.hue.toFixed(0).padStart(3)}/${vis.sat.toFixed(3)}/luma ${vis.luma.toFixed(3)} | vis0-45 ${vis45.hue.toFixed(0)}/${vis45.sat.toFixed(3)} | hz ${hz.hue.toFixed(0)}/${hz.sat.toFixed(3)} | mid ${mid.hue.toFixed(0)}/${mid.sat.toFixed(2)} | top ${top.hue.toFixed(0)}/${top.sat.toFixed(2)} | steps ${(100*c.stepsAfter).toFixed(2)}% | clip ${clipped}`);
}

import sharp from "sharp";
const on = await sharp(process.argv[2]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const off = await sharp(process.argv[3]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = on.info.width, H = on.info.height;
const L = (d,i) => 0.2126*d[i] + 0.7152*d[i+1] + 0.0722*d[i+2];
let grey=0, greySky=0, greySun=0, warm=0, warmSky=0, n=0, gSum=0, gSun=0;
for (let y=Math.floor(H*0.40); y<H; y++) for (let x=0; x<Math.min(W,940); x++) {
  const i=(y*W+x)*3;
  const r=on.data[i], g=on.data[i+1], b=on.data[i+2];
  const mx=Math.max(r,g,b), mn=Math.min(r,g,b);
  const s = mx===0?0:(mx-mn)/mx;
  const d = L(on.data,i)-L(off.data,i);
  n++;
  if (s < 0.15) { grey++; gSum+=L(on.data,i); if (d<3) greySky++; else { greySun++; gSun+=d; } }
  else if (s > 0.35) { warm++; if (d<3) warmSky++; }
}
console.log(JSON.stringify({ groundPixels:n,
  greyFrac:+(grey/n).toFixed(4), greyMeanLum:+(gSum/grey).toFixed(1),
  greySkyOnlyFrac:+(greySky/grey).toFixed(3), greySunlitFrac:+(greySun/grey).toFixed(3),
  greyMeanSunContribution:+(gSun/Math.max(1,greySun)).toFixed(1),
  warmFrac:+(warm/n).toFixed(4), warmSkyOnlyFrac:+(warmSky/warm).toFixed(3) }));

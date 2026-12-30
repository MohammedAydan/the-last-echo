import sharp from "sharp";
const on = await sharp(process.argv[2]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const off = await sharp(process.argv[3]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = on.info.width;
const L = (d,i) => 0.2126*d[i] + 0.7152*d[i+1] + 0.0722*d[i+2];
const box = (name, x0, x1, y0, y1) => {
  let n=0, sky=0, sun=0, sSum=0, uSum=0, satS=0, satU=0;
  for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) {
    const i=(y*W+x)*3;
    const a=L(on.data,i), b=L(off.data,i);
    const d=a-b; n++;
    const mx=Math.max(on.data[i],on.data[i+1],on.data[i+2]), mn=Math.min(on.data[i],on.data[i+1],on.data[i+2]);
    const s = mx===0?0:(mx-mn)/mx;
    if (d<3) { sky++; sSum+=b; satS+=s; } else { sun++; uSum+=a; satU+=s; }
  }
  return { name, n, skyOnlyFrac:+(sky/n).toFixed(3), skyOnlyMean:+(sSum/sky).toFixed(1), skyOnlySat:+(satS/sky).toFixed(3),
           sunlitMean:+(uSum/sun).toFixed(1), sunlitSat:+(satU/sun).toFixed(3) };
};
console.log(JSON.stringify([
  box("pit interior (wall + floor)", 430, 900, 440, 640),
  box("sunlit sand foreground", 60, 400, 560, 700),
  box("camp apron mid", 700, 940, 330, 430),
  box("pit floor strip", 470, 880, 500, 600)
], null, 1));

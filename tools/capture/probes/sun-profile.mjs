import sharp from "sharp";
const p = process.argv[2];
const { data, info } = await sharp(p).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const lum = (x,y) => { const i=(y*W+x)*3; return 0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2]; };
let best=-1, bx=0, by=0;
for (let y=0; y<Math.floor(H*0.55); y++) for (let x=0; x<Math.min(W,900); x++) { const l=lum(x,y); if (l>best){best=l;bx=x;by=y;} }
const rings=[0,1,2,3,4,6,8,10,12,16,20,26,32,40,50,64,80,100,130,160];
const prof=[];
for (let r=0; r<rings.length-1; r++) {
  let s=0,c=0;
  for (let y=Math.max(0,by-rings[r+1]); y<Math.min(H,by+rings[r+1]); y++)
    for (let x=Math.max(0,bx-rings[r+1]); x<Math.min(W,bx+rings[r+1]); x++) {
      const d=Math.hypot(x-bx,y-by);
      if (d>=rings[r] && d<rings[r+1]) { s+=lum(x,y); c++; }
    }
  prof.push({ r: rings[r]+"-"+rings[r+1], mean: c? +(s/c).toFixed(1):null });
}
let white=0, tot=0;
for (let y=0;y<H;y++) for (let x=0;x<Math.min(W,900);x++) { if (lum(x,y)>=250) white++; tot++; }
console.log(JSON.stringify({ peak:{x:bx,y:by,lum:+best.toFixed(1)}, whiteFracInSky:+ (white/tot).toFixed(5), profile:prof }));

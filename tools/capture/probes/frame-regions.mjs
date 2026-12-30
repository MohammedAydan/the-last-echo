import sharp from "sharp";
const run = async (p) => {
  const { data, info } = await sharp(p).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const stat = (y0, y1) => { let w = 0, c = 0, s = 0, sum = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
      const i = (y*W + x)*3, r = data[i], g = data[i+1], b = data[i+2];
      const l = 0.2126*r+0.7152*g+0.0722*b; sum += l; if (l >= 250) w++; c++;
      const mx = Math.max(r,g,b), mn = Math.min(r,g,b); s += mx === 0 ? 0 : (mx-mn)/mx;
    }
    return { mean: +(sum/c).toFixed(1), whiteFrac: +(w/c).toFixed(3), sat: +(s/c).toFixed(3) };
  };
  return { file: p.split("/").pop(), sky: stat(0, Math.floor(H*0.40)), ground: stat(Math.floor(H*0.40), H) };
};
for (const f of process.argv.slice(2)) console.log(JSON.stringify(await run(f)));

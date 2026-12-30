import sharp from "sharp";
const on = await sharp(process.argv[2]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const off = await sharp(process.argv[3]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = on.info.width, H = on.info.height;
const L = (d,i) => 0.2126*d[i] + 0.7152*d[i+1] + 0.0722*d[i+2];
const rows = { ground: [Math.floor(H*0.40), H], sky: [0, Math.floor(H*0.40)] };
const out = {};
for (const [name, [y0, y1]] of Object.entries(rows)) {
  let skyOnly = 0, sunlit = 0, n = 0;
  let skySum = 0, sunSum = 0, skyOn = 0, sunOn = 0;
  const hist = new Array(10).fill(0);
  for (let y = y0; y < y1; y++) for (let x = 0; x < Math.min(W, 940); x++) {
    const i = (y*W + x)*3;
    const a = L(on.data, i), b = L(off.data, i);
    const sun = a - b;                       // how much the directional lights add
    n++;
    if (sun < 3) { skyOnly++; skySum += b; skyOn += a; }
    else { sunlit++; sunSum += a; }
    const bucket = Math.min(9, Math.max(0, Math.floor(sun / 10)));
    hist[bucket]++;
  }
  out[name] = {
    pixels: n,
    skyOnlyFrac: +(skyOnly/n).toFixed(3),
    sunlitFrac: +(sunlit/n).toFixed(3),
    skyOnlyMeanLit: +(skySum/skyOnly).toFixed(1),
    skyOnlyMeanWithSun: +(skyOn/skyOnly).toFixed(1),
    sunlitMean: +(sunSum/sunlit).toFixed(1),
    sunContributionHistogram: hist.map(v => +(v/n).toFixed(3))
  };
}
console.log(JSON.stringify(out, null, 1));

import sharp from "sharp";
const run = async (p) => {
  const { data, info } = await sharp(p).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height; let sat = 0, sum = 0; const lum = new Float32Array(n);
  for (let i = 0, j = 0; i < data.length; i += 3, j++) {
    const r = data[i], g = data[i+1], b = data[i+2];
    const l = 0.2126*r + 0.7152*g + 0.0722*b; lum[j] = l; sum += l;
    const mx = Math.max(r,g,b), mn = Math.min(r,g,b); sat += mx === 0 ? 0 : (mx-mn)/mx;
  }
  const s = Float32Array.from(lum).sort(); const pct = q => s[Math.min(n-1, Math.floor(q*n))];
  let white = 0, black = 0; for (let k = 0; k < n; k++) { if (s[k] >= 250) white++; if (s[k] <= 5) black++; }
  return { file: p.split("/").pop(), mean: +(sum/n).toFixed(1), p5: +pct(.05).toFixed(0), p25: +pct(.25).toFixed(0),
    median: +pct(.5).toFixed(0), p75: +pct(.75).toFixed(0), p95: +pct(.95).toFixed(0),
    clippedWhite: +(white/n).toFixed(4), nearBlack: +(black/n).toFixed(4), meanSat: +(sat/n).toFixed(3) };
};
for (const f of process.argv.slice(2)) {
  console.log(JSON.stringify(await run("/downloads/" + f)));
}

// Band luminance of a frame, as percentages of height so two frames of
// different sizes can be compared. Rec.709 luma on the PNG's own pixels.
import sharp from "sharp";
const files = process.argv.slice(2);
const bands = [
  ["sky 0-20%", 0.0, 0.20],
  ["horizon 20-35%", 0.20, 0.35],
  ["shaded-face 42-48%", 0.42, 0.48],
  ["mid 35-55%", 0.35, 0.55],
  ["near 55-80%", 0.55, 0.80],
  ["bottom 80-100%", 0.80, 1.0],
];
for (const file of files) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const out = [];
  for (const [name, from, to] of bands) {
    const y0 = Math.floor(height * from);
    const y1 = Math.max(y0 + 1, Math.floor(height * to));
    let sum = 0, n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * channels;
        sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        n++;
      }
    }
    out.push(`${name} ${(sum / n).toFixed(1)}`);
  }
  console.log(`${file.split("/").pop()}  ${width}x${height}\n  ${out.join("  |  ")}`);
}

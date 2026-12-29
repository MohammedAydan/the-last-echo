import { groundRelief } from "./packages/game-runtime/src/visuals/site.js";
const bounds = { x: 800, z: 120 };
const stats = (f: (x: number, z: number) => number, label: string) => {
  let n = 0, sum = 0, sum2 = 0, min = 1e9, max = -1e9, slope = 0;
  for (let x = -399; x <= 399; x += 2) {
    for (let z = -59; z <= 59; z += 2) {
      const h = f(x, z);
      n += 1; sum += h; sum2 += h * h;
      if (h < min) min = h; if (h > max) max = h;
      slope += Math.abs(f(x + 1, z) - h);
    }
  }
  const mean = sum / n;
  console.log(`${label}: mean ${mean.toFixed(4)} rms ${Math.sqrt(sum2 / n).toFixed(4)} min ${min.toFixed(3)} max ${max.toFixed(3)} mean|slope| ${(slope / n).toFixed(4)}`);
};
const sines = (x: number, z: number) => {
  const v = 0.18 * Math.sin(x * 0.95 + z * 1.15) + 0.10 * Math.sin(x * 1.45 - z * 0.85) + 0.06 * Math.sin(x * 2.4 + z * 1.9);
  const edge = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
  return edge < 6 ? v * Math.max(0, edge) / 6 : v;
};
stats(sines, "sines (main)");
stats((x, z) => groundRelief(x, z, [], bounds), "fbm (this branch)");

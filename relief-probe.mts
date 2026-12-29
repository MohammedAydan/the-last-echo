/**
 * The relief amplitude the code actually produces, sampled where a foundation
 * would sit rather than only as a global maximum.
 */
import { createRelief } from "./packages/terrain/src/relief.js";
import { createRipples, DEFAULT_RIPPLES } from "./packages/terrain/src/ripples.js";

const bounds = { x: 800, z: 120 };
const base = createRelief({ bounds });
const full = createRipples(base, { ...DEFAULT_RIPPLES, centre: [0, 0] });

const scan = (label: string, sample: (x: number, z: number) => number, region: { x0: number; x1: number; z0: number; z1: number; step: number }) => {
  let min = Infinity, max = -Infinity;
  for (let x = region.x0; x <= region.x1; x += region.step) {
    for (let z = region.z0; z <= region.z1; z += region.step) {
      const h = sample(x, z);
      min = Math.min(min, h);
      max = Math.max(max, h);
    }
  }
  console.log(`${label}: min ${min.toFixed(3)} max ${max.toFixed(3)} |peak| ${Math.max(Math.abs(min), Math.abs(max)).toFixed(3)} range ${(max - min).toFixed(3)}`);
};

scan("plateau, relief only      ", base, { x0: -400, x1: 400, z0: -60, z1: 60, step: 1 });
scan("plateau, relief + ripples ", full, { x0: -400, x1: 400, z0: -60, z1: 60, step: 0.25 });
scan("camp 30 m, relief + ripple", full, { x0: -30, x1: 30, z0: -30, z1: 30, step: 0.25 });
scan("camp 10 m, relief + ripple", full, { x0: -10, x1: 10, z0: -10, z1: 10, step: 0.25 });
scan("pit floor, relief only    ", base, { x0: -30, x1: 30, z0: -20, z1: 20, step: 1 });

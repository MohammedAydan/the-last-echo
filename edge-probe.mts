/**
 * The plateau's edge, read from the clipmap geometry rather than assumed, so a
 * seam camera can be aimed at a number instead of a guess.
 */
import { buildClipmap, clipmapStats, DEFAULT_CLIPMAP } from "./packages/terrain/src/index.js";
import { createRelief } from "./packages/terrain/src/relief.js";
import { createRipples, DEFAULT_RIPPLES } from "./packages/terrain/src/ripples.js";

const bounds = { x0: -400, x1: 400, z0: -60, z1: 60 };
const height = createRipples(createRelief({ bounds: { x: 800, z: 120 } }), { ...DEFAULT_RIPPLES, centre: [0, 0] });
const geometry = buildClipmap({ centre: [0, 0], bounds, height });
const stats = clipmapStats(geometry);

let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxAbsY = 0, edgeY = 0, edgeCount = 0;
for (const level of geometry) {
  for (let i = 0; i < level.positions.length; i += 3) {
    const x = level.positions[i] as number;
    const y = level.positions[i + 1] as number;
    const z = level.positions[i + 2] as number;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    if (Math.abs(x) > 0.01 && Math.abs(x) < 399.99) maxAbsY = Math.max(maxAbsY, Math.abs(y));
    if (Math.abs(x - bounds.x0) < 1e-6 || Math.abs(x - bounds.x1) < 1e-6 || Math.abs(z - bounds.z0) < 1e-6 || Math.abs(z - bounds.z1) < 1e-6) {
      edgeY = Math.max(edgeY, Math.abs(y)); edgeCount += 1;
    }
  }
}
console.log(JSON.stringify({
  stats,
  geometryBounds: { minX, maxX, minZ, maxZ },
  edgeVertices: edgeCount,
  maxEdgeHeight: edgeY,
  maxInteriorHeight: Number(maxAbsY.toFixed(3)),
  cells: geometry.map((l) => `${l.level}:${l.cell.toFixed(2)}m`),
}, null, 1));

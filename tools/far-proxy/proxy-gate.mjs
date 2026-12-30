// Screen-space silhouette gate for a far proxy.
//
// Rasterises the near mesh and the proxy from one camera into coverage masks,
// then reports how much of the near silhouette the proxy does not cover, how
// wide the worst disagreement is, and how far apart the two surfaces sit in
// pixels. A proxy that fails is named with the numbers that failed it.
//
// No dependencies: a scanline rasteriser is all this needs, and a gate that
// needs an engine to run is a gate that runs in one place.

const DEFAULT_FOV = 68; // degrees, vertical: the runtime camera's fov
const DEFAULT_NEAR = 0.05;
const DEFAULT_FAR = 4200;

function basis(camera) {
  const [ex, ey, ez] = camera.eye;
  const [tx, ty, tz] = camera.target;
  let f = [tx - ex, ty - ey, tz - ez];
  const fl = Math.hypot(...f) || 1;
  f = f.map((v) => v / fl);
  const up = camera.up ?? [0, 1, 0];
  let r = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
  const rl = Math.hypot(...r) || 1;
  r = r.map((v) => v / rl);
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { eye: [ex, ey, ez], f, r, u };
}

/** Projects a world point to screen x, y and view depth z. */
function project(b, camera, p) {
  const v = [p[0] - b.eye[0], p[1] - b.eye[1], p[2] - b.eye[2]];
  const z = v[0] * b.f[0] + v[1] * b.f[1] + v[2] * b.f[2];
  const x = v[0] * b.r[0] + v[1] * b.r[1] + v[2] * b.r[2];
  const y = v[0] * b.u[0] + v[1] * b.u[1] + v[2] * b.u[2];
  const tan = Math.tan(((camera.fovDeg ?? DEFAULT_FOV) * Math.PI) / 360);
  const aspect = camera.width / camera.height;
  const sx = ((x / z / (tan * aspect)) * camera.width) / 2 + camera.width / 2;
  const sy = (-(y / z / tan) * camera.height) / 2 + camera.height / 2;
  return [sx, sy, z];
}

/** Coverage mask and a perspective-correct depth buffer for one mesh. */
export function rasterize(mesh, camera) {
  const { width: W, height: H } = camera;
  const near = camera.near ?? DEFAULT_NEAR;
  const far = camera.far ?? DEFAULT_FAR;
  const b = basis(camera);
  const mask = new Uint8Array(W * H);
  const depth = new Float32Array(W * H).fill(Infinity);
  const pos = mesh.positions;
  const idx = mesh.indices;
  let drawn = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const p = [0, 1, 2].map((k) => {
      const i = idx[t + k];
      return project(b, camera, [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
    });
    if (p.some((q) => q[2] < near || q[2] > far)) continue;
    const [a, c, d] = p;
    const area = (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]);
    if (area === 0) continue;
    const minX = Math.max(0, Math.floor(Math.min(a[0], c[0], d[0])));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(a[0], c[0], d[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], c[1], d[1])));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(a[1], c[1], d[1])));
    const wa = 1 / a[2], wc = 1 / c[2], wd = 1 / d[2];
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((c[0] - px) * (d[1] - py) - (c[1] - py) * (d[0] - px)) / area;
        const w1 = ((d[0] - px) * (a[1] - py) - (d[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const w = w0 * wa + w1 * wc + w2 * wd;
        if (w <= 0) continue;
        const z = 1 / w;
        const i = y * W + x;
        if (z < depth[i]) {
          depth[i] = z;
          mask[i] = 1;
        }
      }
    }
    drawn += 1;
  }
  return { mask, depth, triangles: drawn };
}

/** Pixels of a mask that have at least one 4-neighbour outside it. */
function perimeter(mask, W, H) {
  let count = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (mask[y * W + x] !== 1) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === W - 1 ||
        y === H - 1 ||
        mask[y * W + x - 1] !== 1 ||
        mask[y * W + x + 1] !== 1 ||
        mask[(y - 1) * W + x] !== 1 ||
        mask[(y + 1) * W + x] !== 1
      ) {
        count += 1;
      }
    }
  }
  return count;
}

/** Erodes a mask by one pixel with an 8-neighbour kernel, and reports what survives. */
function erode8(mask, W, H) {
  const out = new Uint8Array(W * H);
  let surviving = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (mask[i] !== 1) continue;
      let all = true;
      for (let dy = -1; dy <= 1 && all; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (mask[(y + dy) * W + (x + dx)] !== 1) {
            all = false;
            break;
          }
        }
      }
      if (all) {
        out[i] = 1;
        surviving += 1;
      }
    }
  }
  return { mask: out, surviving };
}

/** Longest straight run of 1s, horizontally or vertically. */
function maxRun(mask, W, H) {
  let best = 0;
  for (let y = 0; y < H; y++) {
    let run = 0;
    for (let x = 0; x < W; x++) {
      run = mask[y * W + x] === 1 ? run + 1 : 0;
      if (run > best) best = run;
    }
  }
  for (let x = 0; x < W; x++) {
    let run = 0;
    for (let y = 0; y < H; y++) {
      run = mask[y * W + x] === 1 ? run + 1 : 0;
      if (run > best) best = run;
    }
  }
  return best;
}

/**
 * Compares a proxy against the near mesh from one camera.
 *
 * Three gates, and each one is a different failure:
 *   thicknessPx - the disagreement, eroded by a pixel, must be empty. Anything
 *                 that survives is a region more than 2 px thick: a shape that
 *                 moved, not a fringe that rounded.
 *   fringe      - disagreement pixels over the near silhouette's perimeter. A
 *                 perfect proxy disagrees by at most a one-pixel fringe along
 *                 its own outline, so this lands near or below 1. Scale-free,
 *                 which a percentage of coverage is not: a 20 px structure and
 *                 a 400 px one are held to the same rule.
 *   depthPx     - the 99.9th percentile surface distance, in pixels at that
 *                 depth, over interior pixels.
 */
export function compare(near, proxy, camera, options = {}) {
  const tol = {
    thicknessPx: options.thicknessPx ?? 2,
    fringe: options.fringe ?? 1.5,
    depthPx: options.depthPx ?? 1
  };
  const a = rasterize(near, camera);
  const b = rasterize(proxy, camera);
  const { width: W, height: H } = camera;
  const xor = new Uint8Array(W * H);
  let nearPixels = 0;
  let xorPixels = 0;
  const deltas = [];
  const tan = Math.tan(((camera.fovDeg ?? DEFAULT_FOV) * Math.PI) / 360);
  for (let i = 0; i < xor.length; i++) {
    const inNear = a.mask[i] === 1;
    const inProxy = b.mask[i] === 1;
    if (inNear) nearPixels += 1;
    if (inNear !== inProxy) {
      xor[i] = 1;
      xorPixels += 1;
    } else if (inNear) {
      // A silhouette-edge pixel is a grazing surface: one pixel there spans
      // metres of depth, so its delta is aliasing, not proxy error. The depth
      // gate reads interior pixels only.
      const x = i % W;
      const y = (i / W) | 0;
      let interior = x > 0 && y > 0 && x < W - 1 && y < H - 1;
      for (let dy = -1; dy <= 1 && interior; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = (y + dy) * W + (x + dx);
          if (a.mask[j] !== 1 || b.mask[j] !== 1) {
            interior = false;
            break;
          }
        }
      }
      if (!interior) continue;
      const delta = Math.abs(a.depth[i] - b.depth[i]);
      deltas.push((delta * (H / 2)) / (tan * a.depth[i]));
    }
  }
  const peri = perimeter(a.mask, W, H);
  const fringe = peri === 0 ? 0 : xorPixels / peri;
  // Thickness: how many erosion passes the disagreement survives. One pass
  // removes a one-pixel fringe, so a region that is 3 px thick leaves a line
  // after one pass and is gone after two.
  let passes = 0;
  let current = xor;
  for (;;) {
    const eroded = erode8(current, W, H);
    if (eroded.surviving === 0) break;
    passes += 1;
    current = eroded.mask;
    if (passes > 64) break;
  }
  const thickness = xorPixels === 0 ? 0 : 1 + 2 * passes;
  deltas.sort((p, q) => p - q);
  const p999 = deltas.length === 0 ? 0 : deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.999))];
  const maxDepthPx = deltas.length === 0 ? 0 : deltas[deltas.length - 1];
  const failures = [];
  if (thickness > tol.thicknessPx) {
    failures.push(
      `disagreement ${thickness} px thick (${xorPixels} px of it), tolerance ${tol.thicknessPx} px`
    );
  }
  if (fringe > tol.fringe) {
    failures.push(
      `disagreement is ${fringe.toFixed(2)}x the silhouette's ${peri} px perimeter, tolerance ${tol.fringe}x`
    );
  }
  if (p999 > tol.depthPx) {
    failures.push(
      `surfaces ${p999.toFixed(2)} px apart at the 99.9th percentile (worst interior pixel ${maxDepthPx.toFixed(2)} px), tolerance ${tol.depthPx} px`
    );
  }
  return {
    ok: failures.length === 0,
    nearTriangles: near.indices.length / 3,
    proxyTriangles: proxy.indices.length / 3,
    nearPixels,
    proxyPixels: b.mask.reduce((sum, v) => sum + v, 0),
    xorPixels,
    perimeterPixels: peri,
    fringe: Number(fringe.toFixed(3)),
    thicknessPx: thickness,
    depthPxP999: Number(p999.toFixed(3)),
    maxDepthPx: Number(maxDepthPx.toFixed(3)),
    failures,
    xor
  };
}

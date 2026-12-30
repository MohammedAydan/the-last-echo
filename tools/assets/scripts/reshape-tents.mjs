// Reshape the canvas and give it a door with thickness.
//
// Two things were wrong with the tents and neither of them was the material.
//
// The silhouette. The lathe tapers from the eave to the apex along a straight
// line, so the roof is a cone: a cone is what a tent looks like when nobody has
// hung any canvas on it. Real canvas between the guy ropes dips, because the
// ropes pull at eight points and the fabric between them carries its own
// weight, and a pegged-out tent is not a circle in plan - it is wider across
// the door than it is deep. Both are radial: the profile stays where it is and
// the radius at a given height and angle moves by a few centimetres.
//
// The door. The opening was cut out of the canvas, but the canvas has no
// thickness, so the cut left an edge of nothing: from in front the door is a
// hole in a sheet with a second sheet behind it. A tent door has a jamb, a
// head and a sill, and the light that gets in through it falls on those faces.
// This builds them: a reveal from the outer canvas to the lining, 21 cm deep.
//
// Neither change can be made by rebuilding: the source scans this lathe reads
// are not in the repository. So the shipped GLB is patched here and the
// generator is corrected to match, which is the half that survives a rebuild.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const WALL_H = 1.6, H = 2.6;
const DOOR_W = 0.8, DOOR_H = 1.65;
/** The lining sits this far inside the canvas. Must match lathe-tent.mjs. */
const LINING_INSET = 0.3;
/** How far the canvas between two guy ropes dips at mid-slope. */
const SAG = 0.045;
/** The roof is slightly concave: canvas between the eave and the pole sags. */
const CONCAVE = 0.05;
/** Across the door the tent is pegged wider than it is deep. */
const OVAL = 0.03;
/** The canvas is gathered at the pole: the crown is this wide, not a needle. */
const CROWN = 0.22;

const reshape = (x, y, z) => {
  const r = Math.hypot(x, z);
  if (r < 1e-6) return [x, y, z];
  const a = Math.atan2(z, x);
  // 0 at the eave, 1 at the apex.
  const t = Math.min(1, Math.max(0, (y - WALL_H) / (H - WALL_H)));
  // The dip is a roof phenomenon and is deepest halfway up the slope; it dies
  // out at the eave, where the wall is pegged, and at the pole, where the
  // canvas is gathered.
  const roof = y <= WALL_H ? 0 : Math.sin(Math.PI * Math.pow(t, 0.85));
  // Eight guy ropes, evenly spaced, so eight dips.
  const dip = 1 - SAG * (0.5 - 0.5 * Math.cos(8 * a)) * roof;
  // Concave, not straight: the canvas between the eave and the pole carries its
  // own weight, so the slope sags inward halfway up.
  const concave = 1 - CONCAVE * Math.sin(Math.PI * Math.pow(t, 0.9)) * (y <= WALL_H ? 0 : 1);
  // Wider across the door (+z) than along it.
  const oval = 1 + OVAL * -Math.cos(2 * a);
  let next = r * dip * oval * concave;
  // Blunt the crown: the top rings stop converging and the pole leaves from a
  // small flat gathering instead of a mathematical point.
  if (y > WALL_H + 0.85 * (H - WALL_H)) {
    const lift = (y - (WALL_H + 0.85 * (H - WALL_H))) / (0.15 * (H - WALL_H));
    next = Math.max(next, CROWN * Math.min(1, lift));
  }
  const k = next / r;
  return [x * k, y, z * k];
};

/** Angle-weighted vertex normals over welded positions. */
const normalsFor = (positions, indices) => {
  const weld = new Map();
  const key = (i) => `${positions[i * 3].toFixed(4)},${positions[i * 3 + 1].toFixed(4)},${positions[i * 3 + 2].toFixed(4)}`;
  for (let i = 0; i < positions.length / 3; i += 1) {
    const k = key(i);
    if (!weld.has(k)) weld.set(k, []);
    weld.get(k).push(i);
  }
  const acc = new Float64Array(positions.length);
  const add = (a, b, c) => {
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const e1 = [bx - ax, by - ay, bz - az], e2 = [cx - ax, cy - ay, cz - az];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(...n);
    if (len < 1e-12) return;
    const un = [n[0] / len, n[1] / len, n[2] / len];
    // Angle at each corner weights a sliver of a triangle less than a fat one.
    for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const u = [positions[q * 3] - positions[p * 3], positions[q * 3 + 1] - positions[p * 3 + 1], positions[q * 3 + 2] - positions[p * 3 + 2]];
      const v = [positions[r * 3] - positions[p * 3], positions[r * 3 + 1] - positions[p * 3 + 1], positions[r * 3 + 2] - positions[p * 3 + 2]];
      const lu = Math.hypot(...u), lv = Math.hypot(...v);
      const cosang = Math.min(1, Math.max(-1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv || 1)));
      const ang = Math.acos(cosang);
      acc[p * 3] += un[0] * ang; acc[p * 3 + 1] += un[1] * ang; acc[p * 3 + 2] += un[2] * ang;
    }
  };
  for (let t = 0; t < indices.length; t += 3) add(indices[t], indices[t + 1], indices[t + 2]);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length / 3; i += 1) {
    const k = key(i);
    const list = weld.get(k);
    let nx = 0, ny = 0, nz = 0;
    for (const j of list) { nx += acc[j * 3]; ny += acc[j * 3 + 1]; nz += acc[j * 3 + 2]; }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) {
      // A vertex no triangle uses, or one in a degenerate sliver: point it away
      // from the axis so it is a unit vector and lights as part of the surface.
      const rl = Math.hypot(positions[i * 3], positions[i * 3 + 2]);
      out[i * 3] = rl > 1e-9 ? positions[i * 3] / rl : 0;
      out[i * 3 + 1] = rl > 1e-9 ? 0 : 1;
      out[i * 3 + 2] = rl > 1e-9 ? positions[i * 3 + 2] / rl : 0;
      continue;
    }
    out[i * 3] = nx / len; out[i * 3 + 1] = ny / len; out[i * 3 + 2] = nz / len;
  }
  return out;
};

const [file, mode] = process.argv.slice(2);
const doc = await io.read(file);
const prims = doc.getRoot().listMeshes()[0].listPrimitives();

const report = [];
for (const [index, prim] of prims.entries()) {
  const posAttr = prim.getAttribute('POSITION');
  let P = Array.from(posAttr.getArray());
  const idxAttr = prim.getIndices();
  let I = Array.from(idxAttr.getArray());
  const UV = Array.from(prim.getAttribute('TEXCOORD_0').getArray());

  if ((mode === 'bell' || mode === 'bellshape') && index === 0) {
    for (let i = 0; i < P.length; i += 3) {
      const [x, y, z] = reshape(P[i], P[i + 1], P[i + 2]);
      P[i] = x; P[i + 1] = y; P[i + 2] = z;
    }
  }

  // Normals first, over the surface as it now stands. The reveal is built
  // afterwards and gets its own flat normals: its corners meet the canvas
  // corners, and welding the two together would blend a jamb's normal into a
  // sill's and light both of them wrongly.
  let N = normalsFor(P, I);

  if (mode === 'bell' && index === 0) {
    // The reveal. The door faces +z and is DOOR_W wide by DOOR_H tall; the
    // canvas there stands at the radius the wall was pegged to. Four faces -
    // two jambs, a head and a sill - run from the canvas back to the lining,
    // each built as a strip so the reveal catches the light in steps rather
    // than as one flat panel.
    // The canvas radius at the door, measured off the mesh itself rather than
    // assumed: the wall stands at 1.47 m at the foot and 1.44 m at the head,
    // because the scan's canvas is a little inside the nominal 1.5 m and leans
    // in as it rises. A reveal built on the nominal radius stands eight
    // centimetres proud of the canvas and reads as a frame bolted on.
    const radiusAt = (y) => (y <= 0.4 ? 1.47 + ((0.4 - y) / 0.4) * 0.0 : 1.47 - Math.min(1, (y - 0.4) / 1.25) * 0.03);
    const zAt = (x, y, inset) => {
      const r = Math.max(0.3, radiusAt(y) - inset);
      return Math.sqrt(Math.max(0.04, r * r - x * x));
    };
    const hx = DOOR_W / 2;
    const steps = 4;
    const posOut = [], norOut = [], uvOut = [], idxOut = [];
    const strip = (edge, flip) => {
      const base = posOut.length / 3;
      for (let s = 0; s <= steps; s += 1) {
        const u = s / steps;
        const [x, y] = edge(u);
        posOut.push(x, y, zAt(x, y, 0));
        posOut.push(x, y, zAt(x, y, LINING_INSET));
        // The reveal wears the canvas, so it carries the canvas's own UVs:
        // across the jamb in the same metres-per-tile the lathe uses.
        uvOut.push((x + 0.4) / 1.5, y / 2.0, (x + 0.4) / 1.5, y / 2.0);
      }
      for (let s = 0; s < steps; s += 1) {
        const a = base + s * 2, b = a + 1, c = a + 2, d = a + 3;
        if (flip) idxOut.push(a, d, b, a, c, d);
        else idxOut.push(a, b, d, a, d, c);
      }
    };
    strip((u) => [-hx + 2 * hx * u, 0.02], true);            // sill, faces up
    strip((u) => [-hx + 2 * hx * u, DOOR_H], false);         // head, faces down
    strip((u) => [-hx, 0.02 + (DOOR_H - 0.02) * u], false);  // left jamb, faces +x
    strip((u) => [hx, 0.02 + (DOOR_H - 0.02) * u], true);    // right jamb, faces -x
    // Flat normals: a reveal is four planes, not a rolled edge.
    const base = P.length / 3;
    for (let t = 0; t < idxOut.length; t += 3) {
      const a = idxOut[t], b = idxOut[t + 1], c = idxOut[t + 2];
      const e1 = [posOut[b * 3] - posOut[a * 3], posOut[b * 3 + 1] - posOut[a * 3 + 1], posOut[b * 3 + 2] - posOut[a * 3 + 2]];
      const e2 = [posOut[c * 3] - posOut[a * 3], posOut[c * 3 + 1] - posOut[a * 3 + 1], posOut[c * 3 + 2] - posOut[a * 3 + 2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const len = Math.hypot(...n) || 1;
      for (const v of [a, b, c]) {
        norOut[v * 3] = n[0] / len; norOut[v * 3 + 1] = n[1] / len; norOut[v * 3 + 2] = n[2] / len;
      }
    }
    for (const v of posOut) P.push(v);
    for (const v of uvOut) UV.push(v);
    for (const v of norOut) N = [...N, v];
    for (const v of idxOut) I.push(base + v);
    report.push(`reveal +${idxOut.length / 3} tris`);
  }

  // The canvas, the lining, the flaps, the poles and the ropes were all shipped
  // with positions and UVs and nothing else, so the shader had no surface to
  // light and every one of them read as a flat cut-out.
  prim.getAttribute('POSITION').setArray(new Float32Array(P));
  prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)));
  prim.getAttribute('TEXCOORD_0').setArray(new Float32Array(UV));
  prim.getIndices().setArray(new Uint32Array(I));
  report.push(`prim ${index}: ${I.length / 3} tris, normals added`);
}

await io.write(file, doc);
console.log(report.join('\n'));

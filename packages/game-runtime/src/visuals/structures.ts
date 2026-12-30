/**
 * The dig and the camp, built from the level's `structures` list.
 *
 * Each builder works in local space: x is width, z is depth, y is up, the
 * footprint is centred on the origin and y = 0 is the ground. The structure's
 * position, yaw and size come from the manifest, so the layout stays data.
 */
import { CULLFACE_NONE, Color, Entity, Vec2, type Application, type Material, type StandardMaterial } from "playcanvas";
import type { StructureSpec } from "@echo/shared-contracts";
import { pitFloorHeight } from "@echo/terrain";
import { ledgeFor } from "@echo/support";
import { beam, board, box, cylinder, lump, meshEntity, type Point } from "./mesh.js";
import { hash } from "./scatter.js";
import type { MaterialLibrary } from "./materials.js";
import { CUT_FACE_TILE_METERS, cutFaceSwell } from "./cut-face-relief.js";
import { scaleForDeclaredSize } from "./structure-size.js";

export interface StructureContext {
  readonly app: Application;
  readonly lib: MaterialLibrary;
  /**
   * The surface under a point, the one every prop is placed on.
   *
   * A structure's manifest y is an offset above the ground it stands on, for
   * the kinds that stand on the ground: a tent, a canopy's posts, a lamp, the
   * survey table, a spoil heap, a stake. They were placed at the raw y, so a
   * lamp authored over the trench stood 2.15 m in the air with the trench floor
   * underneath it, and a tent sat a hand's width inside the relief it was meant
   * to stand on. The kinds that are authored in absolute heights - a revetment
   * inside a cut, a rope strung along the rim, a sign set into a trench wall -
   * are not in GROUND_KINDS and keep their own y.
   */
  readonly ground?: (x: number, z: number) => number;
}

/** Kinds whose manifest y is an offset above the surface they stand on. */
const GROUND_KINDS: ReadonlySet<string> = new Set([
  "tent",
  "canopy",
  "lamp",
  "table",
  "crate",
  "spoil",
  "stake",
]);


/**
 * Limestone with its sheen taken off.
 *
 * The limestone set is scanned from a dressed stone surface, and its gloss (0.22)
 * puts a specular highlight on anything rounded that uses it — on the cut face it
 * read at 249, brighter than any sand in the frame, and on a 5 cm chip on the pit
 * floor it reads as a bright dot with a soft halo. One definition, used by the
 * face and by the chips, so neither can drift back.
 */
const matteStone = (source: StandardMaterial): StandardMaterial => {
  const material = source.clone();
  material.gloss = 0.05;
  material.specular = new Color(0.02, 0.02, 0.02);
  // A clone inherits the library material's workflow flags, and taking the
  // sheen off is not enough on its own: with metalness on and no metalness map
  // the diffuse term is dropped and the stone reflects the sky instead. The
  // cut face in shade read as pale grey for exactly that reason.
  material.useMetalness = false;
  material.metalness = 0;
  material.update();
  return material;
};

const ring = (
  parent: Entity,
  name: string,
  outerW: number,
  outerD: number,
  innerW: number,
  innerD: number,
  bottom: number,
  top: number,
  material: StructureContext["lib"]["sandCutBox"],
  cast = true,
): void => {
  const height = top - bottom;
  const midY = (bottom + top) / 2;
  const bandX = (outerW - innerW) / 2;
  const bandZ = (outerD - innerD) / 2;
  // Long walls are split into ~2.4 m pieces: a single box would stretch one
  // texture tile over eighteen metres and read as timber planking.
  const alongX = Math.max(1, Math.round(outerW / 2.4));
  const alongZ = Math.max(1, Math.round(innerD / 2.4));
  for (let index = 0; index < alongX; index += 1) {
    const width = outerW / alongX;
    const x = -outerW / 2 + width * (index + 0.5);
    box(parent, `${name}-n${index}`, [width, height, bandZ], [x, midY, -(outerD + innerD) / 4], material, cast);
    box(parent, `${name}-s${index}`, [width, height, bandZ], [x, midY, (outerD + innerD) / 4], material, cast);
  }
  for (let index = 0; index < alongZ; index += 1) {
    const depth = innerD / alongZ;
    const z = -innerD / 2 + depth * (index + 0.5);
    box(parent, `${name}-e${index}`, [bandX, height, depth], [(outerW + innerW) / 4, midY, z], material, cast);
    box(parent, `${name}-w${index}`, [bandX, height, depth], [-(outerW + innerW) / 4, midY, z], material, cast);
  }
};

/**
 * A cut face in section: the wall is built as horizontal beds, each receding a
 * little differently, so the ground shows layers and relief instead of one flat
 * plane of sand.
 */
/**
 * The beds a Giza section shows, bottom to top: thickness as a share of the
 * face, and the tint that bed reads at.
 *
 * A cut through the Mokattam limestone is not one colour. It is beds of
 * different thickness, some of them pale, some darker where the clay content
 * rises, and one or two almost black where a chert band runs through. The
 * material alone cannot give that: the scan is one patch of one bed.
 *
 * The tints are not decoration, they are the section. Measured against the
 * built frame, the face reads at about 176 for a tint of 0.78 and 211 for 1.02,
 * so a bed of 0.46 lands near 125 and one of 0.92 near 197: a spread of seventy
 * values between the darkest bed and the palest, which is what makes the wall
 * read as beds of stone rather than one wall of one colour. The chert band at
 * 0.36 sits near 105.
 */
const STRATA_BANDS: readonly { readonly thickness: number; readonly tint: number }[] = [
  { thickness: 0.13, tint: 0.64 },
  { thickness: 0.08, tint: 0.51 },
  { thickness: 0.11, tint: 0.92 },
  { thickness: 0.07, tint: 0.57 },
  { thickness: 0.14, tint: 0.76 },
  { thickness: 0.09, tint: 0.36 },
  { thickness: 0.12, tint: 0.9 },
  { thickness: 0.1, tint: 0.46 },
  { thickness: 0.16, tint: 0.7 },
];

/** Which bed a height falls in, and how close it is to that bed's edge. */
const strataBand = (v: number): { readonly tint: number; readonly edge: number } => {
  const clamped = Math.min(0.999, Math.max(0, v));
  let start = 0;
  for (const band of STRATA_BANDS) {
    const end = start + band.thickness;
    if (clamped < end) {
      const within = (clamped - start) / band.thickness;
      // Distance to the nearest edge of the bed, as a share of the bed.
      const edge = Math.min(within, 1 - within);
      return { tint: band.tint, edge };
    }
    start = end;
  }
  return { tint: 1, edge: 0.5 };
};

/**
 * One face of a cut: the rock the hole was dug into.
 *
 * The relief is the library scan's own, not noise: the build bakes one height
 * field from a photographed rock face (tools/assets/src/build-cut-face.ts) and
 * derives the normal map, the occlusion and this displacement from it, so the
 * mesh and the shading agree about where the stone is. The face is displaced by
 * the swell of that field over about twelve centimetres; the gouges and drag
 * lines are finer than a vertex and arrive through the normal map.
 *
 * The top edge crumbles because the last of it was dug by hand, and dust
 * gathers at the foot where the face meets the floor.
 */
const cutFace = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  from: readonly [number, number],
  to: readonly [number, number],
  normal: readonly [number, number],
  bottom: number,
  top: number,
  phase: readonly [number, number],
  tileScale: number,
): void => {
  const height = top - bottom;
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz);
  // Twenty centimetres a quad. The face is seen from the rim or from the
  // floor, never from ten centimetres away, so the swell of the rock is all the
  // geometry has to carry: the gouges, the drag lines and the grain are the
  // normal map's and the baked occlusion's job, and they cost nothing.
  const across = Math.max(8, Math.round(length / 0.2));
  // The rows come from the beds, not from a uniform grid. A bed is one flat
  // colour over its whole height and the boundary between two beds is a step,
  // not a ramp: a uniform grid puts a vertex either side of the boundary half a
  // metre apart and the colour interpolates across that whole gap, which is how
  // nine beds came out as one smooth gradient. Each boundary gets a doubled row
  // so nothing can interpolate across it, and a 1.6 cm joint between the two
  // rows so the seam reads as a groove cut in the stone.
  const jointHalf = 0.008;
  // How far a joint is pulled back from the stone either side of it. The two
  // joint rows share one depth, so the 1.6 cm between them is a vertical wall
  // and the joint is the groove the comment below promises; the pull is a
  // constant, not a function of the bed's own thickness, so both rows get the
  // same number and cannot tilt.
  const jointGroove = 0.012;
  const rows: { readonly y: number; readonly bed: number; readonly joint: boolean; readonly boundary: number }[] = [];
  let bedStart = bottom;
  for (let index = 0; index < STRATA_BANDS.length; index += 1) {
    const band = STRATA_BANDS[index]!;
    const bedEnd = index === STRATA_BANDS.length - 1 ? top : Math.min(top, bedStart + height * band.thickness);
    const inner = Math.max(1, Math.round(Math.max(0.02, bedEnd - bedStart - jointHalf * 2) / 0.2));
    for (let step = 0; step <= inner; step += 1) {
      const y = bedStart + jointHalf + ((bedEnd - bedStart - jointHalf * 2) * step) / inner;
      // A non-joint row's boundary is its own height: only joints share one.
      rows.push({ y, bed: index, joint: false, boundary: y });
    }
    if (index < STRATA_BANDS.length - 1) {
      rows.push({ y: bedEnd - jointHalf, bed: index, joint: true, boundary: bedEnd });
      rows.push({ y: bedEnd + jointHalf, bed: index + 1, joint: true, boundary: bedEnd });
    }
    bedStart = bedEnd;
  }
  const rowCount = rows.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];

  const wander = (t: number): number => Math.sin(t * 3.1) * 0.5 + Math.sin(t * 7.7 + 1.9) * 0.3 + Math.sin(t * 17.3 + 4.1) * 0.2;

  // The tile starts at a different place in every section. One 2.7 m tile
  // repeated across an eleven metre cut shows the same patch of rock four times
  // and the wall reads as a printed roll; the offset moves the tile within each
  // section and the scale stretches it a few per cent, so the repeat has nothing
  // to lock onto. Relief and UVs take the same transform, so the shading still
  // agrees with the stone - what changes is where the stone starts.
  const relief = (along: number, y: number): number => {
    const u = ((along + phase[0]) / CUT_FACE_TILE_METERS) * tileScale;
    const v = (((y - bottom) + phase[1]) / CUT_FACE_TILE_METERS) * tileScale;
    const swell = cutFaceSwell(u, v);
    const fromTop = (top - y) / height;
    const fromBottom = (y - bottom) / height;
    // Each bed stands a little proud or sits a little back from the one above
    // it, and the seam between them is a groove the sun rakes across. Without
    // this the beds are a colour change on a flat wall, which reads as paint.
    const band = strataBand(fromBottom);
    // Centred on the middle bed, not on 1.0: with the beds darker than the
    // material every one of them would otherwise recede, and the section would
    // have no ledges at all.
    const bedStep = (band.tint - 0.66) * 0.06;
    // The seam is a shadowed groove, not a slot: 1.2 cm, applied as a constant
    // pull on both joint rows below. At five centimetres it went black, and a
    // black line across a wall reads as a drawn line.
    const seam = band.edge < 0.04 ? (0.04 - band.edge) * 0.38 : 0;
    // Corners of a dug hole are not square: the edges spall where the face
    // turns, so the last half metre at each end falls away.
    const t = length === 0 ? 0 : along / length;
    const toEnd = Math.min(t, 1 - t);
    // Blocks, not teeth: the break runs in half-metre lumps, so the edge reads
    // as broken rock rather than as a saw blade.
    const lump = wander(Math.floor(along / 0.55) * 1.7) * 0.5 + 0.5;
    const spall = toEnd < 0.07 ? (0.07 - toEnd) * (0.65 + lump * 0.5) : 0;
    // The top thirty centimetres break away, and unevenly: a dug edge spalls in
    // lumps, so the break wanders along the face in half-metre steps.
    const broken = 0.3 / height;
    const step = wander(Math.floor(along / 0.6) * 1.31) * 0.5 + 0.5;
    const crumble = fromTop < broken ? (broken - fromTop) * (0.5 + wander(along * 1.7) * 0.4) * (0.7 + step * 0.6) : 0;
    // Dust and fallen stone gather along the foot.
    const dust = fromBottom < 0.09 ? (0.09 - fromBottom) * 1.6 : 0;
    return swell + bedStep - seam - crumble - dust - spall;
  };

  // A dug face is not vertical. The digger stands back from the edge and the
  // face runs in as it goes down, so the floor ends up smaller than the opening.
  // At 35 cm over this depth the lean is six degrees and the eye does not read
  // it; 80 cm is fifteen and it does.
  const batter = 0.8;
  const point = (column: number, row: number): readonly [number, number, number] => {
    const t = column / across;
    const along = t * length;
    const entry = rows[Math.min(rowCount - 1, Math.max(0, row))];
    const y = entry?.y ?? bottom;
    const fromBottom = (y - bottom) / height;
    // A joint row is displaced at its bed boundary, not at its own height, so
    // the two rows of a joint carry one depth between them and the strip is
    // vertical. Displaced at their own heights they took the two beds' `bedStep`
    // values, which differ by up to 3.5 cm, and 3.5 cm compressed into 1.6 cm
    // tilts the strip up to 61 degrees: a ledge that sees the sky where the wall
    // sees half of it, and the bright white line that put it here.
    const at = entry?.joint === true ? entry.boundary : y;
    const groove = entry?.joint === true ? jointGroove : 0;
    const depth = relief(along, at) - groove - batter * (1 - fromBottom);
    return [from[0] + dx * t + normal[0] * depth, y, from[1] + dz * t + normal[1] * depth];
  };

  for (let row = 0; row < rowCount; row += 1) {
    for (let column = 0; column <= across; column += 1) {
      const [x, y, z] = point(column, row);
      positions.push(x, y, z);
      normals.push(0, 0, 0);
      // UVs in metres over the set's own 2.7 m tile, so the scan lands at the
      // size it was measured at and the relief lines up with the normal map.
      uvs.push((((column / across) * length + phase[0]) / CUT_FACE_TILE_METERS) * tileScale, (((y - bottom) + phase[1]) / CUT_FACE_TILE_METERS) * tileScale);
    }
  }
  for (let row = 0; row < rowCount - 1; row += 1) {
    for (let column = 0; column < across; column += 1) {
      const a = row * (across + 1) + column;
      const b = a + 1;
      const c = a + across + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  // Normals from the triangles that use each vertex. Neighbouring grid entries
  // cannot give them here: the doubled rows at a bed boundary have no height
  // between them, so the cross product there is zero and the seam would come
  // out unlit.
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const ia = (indices[triangle] ?? 0) * 3;
    const ib = (indices[triangle + 1] ?? 0) * 3;
    const ic = (indices[triangle + 2] ?? 0) * 3;
    const ux = (positions[ib] ?? 0) - (positions[ia] ?? 0);
    const uy = (positions[ib + 1] ?? 0) - (positions[ia + 1] ?? 0);
    const uz = (positions[ib + 2] ?? 0) - (positions[ia + 2] ?? 0);
    const vx = (positions[ic] ?? 0) - (positions[ia] ?? 0);
    const vy = (positions[ic + 1] ?? 0) - (positions[ia + 1] ?? 0);
    const vz = (positions[ic + 2] ?? 0) - (positions[ia + 2] ?? 0);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const vertex of [ia, ib, ic]) {
      normals[vertex] = (normals[vertex] ?? 0) + nx;
      normals[vertex + 1] = (normals[vertex + 1] ?? 0) + ny;
      normals[vertex + 2] = (normals[vertex + 2] ?? 0) + nz;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const nx = normals[index] ?? 0;
    const ny = normals[index + 1] ?? 0;
    const nz = normals[index + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    // The face is a wall: a normal that points into the ground is the wrong way
    // round, and the whole wall would be lit from behind.
    const sign = nx * normal[0] + nz * normal[1] < 0 ? -1 : 1;
    normals[index] = (nx / len) * sign;
    normals[index + 1] = (ny / len) * sign;
    normals[index + 2] = (nz / len) * sign;
  }
  // Colour last, because dust depends on the normal and the bed depends on the
  // row. One flat tint per bed, a joint row at the boundary, and the grain and
  // dust on top as fine detail that never moves the bed's own value.
  for (let row = 0; row < rowCount; row += 1) {
    const entry = rows[row] ?? { y: bottom, bed: 0, joint: false };
    const bedTint = STRATA_BANDS[entry.bed]?.tint ?? 1;
    for (let column = 0; column <= across; column += 1) {
      const vertex = (row * (across + 1) + column) * 3;
      const y = entry.y;
      const along = (column / across) * length;
      const dust = Math.max(0, normals[vertex + 1] ?? 0);
      const grain = Math.sin(along * 3.1 + y * 7.3) * 0.03 + Math.sin(along * 11.7 - y * 3.9) * 0.02;
      // 0.26 of the material's own value reads at about 115 next to a face at
      // 133-201: darker than every bed, which is what makes the seam read as a
      // groove. The 0.40 this started at came from a model that assumed the
      // tints were live when they were not, and it read at 139 — lighter than
      // the chert bed, so the joint disappeared inside it.
      const joint = entry.joint ? 0.26 : 1;
      // Nothing on the face goes over the value that reads 200: the pale beds
      // sit close to it already, and dust on a ledge would push them past it.
      const tint = Math.min(0.9, (1 + dust * 0.12) * bedTint * (1 + grain) * joint);
      // The chert band is cooler: grey-black, not brown-black.
      const cool = bedTint < 0.42 ? 0.97 : 1;
      colors.push(tint * cool, tint * 0.99, tint * (0.95 / cool));
    }
  }

  const material = matteStone(ctx.lib.limestone);
  material.diffuseMapTiling = new Vec2(1, 1);
  // The normal repeats at twice the albedo's rate: the scan's grain and its
  // pitting are the size a hand sees at arm's length, and at one repeat over
  // 2.7 m they are too coarse to read as grit. The bedding comes from the
  // geometry and the tint, so the finer normal does not fight it.
  material.normalMapTiling = new Vec2(2.2, 2.2);
  // The detail normal is the grain a hand sees at arm's length. Its tiling is a
  // multiple of the surface's own, so it has to be set wherever that is set: a
  // cloned material otherwise carries the descriptor's number into a mesh whose
  // UVs are in different units, and the grain comes out at a size that looks
  // plausible and is wrong.
  material.normalDetailMapTiling = new Vec2(8.8, 8.8);
  material.aoMapTiling = new Vec2(1, 1);
  // A cut face in dry sun does not have a specular sheen. The limestone set is
  // scanned for a dressed stone surface and its gloss puts a highlight on the
  // face that reads at 249, which is brighter than any sand in the frame: the
  // face looked wet. The tint is not the thing to lower — the sheen is.
  // Gloss and specular come from `matteStone`; they are set there so that a
  // chip on the floor and a face of the cut cannot disagree about it.
  // The beds are vertex colours, and playcanvas does not use them unless the
  // material says so: `diffuseVertexColor` is false by default and the shader
  // then ignores the COLOR stream entirely. Nine tints were being written into
  // the mesh every build and multiplied by nothing, which is why the face came
  // out one flat cream colour with no bands at all.
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.cull = CULLFACE_NONE;
  material.update();
  meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices, colors }, material);
};

const strataRing = (
  parent: Entity,
  name: string,
  outerW: number,
  outerD: number,
  innerW: number,
  innerD: number,
  bottom: number,
  top: number,
  ctx: StructureContext,
): number => {
  const capHeight = 0.12;
  // The cap is the ground the cut passes through, not a kerb: it takes the cut
  // sand, which is darker and matte, instead of the pale ground surface that
  // read as a concrete edge around every wall.
  // The cap stands a centimetre proud of the ground it meets. The plateau's
  // hole edge and the rim's outer face land on the same line, so the two
  // surfaces are coplanar: at the grazing angle of a camera at the rim that
  // hairline opens into a sliver of sky. A centimetre of overlap closes it and
  // is too small to read as a kerb.
  const capLift = 0.012;
  ring(parent, `${name}-cap`, outerW, outerD, innerW, innerD, top - capHeight + capLift, top + capLift, ctx.lib.sandCutBox);
  // A skirt hangs below the rim, just outside the opening. The plateau is
  // terrain now and its surface is not flat, so the rim and the ground meet at
  // a seam that can open by a few centimetres and show the sky through it.
  // The skirt closes that seam wherever the ground sits: it starts a few
  // millimetres under the ground plane so it never z-fights with it, and it
  // reaches half a metre out, past any dip the relief puts at the rim.
  ring(parent, `${name}-skirt`, outerW + 0.5, outerD + 0.5, outerW - 0.28, outerD - 0.28, top - 2.2, top - 0.004, ctx.lib.sandCutBox);
  const halfW = innerW / 2;
  const halfD = innerD / 2;
  const wallTop = top - capHeight;
  // Each face of each section starts its tile somewhere else, and none of them
  // at the same scale. Deterministic from the section's own name, so the trench
  // looks the same every run and the offsets can be reasoned about.
  let seed = 0;
  for (let index = 0; index < name.length; index += 1) seed = (seed * 31 + name.charCodeAt(index)) % 100003;
  const facePhase = (step: number): readonly [number, number] => {
    const a = (seed + step * 6151) % 100003;
    return [((a % 97) / 97) * CUT_FACE_TILE_METERS, (((a * 7) % 89) / 89) * CUT_FACE_TILE_METERS];
  };
  const faceScale = (step: number): number => 0.94 + (((seed + step * 3571) % 61) / 61) * 0.13;
  cutFace(ctx, parent, `${name}-face-n`, [-halfW, -halfD], [halfW, -halfD], [0, 1], bottom, wallTop, facePhase(0), faceScale(0));
  cutFace(ctx, parent, `${name}-face-s`, [halfW, halfD], [-halfW, halfD], [0, -1], bottom, wallTop, facePhase(1), faceScale(1));
  cutFace(ctx, parent, `${name}-face-w`, [-halfW, halfD], [-halfW, -halfD], [1, 0], bottom, wallTop, facePhase(2), faceScale(2));
  cutFace(ctx, parent, `${name}-face-e`, [halfW, -halfD], [halfW, halfD], [-1, 0], bottom, wallTop, facePhase(3), faceScale(3));
  return 4;
};

/**
 * The pit floor as ground somebody has been working on, not a slab.
 *
 * A trench floor is trodden lower in the middle, carries the two ruts a barrow
 * leaves, and undulates by a few centimetres because it was dug and swept, not
 * poured. It is a displaced grid rather than a box for the same reason the face
 * is: a flat plane of one colour is the single loudest blockout tell in the
 * frame, and it is directly under the camera in every pit shot.
 */
/**
 * The dug floor's height at a point in the structure's own frame.
 *
 * Exported because placement asks the same question: a bucket authored on the
 * pit floor has to stand on the surface the mesh draws, undulation and ruts
 * included, or it hovers a few centimetres over the dips.
 */
const pitFloor = (
  ctx: StructureContext,
  group: Entity,
  w: number,
  d: number,
  floorY: number,
): number => {
  const columns = Math.max(8, Math.round(w / 0.25));
  const rows = Math.max(8, Math.round(d / 0.25));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];

  const height = (x: number, z: number): number => pitFloorHeight(w, d, floorY, x, z);

  const point = (column: number, row: number): readonly [number, number, number] => {
    const x = -w / 2 + (w * column) / columns;
    const z = -d / 2 + (d * row) / rows;
    return [x, height(x, z), z];
  };

  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const [x, y, z] = point(column, row);
      positions.push(x, y, z);
      const a = point(Math.max(0, column - 1), row);
      const b = point(Math.min(columns, column + 1), row);
      const c = point(column, Math.max(0, row - 1));
      const e = point(column, Math.min(rows, row + 1));
      const tx: readonly [number, number, number] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const tz: readonly [number, number, number] = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
      const nx = tz[1] * tx[2] - tz[2] * tx[1];
      const ny = tz[2] * tx[0] - tz[0] * tx[2];
      const nz = tz[0] * tx[1] - tz[1] * tx[0];
      const len = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / len, ny / len, nz / len);
      // 0.8 m to the texture repeat, in metres rather than in box UVs: the sand
      // scan carries its grain at that size, and stretched over two metres it
      // reads as a painted plane.
      uvs.push((x + w / 2) / 0.8, (z + d / 2) / 0.8);
      // The scan carries the grain; all the geometry adds is the large-scale
      // variation a photograph of one patch cannot have. Two-metre waves, a
      // tenth either way, and no edges.
      const wave =
        Math.sin(x * 1.63 + 0.4) * Math.cos(z * 1.91 + 1.1) * 0.6 +
        Math.sin(x * 1.07 - z * 0.83 + 2.3) * 0.4;
      const damp = Math.exp(-((x * x) / (w * w * 0.09) + (z * z) / (d * d * 0.09)));
      const tone = 1.0 + wave * 0.06 - damp * 0.08;
      colors.push(tone, tone * (0.995 - damp * 0.015), tone * (0.97 + damp * 0.02));
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const b = a + 1;
      const c = a + columns + 1;
      const e = c + 1;
      indices.push(a, c, b, b, c, e);
    }
  }

  const material = ctx.lib.sandCutBox.clone();
  material.diffuseMapTiling = new Vec2(1, 1);
  material.normalMapTiling = new Vec2(1, 1);
  // UVs here are already in 0.8 m units, so one repeat is 0.8 m and the grain
  // sits at a quarter of that: the scale of a trowel scrape, not of a texture.
  material.normalDetailMapTiling = new Vec2(4, 4);
  // Dug earth is matte. A gloss here catches the sky and reads as a varnished
  // table, which is the loudest thing wrong with a floor lit from above.
  material.gloss = 0.02;
  material.specular = new Color(0.02, 0.02, 0.02);
  material.useMetalness = false;
  // The waves and the damp patch in the middle are vertex colours, and a
  // material that does not opt in ignores them.
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.cull = CULLFACE_NONE;
  material.update();
  meshEntity(ctx.app, group, "floor-ground", { positions, normals, uvs, indices, colors }, material);

  // The second pass: the same floor two millimetres higher, with the texture
  // turned ninety degrees and laid at forty per cent. One scan tiled across a
  // floor lines up with itself and reads as a printed pattern; two that never
  // line up read as ground.
  const rotated: number[] = [];
  for (let index = 0; index < uvs.length; index += 2) {
    rotated.push(uvs[index + 1] ?? 0, uvs[index] ?? 0);
  }
  const lifted: number[] = [];
  for (let index = 0; index < positions.length; index += 3) {
    lifted.push(positions[index] ?? 0, (positions[index + 1] ?? 0) + 0.002, positions[index + 2] ?? 0);
  }
  meshEntity(ctx.app, group, "floor-ground-second", { positions: lifted, normals, uvs: rotated, indices }, ctx.lib.floorDirtSecond);
  return 1;
};

const excavation = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, depth, d] = spec.size;
  const ledge = ledgeFor(w, d);
  const half = depth / 2;
  const floorW = w - ledge * 4;
  const floorD = d - ledge * 4;

  // The floor is built a metre wider than the hole it sits in, so its edge runs
  // under the foot of the cut faces. It used to come in 1.6 m short, which left
  // a ring of open ground between the floor edge and the faces: the white wedges
  // in the pit shots were the background showing through that ring.
  const floorTop = -depth + 0.3;
  pitFloor(ctx, group, floorW + 2.0, floorD + 2.0, floorTop);
  // The faces run 40 cm below the floor. The floor undulates, and where it
  // dipped past the bottom of a face the background showed through the seam as
  // a wedge of sky inside the pit.
  strataRing(group, "lower", w - ledge * 2, d - ledge * 2, floorW, floorD, -depth - 0.4, -half, ctx);
  strataRing(group, "upper", w, d, w - ledge * 2, d - ledge * 2, -half, 0, ctx);

  // Timber edge board along the east rim only. The north rim carries the
  // sandbag revetment instead: a board under that row read as a shelf the bags
  // were resting on rather than a wall they were stacked against.
  //
  // Boards, not one beam. A single box twelve metres long puts one texture tile
  // over the whole run, and one tile with no visible end is a polished plank
  // whatever the map is: the grain has to be at a size the eye can find, and a
  // run of boards has joints in it. Each board is set a little differently,
  // because they were laid one at a time.
  const boardY = 0.06;
  const rim = ctx.lib.timber.clone();
  // One tile per 0.9 m along the board's length, and a satin, not a polish: a
  // board left out on a dig is dry and dusty.
  rim.diffuseMapTiling = new Vec2(2.7, 1);
  rim.normalMapTiling = new Vec2(2.7, 1);
  rim.gloss = 0.1;
  rim.useMetalness = false;
  rim.metalness = 0;
  rim.cull = CULLFACE_NONE;
  rim.update();
  const stain = ctx.lib.timber.clone();
  stain.diffuse = new Color(0.42, 0.38, 0.32);
  stain.gloss = 0.05;
  stain.useMetalness = false;
  stain.metalness = 0;
  stain.cull = CULLFACE_NONE;
  stain.update();
  const split = ctx.lib.timber.clone();
  split.diffuse = new Color(0.2, 0.18, 0.15);
  split.gloss = 0.02;
  split.useMetalness = false;
  split.metalness = 0;
  split.cull = CULLFACE_NONE;
  split.update();
  const rimBoards = Math.max(2, Math.round(d / 2.4));
  let rimParts = 0;
  for (let index = 0; index < rimBoards; index += 1) {
    const length = d / rimBoards;
    const z = -d / 2 + length * (index + 0.5);
    const wide = 0.17 + (index % 3) * 0.011;
    const tall = 0.11 + (index % 2) * 0.012;
    const x = w / 2 - wide / 2 - (index % 2) * 0.008;
    // Built long-side along x and turned a quarter turn, so the top face's grain
    // runs the length of the board instead of across it.
    const board = box(group, `edge-e-${index}`, [length * 0.995, tall, wide], [x, boardY + (index % 3) * 0.004, z], rim);
    board.setLocalEulerAngles(0, 90 + (index % 4) * 0.5 - 0.75, 0);
    rimParts += 1;
    // A split along the grain, opening at one end.
    const splits = index % 2 === 0 ? 2 : 1;
    for (let s2 = 0; s2 < splits; s2 += 1) {
      const at = -length / 2 + length * (0.2 + 0.5 * s2);
      box(
        group,
        "edge-e-split",
        [length * 0.3, 0.006, 0.012],
        [x + ((s2 % 2) * 2 - 1) * wide * 0.18, boardY + tall + 0.001, z + at],
        split,
        false,
      );
      rimParts += 1;
    }
    // Damp and oil where things were set down on it: flat patches, not a band.
    const patches = 1 + (index % 3);
    for (let s2 = 0; s2 < patches; s2 += 1) {
      const at = -length / 2 + length * (0.15 + 0.22 * s2);
      box(
        group,
        "edge-e-stain",
        [0.028 + 0.02 * ((index + s2) % 3), 0.004, 0.18 + 0.12 * (s2 % 2)],
        [x + wide * 0.16 * (s2 % 2 === 0 ? -1 : 1), boardY + tall + 0.002, z + at],
        stain,
        false,
      );
      rimParts += 1;
    }
  }

  // A spoil pile in the corner, where the barrow tips it.
  spoilCone(ctx, group, "spoil", 1.3, 1.0, [-floorW * 0.3, -depth + 0.3, -floorD * 0.28], 12, 2.9);
  return 9 + rimParts + pitInterior(ctx, group, w, d, depth, floorW, floorD, ledge);
};

/**
 * What a pit has inside it that a box does not: spoil fallen from the face and
 * lying along its foot, the floor broken into cracked plates where it dried,
 * the dark line the spade leaves at the rim, a rim that is not straight, and
 * pick marks down the face. None of it is a texture: it is small geometry at
 * the scale of a tool, which is what the eye uses to read the size of a hole.
 */
const pitInterior = (
  ctx: StructureContext,
  group: Entity,
  w: number,
  d: number,
  depth: number,
  floorW: number,
  floorD: number,
  ledge: number,
): number => {
  let count = 0;
  const floorY = -depth + 0.3;
  const rimY = 0.02;

  // Clods: the lumps a pick leaves when it comes out of clay. Five to fifteen
  // centimetres across, scattered where the floor was last worked, because a
  // floor with no lumps in it is a floor that was swept, not dug.
  for (let index = 0; index < 64; index += 1) {
    // Hashed, not a modular walk: at 64 pieces across a floor the player walks,
    // coprime `%` steps read as a pattern the eye finds.
    const across = hash(index, 71, 11) - 0.5;
    const deep = hash(index, 72, 11) - 0.5;
    const size = 0.05 + hash(index, 73, 11) * 0.1;
    // A clod is a lump, not a disc: nearly as tall as it is wide, so it has a
    // silhouette instead of lying flat on the floor.
    lump(
      ctx.app,
      group,
      `clod-${index}`,
      [size, size * 0.9, size * 0.85],
      [across * floorW * 0.94, floorY + size * 0.3, deep * floorD * 0.94],
      ctx.lib.sandCutBox,
    );
    count += 1;
  }

  // Where the digging stopped: the last of the spoil sits in heaps on the
  // floor, tipped short of the ramp. A floor with no spoil on it is a floor
  // nobody has been working, whatever else is standing on it.
  const heaps = [
    { x: -floorW * 0.36, z: -floorD * 0.3, w: 2.6, h: 0.62, d: 1.8 },
    { x: floorW * 0.3, z: -floorD * 0.34, w: 1.9, h: 0.44, d: 1.4 },
    { x: floorW * 0.12, z: floorD * 0.3, w: 1.4, h: 0.3, d: 1.1 },
  ];
  //
  // A heap is not a squashed sphere. It is what a spade threw: a concave slope
  // at the angle of repose, a toe that spills out onto the floor where the last
  // load ran, and a ridge where the load went over the top. A lens has none of
  // those, and these are the largest objects on the floor, so it is the shape a
  // player reads from the rim in every frame. Each heap is a polar grid: the
  // slope is `H * (1 - t)^1.55`, the outermost ring flares to a toe at floor
  // level, and a bump off centre is the ridge. All three heaps are one mesh.
  {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rings = 7;
    const segments = 26;
    for (const [index, heap] of heaps.entries()) {
      const reach = Math.max(heap.w, heap.d) * 0.5;
      const base = positions.length / 3;
      for (let ring = 0; ring <= rings; ring += 1) {
        const t = ring / rings;
        for (let segment = 0; segment <= segments; segment += 1) {
          const angle = (segment / segments) * Math.PI * 2;
          const wobble = 0.86 + 0.28 * hash(index * 97 + segment, ring + 7, 71);
          // The toe flares: the last ring is 22% wider than the slope above it.
          const radius = reach * t * wobble * (1 + 0.22 * t ** 4);
          const x = heap.x + Math.cos(angle) * radius;
          const z = heap.z + Math.sin(angle) * radius;
          // The floor under this point, so the toe meets the sand everywhere
          // instead of on one sampled height.
          const floorHere = pitFloorHeight(floorW, floorD, floorY, x, z);
          const slope = heap.h * (1 - t) ** 1.55;
          // The ridge: the last load went over the top, off centre.
          const dx = x - (heap.x + heap.w * 0.16);
          const dz = z - (heap.z + heap.d * 0.1);
          const ridge = 0.22 * heap.h * Math.exp(-(dx * dx + dz * dz) / (0.09 * reach * reach)) * (1 - t) ** 0.4;
          positions.push(x, floorHere + slope + ridge, z);
          uvs.push(x * 0.4, z * 0.4);
        }
      }
      for (let ring = 0; ring < rings; ring += 1) {
        for (let segment = 0; segment < segments; segment += 1) {
          const a = base + ring * (segments + 1) + segment;
          const b = a + 1;
          const c = a + segments + 1;
          const d = c + 1;
          // Wound anticlockwise seen from above. The other order made every
          // face point down: the heap rendered inside out, so what a player saw
          // was the far inner wall, lit from behind, as a flat black shape.
          indices.push(a, b, c, b, d, c);
        }
      }
    }
    // Smooth normals from the faces: a heap has no flat faces to shade.
    const normals = new Array<number>(positions.length).fill(0);
    for (let triangle = 0; triangle < indices.length; triangle += 3) {
      const ia = indices[triangle]! * 3;
      const ib = indices[triangle + 1]! * 3;
      const ic = indices[triangle + 2]! * 3;
      const ux = positions[ib]! - positions[ia]!;
      const uy = positions[ib + 1]! - positions[ia + 1]!;
      const uz = positions[ib + 2]! - positions[ia + 2]!;
      const vx = positions[ic]! - positions[ia]!;
      const vy = positions[ic + 1]! - positions[ia + 1]!;
      const vz = positions[ic + 2]! - positions[ia + 2]!;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const vertex of [ia, ib, ic]) {
        normals[vertex] = normals[vertex]! + nx;
        normals[vertex + 1] = normals[vertex + 1]! + ny;
        normals[vertex + 2] = normals[vertex + 2]! + nz;
      }
    }
    for (let vertex = 0; vertex < normals.length; vertex += 3) {
      const length = Math.hypot(normals[vertex]!, normals[vertex + 1]!, normals[vertex + 2]!) || 1;
      normals[vertex] = normals[vertex]! / length;
      normals[vertex + 1] = normals[vertex + 1]! / length;
      normals[vertex + 2] = normals[vertex + 2]! / length;
    }
    meshEntity(ctx.app, group, "spoil-heaps", { positions, normals, uvs, indices }, ctx.lib.sandCutBox);
    count += heaps.length;
  }

  // Spoil along the foot of the face, heaviest where the wall is tallest.
  for (let index = 0; index < 18; index += 1) {
    const along = hash(index, 74, 11) - 0.5;
    const side = index % 2 === 0 ? -1 : 1;
    const size = 0.16 + hash(index, 75, 11) * 0.22;
    lump(
      ctx.app,
      group,
      `foot-spoil-${index}`,
      [size, size * 0.55, size * 0.8],
      [along * floorW * 0.92, floorY + size * 0.18, side * floorD * 0.46],
      ctx.lib.sandCutBox,
    );
    count += 1;
  }

  // The floor dried and cracked into plates that lifted at the edges.
  //
  // These are slabs of set mud with a broken outline and one side standing
  // proud, built as an irregular polygon prism. They used to be squashed
  // spheres, and a squashed sphere is a lens: a smooth elliptical silhouette
  // with a rounded edge all the way round, which reads as a manufactured disc
  // lying on the sand. The edge is the thing that says a plate lifted, so the
  // edge is the thing that has to be built. Unequal side counts, unequal side
  // lengths, unequal spacing, one side 5-8 degrees up, and every plate sampling
  // the floor's relief at its own position so the low edge goes under the sand
  // instead of hovering over it.
  {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let index = 0; index < 7; index += 1) {
      const sides = 7 + Math.floor(hash(index, 41, 61) * 3);
      const radius = 0.3 + hash(index, 42, 61) * 0.25; // 0.60-1.10 m across
      const thickness = 0.1 + hash(index, 43, 61) * 0.06;
      const lift = ((5 + hash(index, 44, 61) * 3) * Math.PI) / 180;
      const yaw = hash(index, 45, 61) * Math.PI * 2;
      const cx = (hash(index, 46, 61) - 0.5) * floorW * 0.8;
      const cz = (hash(index, 47, 61) - 0.5) * floorD * 0.8;
      const groundY = pitFloorHeight(floorW, floorD, floorY, cx, cz);
      const top: [number, number, number][] = [];
      for (let side = 0; side < sides; side += 1) {
        const angle = (side / sides) * Math.PI * 2 + (hash(index * 31 + side, 48, 61) - 0.5) * 0.6 + yaw;
        const reach = radius * (0.72 + hash(index * 17 + side, 49, 61) * 0.56);
        const lx = Math.cos(angle) * reach;
        const lz = Math.sin(angle) * reach;
        // The +x side is the lifted one; the -x side goes under the sand.
        top.push([cx + lx, thickness * 0.5 + Math.tan(lift) * lx, cz + lz]);
      }
      let lowest = Number.POSITIVE_INFINITY;
      for (const point of top) lowest = Math.min(lowest, point[1] - thickness);
      // Two centimetres under: the low edge has to be in the sand, not on it,
      // or the plate reads as a disc resting on the floor again.
      const shift = groundY - lowest - 0.02;
      const push = (point: readonly [number, number, number]): number => {
        const base = positions.length / 3;
        positions.push(point[0], point[1] + shift, point[2]);
        uvs.push(point[0] * 0.5, point[2] * 0.5);
        return base;
      };
      const flat = (a: number[], b: number[], c: number[]): void => {
        const ux = b[0]! - a[0]!;
        const uy = b[1]! - a[1]!;
        const uz = b[2]! - a[2]!;
        const vx = c[0]! - a[0]!;
        const vy = c[1]! - a[1]!;
        const vz = c[2]! - a[2]!;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      };
      // The top face, as a fan from the plate's own centre.
      const centre: [number, number, number] = [
        top.reduce((sum, point) => sum + point[0], 0) / sides,
        top.reduce((sum, point) => sum + point[1], 0) / sides + 0.004,
        top.reduce((sum, point) => sum + point[2], 0) / sides,
      ];
      const centreBase = push(centre);
      const topBases = top.map((point) => push(point));
      for (let side = 0; side < sides; side += 1) {
        const next = (side + 1) % sides;
        // Anticlockwise from above, and `flat` takes the same order, so the top
        // faces up. Reversed, the plate was a black polygon lying on the sand.
        indices.push(centreBase, topBases[next]!, topBases[side]!);
        flat([centre[0], centre[1] + shift, centre[2]], [top[next]![0], top[next]![1] + shift, top[next]![2]], [top[side]![0], top[side]![1] + shift, top[side]![2]]);
      }
      // The broken edge: a wall down to the underside, one quad per side.
      const bottomBases = top.map((point) => push([point[0], point[1] - thickness, point[2]]));
      for (let side = 0; side < sides; side += 1) {
        const next = (side + 1) % sides;
        // Outward, in the same order as the indices: the wall of a plate faces
        // away from the plate, not into it.
        indices.push(topBases[side]!, topBases[next]!, bottomBases[side]!);
        indices.push(topBases[next]!, bottomBases[next]!, bottomBases[side]!);
        const a = top[side]!;
        const b = top[next]!;
        flat([a[0], a[1] + shift, a[2]], [b[0], b[1] + shift, b[2]], [a[0], a[1] - thickness + shift, a[2]]);
        flat([b[0], b[1] + shift, b[2]], [b[0], b[1] - thickness + shift, b[2]], [a[0], a[1] - thickness + shift, a[2]]);
      }
      count += 1;
    }
    meshEntity(ctx.app, group, "floor-plates", { positions, normals, uvs, indices }, ctx.lib.sandCutBox);
  }

  // The spade line: a dark cut a couple of centimetres wide just inside the rim.
  const line = ctx.lib.strata.clone();
  line.diffuse = new Color(0.34, 0.31, 0.28);
  line.update();
  box(group, "rim-line-n", [w - ledge, 0.03, 0.07], [0, rimY, -d / 2 + ledge * 0.5], line, false);
  box(group, "rim-line-s", [w - ledge, 0.03, 0.07], [0, rimY, d / 2 - ledge * 0.5], line, false);
  box(group, "rim-line-e", [0.07, 0.03, d - ledge], [w / 2 - ledge * 0.5, rimY, 0], line, false);
  box(group, "rim-line-w", [0.07, 0.03, d - ledge], [-w / 2 + ledge * 0.5, rimY, 0], line, false);
  count += 4;

  // A rim cut with a spade is not a straight line: spoil sits on it in heaps.
  for (let index = 0; index < 9; index += 1) {
    const along = hash(index, 76, 11) - 0.5;
    const side = index % 2 === 0 ? -1 : 1;
    const size = 0.3 + hash(index, 77, 11) * 0.35;
    lump(ctx.app, group, `rim-spoil-${index}`, [size, size * 0.42, size * 0.7], [along * (w - 1.2), rimY, side * (d / 2 - 0.15)], ctx.lib.sandBox);
    count += 1;
  }

  // The floor of a dug pit is gravel, chips and dust, not a poured slab.
  //
  // Placed by hash, not by a modular walk. `(index * 73) % 31` and
  // `(index * 47) % 29` are coprime steps that look random in the source and lay
  // out a lattice on the ground: 46 evenly spaced dots, which is what a frame of
  // this floor showed. The size was `((index * 19) % 7) / 7`, seven values
  // cycling, and the eye finds the repeat. Both are hashed now.
  //
  // Two thirds of the chips used to be pale limestone. A rounded lump reads
  // 40-50 luminance above the flat, raked floor beside it even when it is sand
  // coloured, because a sphere's top faces the sun square-on; at one in three
  // pale the floor read as littered with bright points. One in six now, and each
  // chip is bedded 45% into the floor instead of resting on it: a chip lying on
  // the surface is a pebble someone put there, a chip bedded in it is ground.
  // The pale chips take the matte stone, not the library's glossed limestone.
  // Gloss 0.22 on a 5 cm rounded chip is a specular lobe one pixel wide, which
  // is a bright dot with a soft halo — the one thing on this floor that the
  // bedding and the one-in-six did not fix.
  const chipStone = matteStone(ctx.lib.limestone);
  for (let index = 0; index < 46; index += 1) {
    const across = hash(index, 11, 23) - 0.5;
    const along = hash(index, 12, 23) - 0.5;
    const size = 0.035 + hash(index, 13, 23) * 0.095;
    const x = across * floorW * 0.94;
    const z = along * floorD * 0.94;
    lump(
      ctx.app,
      group,
      `floor-gravel-${index}`,
      [size, size * 0.5, size * 0.8],
      // A sphere scaled to `size * 0.5` high has a radius of `size * 0.25`, so
      // this puts 45% of it under the floor and leaves the top 55% proud.
      [x, pitFloorHeight(floorW, floorD, floorY, x, z) + size * 0.025, z],
      index % 6 === 0 ? chipStone : ctx.lib.sandCutBox,
    );
    count += 1;
  }
  // The trowel scars that used to lie here read as puddles of water on the
  // floor: a dark flattened ellipse seen from above is a pool, whatever it is
  // meant to be. The floor's relief carries the levelling instead.

  // Pick marks down the north face, where the sun rakes across it.
  for (let index = 0; index < 14; index += 1) {
    const along = hash(index, 78, 11) - 0.5;
    const up = 0.15 + hash(index, 79, 11) * 0.6;
    const mark = box(group, `pick-${index}`, [0.035, 0.22 + (index % 3) * 0.1, 0.02], [along * (floorW + ledge), -depth * up, -floorD / 2 - 0.03], ctx.lib.sandCutBox, false);
    mark.setLocalEulerAngles(0, 0, -12 + (index % 4) * 8);
    count += 1;
  }
  return count;
};

const trench = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, depth, d] = spec.size;
  const wall = Math.min(0.55, Math.min(w, d) * 0.18);
  const floorW = w - wall * 2;
  const floorD = d - wall * 2;
  let count = 0;

  box(group, "floor", [floorW, 0.25, floorD], [0, -depth + 0.12, 0], ctx.lib.sandCutBox);
  strataRing(group, "walls", w, d, floorW, floorD, -depth, 0, ctx);
  count += 6;

  // The floor is trodden, not poured: overlapping patches of reworked sand at
  // slightly different levels, rubble from the last lift, and a plank walkway.
  const patches: readonly (readonly [number, number, number, number, number])[] = [
    [-floorW * 0.22, -floorD * 0.18, floorW * 0.44, floorD * 0.52, 0.05],
    [floorW * 0.24, floorD * 0.1, floorW * 0.38, floorD * 0.44, 0.03],
    [floorW * 0.02, floorD * 0.34, floorW * 0.32, floorD * 0.22, 0.075],
    [-floorW * 0.3, floorD * 0.3, floorW * 0.26, floorD * 0.24, 0.02],
  ];
  for (const [x, z, patchW, patchD, lift] of patches) {
    box(group, "trodden", [patchW, 0.09, patchD], [x, -depth + 0.24 + lift, z], ctx.lib.sandCutBox, false);
    count += 1;
  }
  for (let index = 0; index < 8; index += 1) {
    const across = hash(index, 80, 11) - 0.5;
    const along = hash(index, 81, 11) - 0.5;
    lump(
      ctx.app,
      group,
      `rubble-${index}`,
      [0.14 + (index % 3) * 0.05, 0.1, 0.13],
      [across * floorW * 0.8, -depth + 0.27, along * floorD * 0.7],
      ctx.lib.sandCutBox,
    );
    count += 1;
  }
  // Boards, not a deck. One plank across 70% of the floor was 10.3 m of single
  // board in a 14.7 m pit, which is not a board: boards have ends, joints and
  // small differences in level.
  const boardSpan = floorW * 0.7;
  const boardCount = 7;
  for (let index = 0; index < boardCount; index += 1) {
    const length = (boardSpan / boardCount) * (0.86 + hash(index, 63, 71) * 0.2);
    const x = -boardSpan / 2 + (boardSpan / boardCount) * (index + 0.5);
    box(
      group,
      `walkway-${index}`,
      [length, 0.06, 0.4 + hash(index, 64, 71) * 0.05],
      [x, -depth + 0.3 + (hash(index, 65, 71) - 0.5) * 0.014, floorD * 0.16],
      ctx.lib.timber,
      index % 2 === 0,
    );
    count += 1;
  }
  box(group, "walkway-plank", [floorW * 0.4, 0.05, 0.3], [floorW * 0.12, -depth + 0.29, -floorD * 0.2], ctx.lib.timber, false);
  count += 2;
  return count;
};

const revetment = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;

  // Timber shoring: the working face of a cut is held up with boards, walings
  // and props before anyone stands under it.
  //
  // Not a picket fence. The boards are different lengths, they lean back into
  // the face at slightly different angles, they are set with gaps where the
  // ground has run, and they are darker and rougher than the camp's timber: a
  // shored cut is a working surface, and a row of equal planks reads as a fence
  // standing in front of a wall.
  if (spec.variant === "timber") {
    let shored = 0;
    const boardWidth = 0.32;
    const boards = Math.max(2, Math.round(w / boardWidth));
    const rough = ctx.lib.timber.clone();
    rough.diffuse = new Color(0.62, 0.58, 0.52);
    rough.gloss = 0.12;
    rough.update();
    // One material per board, tinted a little: the boards in a shored cut were
    // cut at different times from different stock and have weathered
    // differently, and a single tone across the row is what made them read as a
    // fence. A material per board costs no draw call - each board is its own
    // mesh instance already - and the shader is compiled once.
    const toneCache = new Map<number, Material>();
    const boardTone = (index: number): Material => {
      const step = (index * 29) % 7;
      const cached = toneCache.get(step);
      if (cached !== undefined) return cached;
      const tone = rough.clone();
      const k = 0.86 + (step / 7) * 0.3;
      tone.diffuse = new Color(0.62 * k, 0.58 * k, 0.52 * k * 0.98);
      tone.update();
      toneCache.set(step, tone);
      return tone;
    };
    for (let index = 0; index < boards; index += 1) {
      const width = w / boards;
      const x = -w / 2 + width * (index + 0.5);
      // Each board is its own length: cut to what was needed, not to a rule.
      const length = h * (0.72 + ((index * 37) % 11) / 11 * 0.28);
      const lean = (((index * 53) % 7) / 7 - 0.5) * 3.2;
      const gap = index % 5 === 0 ? 0.06 : 0;
      // The texture has to start somewhere different on every board. Left at
      // the engine's 0..1 the whole run shows the same grain, the same knot and
      // the same dark streak at the same height, which is the one thing that
      // makes a row of planks read as wallpaper. The offset is in tiles and the
      // scale varies by a seventh either way, so no two boards line up and the
      // eye cannot find the repeat.
      const boardEntity = board(
        ctx.app,
        group,
        `board-${index}`,
        [width - 0.02 - gap, length, d * 0.9],
        [x, length / 2, -0.02 - (index % 3) * 0.01],
        boardTone(index),
        { u: ((index * 37) % 11) / 11, v: ((index * 53) % 7) / 7, scale: 0.86 + ((index * 17) % 9) / 9 * 0.28 },
      );
      boardEntity.setLocalEulerAngles(lean, 0, 0);
      shored += 1;
    }
    // Walers: the horizontal members that hold the boards against the face,
    // and the wedges behind them.
    for (const level of [0.18, 0.58, 0.86]) {
      box(group, "waling", [w, 0.13, 0.13], [0, h * level, d / 2 + 0.06], rough);
      shored += 1;
      const wedges = Math.max(2, Math.round(w / 2.2));
      for (let index = 0; index < wedges; index += 1) {
        const x = -w / 2 + (w * (index + 0.5)) / wedges;
        const wedge = box(group, "wedge", [0.09, 0.16, 0.07], [x, h * level + 0.14, d / 2 + 0.05], rough, false);
        wedge.setLocalEulerAngles(0, 0, ((index * 29) % 5) * 3 - 6);
        shored += 1;
      }
    }
    // Props raking back to a sole plate, and the pegs that pin them.
    const props = Math.max(1, Math.round(w / 3.2));
    for (let index = 0; index < props; index += 1) {
      const x = -w / 2 + (w * (index + 0.5)) / props;
      beam(group, "prop", [x, h * 0.82, d / 2 + 0.1], [x, 0.08, d / 2 + 1.3], 0.1, rough);
      box(group, "sole", [0.5, 0.08, 0.5], [x, 0.04, d / 2 + 1.25], rough, false);
      cylinder(group, "peg", 0.02, 0.18, [x + 0.1, h * 0.82, d / 2 + 0.12], rough, false);
      shored += 3;
    }
    return shored;
  }

  const courses = Math.max(1, Math.round(w / 2.4));
  for (let index = 0; index < courses; index += 1) {
    const width = w / courses;
    box(group, `wall-${index}`, [width, h, d], [-w / 2 + width * (index + 0.5), h / 2, 0], ctx.lib.mudbrick);
  }
  box(group, "cap", [w + 0.1, 0.12, d + 0.08], [0, h + 0.06, 0], ctx.lib.limestone);
  // Courses read as brick, not as a slab: a few proud bricks and one missing.
  const bricks = Math.max(3, Math.round(w / 1.1));
  for (let index = 0; index < bricks; index += 1) {
    const x = -w / 2 + (w * (index + 0.5)) / bricks;
    const y = 0.35 + (index % 3) * 0.42;
    box(group, `brick-${index}`, [0.42, 0.18, 0.06], [x, y, d / 2 + 0.03], ctx.lib.mudbrick, false);
  }
  box(group, "recess", [0.4, 0.2, 0.1], [-w / 4, h * 0.55, d / 2 - 0.02], ctx.lib.interior, false);
  return 3 + bricks;
};

const scaffold = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  const post = 0.13;
  const halfW = w / 2 - post / 2;
  const halfD = d / 2 - post / 2;
  let count = 0;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(group, "post", [post, h, post], [sx * halfW, h / 2, sz * halfD], ctx.lib.timber);
      count += 1;
    }
  }
  // A temporary frame is built of 10-13 cm stock: anything heavier is a
  // permanent structure, and it also fills a camera standing beside it.
  box(group, "beam-x-n", [w, 0.12, 0.12], [0, h - 0.06, -halfD], ctx.lib.timber);
  box(group, "beam-x-s", [w, 0.12, 0.12], [0, h - 0.06, halfD], ctx.lib.timber);
  box(group, "beam-z-w", [0.12, 0.12, d], [-halfW, h - 0.06, 0], ctx.lib.timber);
  box(group, "beam-z-e", [0.12, 0.12, d], [halfW, h - 0.06, 0], ctx.lib.timber);
  box(group, "rail-w", [0.09, 0.09, d], [-halfW, h * 0.55, 0], ctx.lib.timber);
  box(group, "rail-e", [0.09, 0.09, d], [halfW, h * 0.55, 0], ctx.lib.timber);
  count += 6;

  beam(group, "brace-n", [-halfW, 0.3, -halfD], [halfW, h * 0.6, -halfD], 0.065, ctx.lib.timber);
  beam(group, "brace-e", [halfW, 0.3, -halfD], [halfW, h * 0.6, halfD], 0.065, ctx.lib.timber);
  count += 2;

  const planks = Math.max(3, Math.round(w / 0.36));
  for (let index = 0; index < planks; index += 1) {
    const x = -w / 2 + (w * (index + 0.5)) / planks;
    box(group, "plank", [0.3, 0.05, d * 0.92], [x, h + 0.02, 0], ctx.lib.timber);
    count += 1;
  }

  // Hoist over the open cut: drum, rope and a spoil bucket hanging into the pit.
  const drum = cylinder(group, "drum", 0.16, 0.5, [0, h + 0.24, 0], ctx.lib.steel);
  drum.setLocalEulerAngles(0, 0, 90);
  beam(group, "hoist-rope", [0, h + 0.2, 0], [0, 1.1, 0], 0.03, ctx.lib.rope);
  cylinder(group, "bucket", 0.22, 0.34, [0, 0.92, 0], ctx.lib.steel);
  beam(group, "bucket-handle", [-0.18, 1.1, 0], [0.18, 1.1, 0], 0.03, ctx.lib.steel);
  count += 4;
  return count;
};

const ladder = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h] = spec.size;
  const lean = new Entity("lean");
  lean.setLocalEulerAngles(-9, 0, 0);
  group.addChild(lean);
  const rail = 0.07;
  box(lean, "rail-w", [rail, h, 0.09], [-w / 2, h / 2, 0], ctx.lib.timber);
  box(lean, "rail-e", [rail, h, 0.09], [w / 2, h / 2, 0], ctx.lib.timber);
  const rungs = Math.max(3, Math.floor(h / 0.32));
  for (let index = 1; index <= rungs; index += 1) {
    box(lean, "rung", [w, 0.055, 0.06], [0, (h * index) / (rungs + 1), 0], ctx.lib.timber);
  }
  return 2 + rungs;
};

const ropeBarrier = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h] = spec.size;
  const spans = Math.max(1, Math.round(w / 2.4));
  let count = 0;
  for (let index = 0; index <= spans; index += 1) {
    const x = -w / 2 + (w * index) / spans;
    cylinder(group, "post", 0.055, h, [x, h / 2, 0], ctx.lib.timber);
    count += 1;
  }
  for (const level of [0.92, 0.55]) {
    const y = h * level;
    for (let index = 0; index < spans; index += 1) {
      const x0 = -w / 2 + (w * index) / spans;
      const x1 = -w / 2 + (w * (index + 1)) / spans;
      const sag: Point = [(x0 + x1) / 2, y - 0.12, 0];
      beam(group, "rope-a", [x0, y, 0], sag, 0.028, ctx.lib.rope, false);
      beam(group, "rope-b", sag, [x1, y, 0], 0.028, ctx.lib.rope, false);
      count += 2;
    }
  }
  return count;
};

/**
 * A stake, as six sides rather than two hundred.
 *
 * The engine's cylinder is a thirty-two sided tube: right for a prop seen at arm's
 * length, wrong for a three and a half centimetre stake seen from ten metres,
 * where it spends two hundred triangles drawing a line two pixels wide. Six
 * sides read as round at that size, and the triangles it saves buy the flag a
 * wave and a hem, which is where the eye actually goes.
 */
const stakePrism = (
  ctx: StructureContext,
  group: Entity,
  name: string,
  radius: number,
  height: number,
  material: Material,
): number => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sides = 6;
  for (let i = 0; i < sides; i += 1) {
    const a = (i / sides) * Math.PI * 2;
    const b = ((i + 1) / sides) * Math.PI * 2;
    const ax = Math.cos(a) * radius, az = Math.sin(a) * radius;
    const bx = Math.cos(b) * radius, bz = Math.sin(b) * radius;
    const nx = Math.cos((a + b) / 2), nz = Math.sin((a + b) / 2);
    const base = positions.length / 3;
    positions.push(ax, 0, az, bx, 0, bz, bx, height, bz, ax, height, az);
    for (let k = 0; k < 4; k += 1) normals.push(nx, 0, nz);
    uvs.push(i / sides, 0, (i + 1) / sides, 0, (i + 1) / sides, 1, i / sides, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    // The top, so a stake seen from above is not a hole.
    const cap = positions.length / 3;
    positions.push(0, height, 0, ax, height, az, bx, height, bz);
    for (let k = 0; k < 3; k += 1) normals.push(0, 1, 0);
    uvs.push(0.5, 0.5, 0, 0, 1, 0);
    indices.push(cap, cap + 1, cap + 2);
  }
  meshEntity(ctx.app, group, name, { positions, normals, uvs, indices }, material);
  return 1;
};

/**
 * A flag on a stake: cloth, not a card.
 *
 * A flat quad on a stick reads as a sign, not as cloth, because cloth in a
 * breeze is never flat - it ripples away from its hoist and its free edge curls.
 * Three by two is enough to carry the wave, and a hem along the fly edge gives
 * the curl something to end in.
 */
const flagCloth = (ctx: StructureContext, group: Entity, name: string, w: number, h: number, position: Point): number => {
  const nx = 3;
  const ny = 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const point = (ix: number, iy: number): readonly [number, number, number] => {
    const u = ix / nx;
    const v = iy / ny;
    // Away from the hoist the cloth lifts and curls; along it there is nothing.
    const wave = 0.016 * Math.sin(u * Math.PI * 1.6) * (0.3 + 0.7 * v);
    const curl = 0.022 * u * u;
    return [position[0] + w * (u - 0.5), position[1] + h * (v - 0.5) + curl, position[2] + wave];
  };
  for (let iy = 0; iy <= ny; iy += 1) {
    for (let ix = 0; ix <= nx; ix += 1) {
      const [x, y, z] = point(ix, iy);
      positions.push(x, y, z);
      normals.push(0, 0, 1);
      uvs.push(ix / nx, iy / ny);
    }
  }
  for (let iy = 0; iy < ny; iy += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      const a = iy * (nx + 1) + ix;
      indices.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  }
  // The hem, along the fly edge and the two ends of it.
  for (const iy of [0, ny]) {
    const base = positions.length / 3;
    for (let ix = 0; ix <= nx; ix += 1) {
      const [x, y, z] = point(ix, iy);
      positions.push(x, y, z);
      normals.push(0, iy === 0 ? -1 : 1, 0);
      uvs.push(ix / nx, 0);
      positions.push(x, y + (iy === 0 ? -0.012 : 0.012), z);
      normals.push(0, iy === 0 ? -1 : 1, 0);
      uvs.push(ix / nx, 0.1);
    }
    for (let ix = 0; ix < nx; ix += 1) {
      const a = base + ix * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  const cloth = ctx.lib.accent.clone();
  cloth.cull = CULLFACE_NONE;
  cloth.update();
  meshEntity(ctx.app, group, name, { positions, normals, uvs, indices }, cloth);
  return 1;
};

const stake = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [, h] = spec.size;
  stakePrism(ctx, group, "stake", 0.035, h, ctx.lib.timber);
  if (spec.variant === "flag") {
    flagCloth(ctx, group, "flag", 0.24, 0.14, [0.13, h - 0.1, 0]);
  } else {
    box(group, "cap", [0.11, 0.16, 0.03], [0, h - 0.08, 0], ctx.lib.accent, false);
  }
  return 2;
};


/**
 * A canvas roof as cloth rather than as two boards. The ridge sags between the
 * end poles, the panels fall from it to the hem, and a shallow ripple across
 * the weave keeps the surface from reading as a flat plane under a low sun.
 *
 * The cloth is drawn double-sided: a roof is seen from underneath whenever
 * anyone walks into the tent, and a culled panel leaves a hole in the
 * silhouette that no amount of lighting hides.
 */
/** Which free edge of a cloth sheet a hem runs along. */
type ClothEdge = "n" | "s" | "e" | "w";

/**
 * A sheet of cloth, with a hem on whichever of its edges are free.
 *
 * The tent roof and the canopy roof were the same forty lines twice, differing
 * only in the height function and the grid, and both ended in a bare line where
 * the canvas stopped. A sheet with no thickness ends in a line and a line
 * catches no light: the edge is a cut in the picture rather than the edge of a
 * thing. A hem is the cloth turned back on itself, standing proud of the sheet
 * and hanging a little below it, so what the eye reads is the face of that turn.
 *
 * An edge that meets a wall or a pole is not hemmed: there is nothing to see
 * there, and a hem in a joint is geometry that only ever costs.
 */
const clothSheet = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  d: number,
  nx: number,
  nz: number,
  heightAt: (x: number, z: number) => number,
  hems: readonly ClothEdge[],
  hemStep: number,
): number => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= nz; iz += 1) {
    const z = -d / 2 + (d * iz) / nz;
    for (let ix = 0; ix <= nx; ix += 1) {
      const x = -w / 2 + (w * ix) / nx;
      positions.push(x, heightAt(x, z), z);
      uvs.push(ix / nx, iz / nz);
      const epsilon = 0.05;
      const dx = heightAt(x + epsilon, z) - heightAt(x - epsilon, z);
      const dz = heightAt(x, z + epsilon) - heightAt(x, z - epsilon);
      const length = Math.hypot(dx, 2 * epsilon, dz);
      normals.push(-dx / length, (2 * epsilon) / length, -dz / length);
    }
  }
  for (let iz = 0; iz < nz; iz += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      const a = iz * (nx + 1) + ix;
      const b = a + 1;
      const c = a + nx + 1;
      const corner = c + 1;
      indices.push(a, c, b, b, c, corner);
    }
  }

  for (const edge of hems) {
    const along = edge === "n" || edge === "s" ? nx : nz;
    const stations = Math.max(2, Math.floor(along / hemStep));
    const base = positions.length / 3;
    for (let i = 0; i <= stations; i += 1) {
      const t = i / stations;
      const x = edge === "w" ? -w / 2 : edge === "e" ? w / 2 : -w / 2 + w * t;
      const z = edge === "n" ? -d / 2 : edge === "s" ? d / 2 : -d / 2 + d * t;
      const y = heightAt(x, z);
      const ox = edge === "w" ? -0.022 : edge === "e" ? 0.022 : 0;
      const oz = edge === "n" ? -0.022 : edge === "s" ? 0.022 : 0;
      positions.push(x, y, z);
      normals.push(ox === 0 ? 0 : Math.sign(ox), 0, oz === 0 ? 0 : Math.sign(oz));
      uvs.push(t, 1);
      positions.push(x + ox, y - 0.038, z + oz);
      normals.push(ox === 0 ? 0 : Math.sign(ox), 0, oz === 0 ? 0 : Math.sign(oz));
      uvs.push(t, 0);
    }
    for (let i = 0; i < stations; i += 1) {
      const a = base + i * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }

  const cloth = ctx.lib.canvas.clone();
  cloth.cull = CULLFACE_NONE;
  cloth.update();
  meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices }, cloth);
  return 1;
};

/**
 * The tent's roof: a ridge that sags between the poles, panels falling to the
 * hem, and folds big enough to catch the sun. Hemmed along both eaves, which
 * are the two edges of it that are free.
 */
const clothRoof = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  h: number,
  d: number,
  eave: number,
): number => {
  const heightAt = (x: number, z: number): number => {
    const across = 1 - Math.min(1, Math.abs(x) / (w / 2));
    const ridge = eave - 0.05 + (h - eave + 0.05) * Math.pow(across, 0.8);
    // The sag is between the poles at each end, so it is zero at z = +-d/2.
    const sag = 0.12 * Math.sin((z / d + 0.5) * Math.PI) * (0.35 + across * 0.65);
    // Three or four large folds rather than a uniform ripple: a ripple reads
    // as noise at this size, a fold catches the sun and says cloth.
    const fold =
      0.085 * Math.cos(x * 2.1 + z * 1.2) * across + 0.05 * Math.cos(z * 1.6 - x * 0.5) * (0.4 + across * 0.6);
    return ridge - sag + fold;
  };
  return clothSheet(ctx, parent, name, w, d, 16, 14, heightAt, ["w", "e"], 2);
};


/**
 * The closed end of a tent: the triangle between the two eave corners and the
 * ridge, in the same double-sided cloth as the roof. Without it the end of the
 * tent is a hole showing the dark interior, which reads as a bug rather than as
 * a tent with its door at the other end.
 */
const clothGable = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  h: number,
  z: number,
  eave: number,
): number => {
  const steps = 10;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  // Rows from the eave up to the ridge, each row narrowing toward the peak.
  for (let row = 0; row <= steps; row += 1) {
    const t = row / steps;
    const halfWidth = (w / 2) * (1 - t);
    const y = eave - 0.05 + (h - eave + 0.05) * t;
    for (let column = 0; column <= 1; column += 1) {
      const x = column === 0 ? -halfWidth : halfWidth;
      positions.push(x, y, z);
      normals.push(0, 0, z < 0 ? 1 : -1);
      uvs.push(column, t);
    }
  }
  for (let row = 0; row < steps; row += 1) {
    const a = row * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const cloth = ctx.lib.canvas.clone();
  cloth.cull = CULLFACE_NONE;
  cloth.update();
  meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices }, cloth);
  return 1;
};


/**
 * A side wall as cloth: it sags inward between the poles and hangs heavier at
 * the hem, which is what separates a canvas wall from a painted panel.
 */
const clothWall = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  height: number,
  z: number,
): number => {
  const nx = 14;
  const ny = 6;
  const outward = z < 0 ? -1 : 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= ny; iy += 1) {
    const y = (height * iy) / ny;
    for (let ix = 0; ix <= nx; ix += 1) {
      const x = -w / 2 + (w * ix) / nx;
      const sag = 0.045 * Math.sin((y / height) * Math.PI) * (1 - Math.abs(x) / (w / 2));
      const fold = 0.018 * Math.cos(x * 2.7 + y * 0.8);
      positions.push(x, y, z + outward * (sag + fold));
      normals.push(0, 0, outward);
      uvs.push(ix / nx, iy / ny);
    }
  }
  for (let iy = 0; iy < ny; iy += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      const a = iy * (nx + 1) + ix;
      const b = a + 1;
      const c = a + nx + 1;
      const corner = c + 1;
      indices.push(a, c, b, b, c, corner);
    }
  }
  // The hem at the foot: the cloth turned under and standing proud of the wall
  // by two centimetres. This is the edge that meets the ground and it is the
  // first line the eye finds on a tent, so it is the one that most needs a face
  // rather than a cut.
  {
    const base = positions.length / 3;
    const step = 2;
    const stations = Math.floor(nx / step);
    for (let i = 0; i <= stations; i += 1) {
      const x = -w / 2 + (w * (i * step)) / nx;
      const fold = 0.018 * Math.cos(x * 2.7);
      positions.push(x, 0, z + outward * fold);
      normals.push(0, 0, outward);
      uvs.push(i / stations, 0);
      positions.push(x, 0.055, z + outward * (fold + 0.02));
      normals.push(0, 0, outward);
      uvs.push(i / stations, 0.06);
    }
    for (let i = 0; i < stations; i += 1) {
      const a = base + i * 2;
      indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
  }
  const cloth = ctx.lib.canvas.clone();
  cloth.cull = CULLFACE_NONE;
  cloth.update();
  meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices }, cloth);
  return 1;
};

/**
 * The thickness of the canvas at the door.
 *
 * Two jambs and a head, each a strip of cloth turned inward from the opening
 * edge, so the opening has sides for the light to fall on. Cheap by design: the
 * door is the one place on a tent where the eye is looking for depth, and this
 * is the smallest amount of geometry that gives it any.
 */
const clothReveal = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  d: number,
  height: number,
): number => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const depth = 0.035;
  const z = d / 2 - 0.025;
  const steps = 3;
  for (const side of [-1, 1]) {
    const base = positions.length / 3;
    for (let i = 0; i <= steps; i += 1) {
      const y = (height * i) / steps;
      const x = (side * w) / 2;
      positions.push(x, y, z);
      normals.push(-side, 0, 0);
      uvs.push(0, i / steps);
      positions.push(x - side * depth, y, z - depth);
      normals.push(-side, 0, 0);
      uvs.push(0.1, i / steps);
    }
    for (let i = 0; i < steps; i += 1) {
      const a = base + i * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  // The head of the opening: the underside of the cloth where the door stops.
  {
    const base = positions.length / 3;
    const nx = 8;
    for (let i = 0; i <= nx; i += 1) {
      const x = -w / 2 + (w * i) / nx;
      positions.push(x, height, z);
      normals.push(0, -1, 0);
      uvs.push(i / nx, 0);
      positions.push(x, height - depth, z - depth);
      normals.push(0, -1, 0);
      uvs.push(i / nx, 0.1);
    }
    for (let i = 0; i < nx; i += 1) {
      const a = base + i * 2;
      indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
  }
  const cloth = ctx.lib.canvas.clone();
  cloth.cull = CULLFACE_NONE;
  cloth.update();
  meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices }, cloth);
  return 1;
};

const tent = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  // A real pitch: the walls stop at 42% of the height so the roof has a
  // ridge to fall from, rather than a sheet tilted over a tall box.
  const eave = h * 0.42;
  let count = 0;

  // The inside of a tent with its door open is dim, not black: daylight bounces
  // in through the door and lights the canvas from within. A near-black
  // interior reads as a hole in the world, which is what a void looks like.
  box(group, "inside", [w - 0.12, eave + 0.1, d - 0.25], [0, (eave + 0.1) / 2, 0], ctx.lib.tentInterior, false);
  // Something inside for the eye to find depth on, and a light to make it.
  box(group, "inside-crate", [0.55, 0.4, 0.45], [w * 0.22, 0.2, -d * 0.2], ctx.lib.timber, false);
  const tentLight = new Entity("tent-light");
  tentLight.addComponent("light", {
    type: "omni",
    color: new Color(1, 0.86, 0.66),
    intensity: 0.9,
    range: 4.2,
    castShadows: false,
  });
  tentLight.setLocalPosition(0, eave * 0.85, 0);
  group.addChild(tentLight);
  box(group, "groundsheet", [w - 0.5, 0.02, d - 0.5], [0, 0.02, 0], ctx.lib.tarp, false);

  // Walls reach past the hem so the cloth overlaps them: a sagging roof must
  // not be able to open a seam against a straight wall.
  const wallHeight = eave + 0.12;
  count += clothWall(ctx, group, "wall-n", w, wallHeight, -d / 2 + 0.025);
  count += clothWall(ctx, group, "wall-s", w, wallHeight, d / 2 - 0.025);
  // The roof overhangs both gable ends: a real tent does, and it removes the
  // possibility of a gap between the roof surface and the end wall.
  count += clothRoof(ctx, group, "roof", w + 0.14, h, d + 0.5, wallHeight);
  // The far end is closed; the near end stays open as the door.
  count += clothGable(ctx, group, "gable", w, h, -d / 2 + 0.03, wallHeight);
  // The door has a thickness. Left as an unbuilt gable it is a hole cut in two
  // sheets, and a hole cut in a sheet has no jamb: the eye finds the edge of the
  // canvas at exactly nothing. Three centimetres of cloth turned inward at each
  // side gives the opening two faces and a shadowed edge, which is what makes it
  // read as a way in rather than a missing wall.
  count += clothReveal(ctx, group, "door-reveal", w, d, wallHeight);
  // The ridge rides on a pole at each end, which is what the sag hangs from.
  for (const sz of [-1, 1]) {
    beam(group, "ridge-pole", [0, h + 0.04, sz * (d / 2 - 0.1)], [0, 0.02, sz * (d / 2 - 0.1)], 0.035, ctx.lib.timber);
    count += 1;
  }
  box(group, "ridge", [w - 0.1, 0.05, 0.05], [0, h + 0.04, 0], ctx.lib.timber);
  count += 2;

  for (const sx of [-1, 1]) {
    beam(group, "guy-n", [sx * (w / 2), h - 0.02, 0], [sx * (w / 2 + 0.9), 0.05, -0.7], 0.02, ctx.lib.rope, false);
    beam(group, "guy-s", [sx * (w / 2), h - 0.02, 0], [sx * (w / 2 + 0.9), 0.05, 0.7], 0.02, ctx.lib.rope, false);
    count += 2;
  }
  return count;
};


/**
 * A canopy roof: canvas stretched between four posts, sagging in the middle
 * and dipping between the ties at the edge. A flat slab on posts reads as a
 * table, which is the one thing a mess canopy must not look like.
 */
const canopyRoof = (ctx: StructureContext, parent: Entity, name: string, w: number, h: number, d: number): number => {
  const heightAt = (x: number, z: number): number => {
    const nxNorm = (2 * x) / w;
    const nzNorm = (2 * z) / d;
    const sag = 0.14 * (1 - nxNorm * nxNorm) * (1 - nzNorm * nzNorm);
    const fold = 0.03 * Math.cos(x * 1.7 + z * 1.1) * (1 - Math.abs(nxNorm));
    // The edge dips between the posts rather than running dead straight.
    const scallop = 0.05 * Math.cos(nxNorm * Math.PI * 1.5) * Math.max(0, Math.abs(nzNorm) - 0.55) * 2;
    return h + 0.02 - sag - scallop + fold;
  };
  // All four edges of a canopy roof are free: it is stretched between four
  // posts and there is no wall under any side of it, which is the whole
  // difference between a canopy and a shed.
  return clothSheet(ctx, parent, name, w, d, 16, 16, heightAt, ["n", "s", "e", "w"], 3);
};

const canopy = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  const post = 0.12;
  let count = 0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(group, "post", [post, h, post], [sx * (w / 2 - post), h / 2, sz * (d / 2 - post)], ctx.lib.timber);
      count += 1;
    }
  }
  count += canopyRoof(ctx, group, "roof", w + 0.4, h, d + 0.4);
  box(group, "valance-n", [w + 0.4, 0.26, 0.03], [0, h - 0.1, -d / 2 - 0.2], ctx.lib.canvas, false);
  box(group, "valance-s", [w + 0.4, 0.26, 0.03], [0, h - 0.1, d / 2 + 0.2], ctx.lib.canvas, false);
  box(group, "wall-w", [0.03, h - 0.1, d], [-w / 2 + 0.02, (h - 0.1) / 2, 0], ctx.lib.canvas, false);
  count += 4;
  return count;
};

const crate = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  box(group, "body", [w, h, d], [0, h / 2, 0], ctx.lib.timber);
  box(group, "rim", [w + 0.03, 0.07, d + 0.03], [0, h - 0.035, 0], ctx.lib.timber);
  for (const sx of [-1, 1]) {
    box(group, "batten", [0.07, h, d + 0.02], [sx * (w / 2 - 0.05), h / 2, 0], ctx.lib.timber);
  }
  box(group, "stencil", [w * 0.42, 0.13, 0.02], [0, h * 0.6, d / 2 + 0.02], ctx.lib.accent, false);
  return 5;
};

const table = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  box(group, "top", [w, 0.07, d], [0, h, 0], ctx.lib.timber);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(group, "leg", [0.07, h, 0.07], [sx * (w / 2 - 0.1), h / 2, sz * (d / 2 - 0.1)], ctx.lib.timber);
    }
  }
  box(group, "paper-a", [0.42, 0.01, 0.3], [-w * 0.18, h + 0.04, 0.02], ctx.lib.paper, false);
  box(group, "paper-b", [0.36, 0.01, 0.26], [-w * 0.12, h + 0.05, 0.04], ctx.lib.paper, false);
  cylinder(group, "mug", 0.045, 0.1, [w * 0.26, h + 0.08, -0.08], ctx.lib.steel, false);
  box(group, "case", [0.34, 0.12, 0.24], [w * 0.2, h + 0.09, 0.16], ctx.lib.steel, false);
  return 9;
};

const lamp = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [, h] = spec.size;
  let count = 0;
  for (let index = 0; index < 3; index += 1) {
    const angle = (index / 3) * Math.PI * 2;
    beam(group, "leg", [0, h * 0.3, 0], [Math.cos(angle) * 0.55, 0, Math.sin(angle) * 0.55], 0.045, ctx.lib.steel);
    count += 1;
  }
  cylinder(group, "post", 0.045, h * 0.75, [0, h * 0.65, 0], ctx.lib.steel);
  box(group, "arm", [0.46, 0.06, 0.06], [0.18, h - 0.04, 0], ctx.lib.steel);
  box(group, "head", [0.26, 0.18, 0.2], [0.38, h - 0.14, 0], ctx.lib.steel);
  box(group, "glow", [0.2, 0.1, 0.15], [0.38, h - 0.25, 0], ctx.lib.lamp, false);
  count += 5;

  if (spec.variant === "lit") {
    const light = new Entity("lamp-light");
    light.addComponent("light", {
      type: "omni",
      color: new Color(1, 0.8, 0.55),
      intensity: 1.6,
      range: 11,
      castShadows: false,
    });
    light.setLocalPosition(0.38, h - 0.3, 0);
    group.addChild(light);
    count += 1;
  }
  return count;
};

/**
 * A slab with its front edges chamfered.
 *
 * A box's front face meets its sides at ninety degrees, and a ninety degree
 * edge catches no light: under a low sun the whole front of a sign reads as one
 * flat tone with a hard outline, which is the thing that says "primitive" about
 * an otherwise ordinary object. Two centimetres of chamfer is enough for the
 * sun to find one lit plane and one dark one along every edge, and it is eight
 * triangles.
 */
const chamferedSlab = (
  ctx: StructureContext,
  parent: Entity,
  name: string,
  w: number,
  h: number,
  thickness: number,
  chamfer: number,
  position: Point,
  material: Material,
): number => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quad = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    n: readonly [number, number, number],
  ): void => {
    const base = positions.length / 3;
    for (const p of [a, b, c, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const hw = w / 2;
  const hh = h / 2;
  const t = thickness / 2;
  const c = chamfer;
  // front (inset), chamfer ring, sides, back
  quad([-hw + c, -hh + c, t], [hw - c, -hh + c, t], [hw - c, hh - c, t], [-hw + c, hh - c, t], [0, 0, 1]);
  quad([-hw, -hh, t - c], [hw, -hh, t - c], [hw - c, -hh + c, t], [-hw + c, -hh + c, t], [0, -0.7071, 0.7071]);
  quad([hw, -hh, t - c], [hw, hh, t - c], [hw - c, hh - c, t], [hw - c, -hh + c, t], [0.7071, 0, 0.7071]);
  quad([hw, hh, t - c], [-hw, hh, t - c], [-hw + c, hh - c, t], [hw - c, hh - c, t], [0, 0.7071, 0.7071]);
  quad([-hw, hh, t - c], [-hw, -hh, t - c], [-hw + c, -hh + c, t], [-hw + c, hh - c, t], [-0.7071, 0, 0.7071]);
  quad([-hw, -hh, -t], [hw, -hh, -t], [hw, -hh, t - c], [-hw, -hh, t - c], [0, -1, 0]);
  quad([hw, -hh, -t], [hw, hh, -t], [hw, hh, t - c], [hw, -hh, t - c], [1, 0, 0]);
  quad([hw, hh, -t], [-hw, hh, -t], [-hw, hh, t - c], [hw, hh, t - c], [0, 1, 0]);
  quad([-hw, hh, -t], [-hw, -hh, -t], [-hw, -hh, t - c], [-hw, hh, t - c], [-1, 0, 0]);
  quad([-hw, -hh, -t], [-hw, hh, -t], [hw, hh, -t], [hw, -hh, -t], [0, 0, -1]);
  const node = meshEntity(ctx.app, parent, name, { positions, normals, uvs, indices }, material);
  node.setLocalPosition(position[0], position[1], position[2]);
  return 1;
};

const sign = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;

  // A sealed doorway: the reason the trench is worth walking into.
  if (spec.variant === "doorway") {
    let nodes = 0;
    box(group, "face", [w * 2.4, h, d], [0, h / 2, 0], ctx.lib.mudbrick);
    nodes += 1;
    box(group, "opening", [w * 0.9, h * 0.78, d * 0.5], [0, h * 0.39, d / 2 - d * 0.2], ctx.lib.interior, false);
    nodes += 1;
    for (const side of [-1, 1]) {
      box(group, "jamb", [0.2, h * 0.86, 0.26], [side * w * 0.55, h * 0.43, d / 2], ctx.lib.limestone);
      nodes += 1;
    }
    box(group, "lintel", [w * 1.35, 0.24, 0.28], [0, h * 0.9, d / 2], ctx.lib.limestone);
    nodes += 1;
    // Blocking stones, courses offset like real masonry, a couple missing.
    for (let row = 0; row < 4; row += 1) {
      const blocks = 3;
      for (let column = 0; column < blocks; column += 1) {
        if ((row === 1 && column === 2) || (row === 3 && column === 0)) continue;
        const width = (w * 0.9) / blocks;
        const x = -w * 0.45 + width * (column + 0.5) + (row % 2 === 0 ? 0 : width * 0.15);
        box(group, "blocking", [width - 0.04, h * 0.17, 0.12], [x, h * 0.09 + row * h * 0.19, d / 2 + 0.04], ctx.lib.limestone);
        nodes += 1;
      }
    }
    box(group, "lamp", [0.16, 0.1, 0.1], [w * 0.5, h * 0.72, d / 2 + 0.16], ctx.lib.lamp, false);
    nodes += 1;
    return nodes;
  }

  chamferedSlab(ctx, group, "board", w, h * 0.6, 0.05, 0.022, [0, h * 0.62, 0], ctx.lib.canvas);
  // The stripe sits in the board rather than on it: standing a bar a centimetre
  // proud of a five centimetre slab reads as a second object glued on, and at
  // this size the shadow it casts is wider than the bar.
  box(group, "stripe", [w - 0.02, 0.09, 0.02], [0, h * 0.78, 0.017], ctx.lib.accent, false);
  for (const sx of [-1, 1]) {
    box(group, "post", [0.07, h * 0.65, 0.07], [sx * (w / 2 - 0.12), h * 0.32, 0], ctx.lib.timber);
  }
  box(group, "foot", [w, 0.08, d], [0, 0.04, 0], ctx.lib.timber, false);
  return 5;
};

/**
 * One heap of tipped spoil.
 *
 * Tip a barrow out and the material runs down until it reaches its angle of
 * repose, about 35 degrees for damp sand and gravel. That gives a heap with a
 * slightly concave slope, a rim that is never a circle, and a toe that spills
 * further on one side than the other. Overlapping spheres gave a smooth brown
 * loaf, which is what the frame showed.
 *
 * Two meshes: the heap, and the detail on it. The heap carries the shape, the
 * clods, gravel and drag marks carry what the heap is made of — at the size this
 * sits in the frame, a smooth slope reads as a loaf whatever its silhouette.
 */
const spoilCone = (
  ctx: StructureContext,
  group: Entity,
  name: string,
  radius: number,
  height: number,
  position: readonly [number, number, number],
  yaw: number,
  seed: number,
): Entity => {
  const rings = 14;
  const segments = 40;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Deterministic jitter: the same heap every run, so a frame can be compared
  // with the one before it.
  const hash = (n: number): number => {
    const s = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (a: number, ring: number): number =>
    Math.sin(a * 3.1 + seed) * 0.06 + Math.sin(a * 7.7 + ring * 1.3 + seed) * 0.035 + Math.sin(a * 17.3 + seed * 2.1) * 0.015;

  // A barrow load is tipped out, not poured to a point. It keeps a flat crown
  // where the last of it slid off — the tip of a heap is the one thing that
  // never comes to a point — and the slope runs out flat where it meets the
  // ground, so the toe is a line the eye can find instead of the heap melting
  // into the sand.
  const crownRadius = 0.3;
  const flare = 0.2;
  const profile = (level: number): { readonly y: number; readonly r: number } => {
    // The top eight per cent is the crown: no rise, a little spread.
    const t = Math.max(0, (level - 0.08) / 0.92);
    const y = height * (1 - Math.pow(t, 1.35));
    // The slope is steepest under the crown and flattens all the way to the
    // toe: a heap pours out from the top down, so the angle of the face runs
    // from 67 degrees at the shoulder to 29 at the ground. Measured on the ring
    // heights, not guessed.
    const spill = t > 0.72 ? Math.pow((t - 0.72) / 0.28, 2) * flare : 0;
    const r = radius * (crownRadius + (1 - crownRadius) * Math.pow(t, 1.6) * (1 + spill));
    return { y, r };
  };
  const wobbleAt = (angle: number, level: number): number => 1 + noise(angle, Math.round(level * rings));
  const surfacePoint = (angle: number, level: number): readonly [number, number, number] => {
    const { y, r } = profile(level);
    const rr = r * wobbleAt(angle, level);
    return [Math.cos(angle) * rr, y, Math.sin(angle) * rr];
  };

  for (let ring = 0; ring <= rings; ring += 1) {
    const level = ring / rings;
    const { y, r } = profile(level);
    // The bottom ring sits below the ground so the toe has no gap to the sand.
    const drop = ring === rings ? -0.05 : 0;
    for (let segment = 0; segment <= segments; segment += 1) {
      const angle = (segment / segments) * Math.PI * 2;
      const rr = r * wobbleAt(angle, level);
      positions.push(Math.cos(angle) * rr, y + drop, Math.sin(angle) * rr);
      normals.push(0, 1, 0);
      uvs.push((Math.cos(angle) * rr) / 1.2, (Math.sin(angle) * rr) / 1.2);
      // One colour for the whole heap is a plastic bag of one colour. The loads
      // went down in runs, the barrow's edge and the rake dragged lines down the
      // fall, and the toe is damper than the crown.
      const drag =
        Math.sin(angle * 23 + seed) * 0.5 + Math.sin(angle * 41 + seed * 1.7) * 0.3 + Math.sin(angle * 67 + seed * 0.3) * 0.2;
      const load = Math.sin(angle * 5.3 + level * 6.1 + seed) * 0.5 + Math.sin(angle * 2.1 - level * 3.7 + seed * 2.3) * 0.5;
      const damp = level > 0.8 ? -(level - 0.8) * 0.35 : 0;
      const dry = level < 0.1 ? (0.1 - level) * 0.6 : 0;
      const shade = 1 + drag * 0.055 + load * 0.045 + damp + dry;
      colors.push(shade, shade * 0.995, shade * 0.985);
    }
  }
  // Both ends are closed. The top ring is nineteen vertices with no face
  // across it, so a camera above the pile looks into an interior that no light
  // reaches: every heap read as a black hole in the ground. The base is under
  // the ground and closed for the same reason - it costs one vertex.
  const topCentre = positions.length / 3;
  positions.push(0, height, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  const bottomRing = rings * (segments + 1);
  const bottomCentre = positions.length / 3;
  positions.push(0, 0, 0);
  normals.push(0, -1, 0);
  uvs.push(0.5, 0.5);
  for (let ring = 0; ring < rings; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const a = ring * (segments + 1) + segment;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      // Wound the same way round as the normals computed below. The other way
      // round is a heap lit from behind, which renders black.
      indices.push(a, b, c, b, d, c);
    }
  }
  for (let segment = 0; segment < segments; segment += 1) {
    // Fans, wound so the top faces up and the base faces down.
    indices.push(topCentre, segment + 1, segment);
    indices.push(bottomCentre, bottomRing + segment, bottomRing + segment + 1);
  }
  // Normals accumulated from the triangles that actually use each vertex.
  // Reading them off consecutive entries of the position array instead — as
  // this did — averages unrelated corners of the grid, and the heap comes out
  // unlit whatever the winding is.
  for (let index = 0; index < positions.length; index += 3) {
    normals[index] = 0;
    normals[index + 1] = 0;
    normals[index + 2] = 0;
  }
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const ia = (indices[triangle] ?? 0) * 3;
    const ib = (indices[triangle + 1] ?? 0) * 3;
    const ic = (indices[triangle + 2] ?? 0) * 3;
    const ux = (positions[ib] ?? 0) - (positions[ia] ?? 0);
    const uy = (positions[ib + 1] ?? 0) - (positions[ia + 1] ?? 0);
    const uz = (positions[ib + 2] ?? 0) - (positions[ia + 2] ?? 0);
    const vx = (positions[ic] ?? 0) - (positions[ia] ?? 0);
    const vy = (positions[ic + 1] ?? 0) - (positions[ia + 1] ?? 0);
    const vz = (positions[ic + 2] ?? 0) - (positions[ia + 2] ?? 0);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const vertex of [ia, ib, ic]) {
      normals[vertex] = (normals[vertex] ?? 0) + nx;
      normals[vertex + 1] = (normals[vertex + 1] ?? 0) + ny;
      normals[vertex + 2] = (normals[vertex + 2] ?? 0) + nz;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const len = Math.hypot(normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0) || 1;
    normals[index] = (normals[index] ?? 0) / len;
    normals[index + 1] = (normals[index + 1] ?? 0) / len;
    normals[index + 2] = (normals[index + 2] ?? 0) / len;
  }

  // The detail mesh: clods, gravel, the toe apron and the drag marks, all in one
  // buffer so the whole heap is two draw calls instead of two hundred.
  const dPositions: number[] = [];
  const dNormals: number[] = [];
  const dUvs: number[] = [];
  const dColors: number[] = [];
  const dIndices: number[] = [];

  // One clod: a box with its eight corners pushed about, so it is angular at ten
  // centimetres and has flat faces for the sun to catch. Winding is checked
  // against the face's own normal rather than assumed, because a clod lit from
  // the inside is a black speck.
  const clod = (
    centre: readonly [number, number, number],
    size: readonly [number, number, number],
    turn: number,
    shade: number,
  ): void => {
    const base = dPositions.length / 3;
    const jitter: number[] = [];
    for (let corner = 0; corner < 8; corner += 1) jitter.push(0.66 + hash(base * 3.7 + corner * 1.3) * 0.62);
    const corner = (index: number): readonly [number, number, number] => {
      const j = jitter[index] ?? 1;
      const lx = ((index & 1) === 0 ? -1 : 1) * size[0] * 0.5 * j;
      const ly = ((index & 2) === 0 ? -1 : 1) * size[1] * 0.5 * j;
      const lz = ((index & 4) === 0 ? -1 : 1) * size[2] * 0.5 * j;
      return [centre[0] + lx * Math.cos(turn) + lz * Math.sin(turn), centre[1] + ly, centre[2] - lx * Math.sin(turn) + lz * Math.cos(turn)];
    };
    const quads: readonly (readonly [number, number, number, number])[] = [
      [0, 2, 6, 4],
      [1, 5, 7, 3],
      [0, 4, 5, 1],
      [2, 3, 7, 6],
      [0, 1, 3, 2],
      [4, 6, 7, 5],
    ];
    for (const quad of quads) {
      const p0 = corner(quad[0]);
      const p1 = corner(quad[1]);
      const p2 = corner(quad[2]);
      const p3 = corner(quad[3]);
      const points = [p0, p1, p2, p3] as const;
      const ux = p1[0] - p0[0];
      const uy = p1[1] - p0[1];
      const uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0];
      const vy = p2[1] - p0[1];
      const vz = p2[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      // Outward from the clod's own centre, or the face is inside out.
      const outward = (p0[0] - centre[0]) * nx + (p0[1] - centre[1]) * ny + (p0[2] - centre[2]) * nz < 0;
      const order = outward ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      const sign = outward ? 1 : -1;
      for (const index of order) {
        const point = points[index] ?? p0;
        dPositions.push(point[0], point[1], point[2]);
        dNormals.push(nx * sign, ny * sign, nz * sign);
        dUvs.push((point[0] + point[2]) / 1.2, point[1] / 1.2);
        const face = 0.94 + hash(base + index * 2.1) * 0.12;
        dColors.push(shade * face, shade * face * 0.99, shade * face * 0.975);
      }
      const at = dPositions.length / 3 - 6;
      for (let index = 0; index < 6; index += 1) dIndices.push(at + index);
    }
  };

  // Clods: bigger and denser towards the toe, where the load ran out, and a few
  // sitting proud on the crown.
  const clods = Math.round(16 + radius * radius * 7);
  for (let index = 0; index < clods; index += 1) {
    const angle = hash(index * 3.1 + 1) * Math.PI * 2;
    const level = Math.min(0.99, 0.1 + Math.pow(hash(index * 5.7 + 2), 0.55) * 0.92);
    const [cx, cy, cz] = surfacePoint(angle, level);
    const size = 0.05 + hash(index * 9.3 + 3) * 0.1;
    clod([cx * 0.985, cy - size * 0.3, cz * 0.985], [size, size * 0.72, size], angle + hash(index * 2.3) * 3, 0.88 + hash(index * 4.1) * 0.26);
  }
  // Gravel mixed through it, and gathered where it rolled.
  const gravel = Math.round(40 + radius * radius * 24);
  for (let index = 0; index < gravel; index += 1) {
    const angle = hash(index * 7.3 + 11) * Math.PI * 2;
    const level = Math.min(1, 0.35 + Math.pow(hash(index * 1.9 + 12), 0.7) * 0.65);
    const [cx, cy, cz] = surfacePoint(angle, level);
    const size = 0.02 + hash(index * 3.3 + 13) * 0.032;
    clod([cx * 0.99, cy - size * 0.35, cz * 0.99], [size, size * 0.8, size], angle * 2.1, 0.82 + hash(index * 5.1) * 0.34);
  }
  // The toe apron: what rolled off the heap and stopped at the bottom of it.
  const apron = Math.round(18 + radius * 14);
  for (let index = 0; index < apron; index += 1) {
    const angle = hash(index * 2.7 + 21) * Math.PI * 2;
    const spread = 1 + hash(index * 6.1 + 22) * 0.38;
    const size = 0.025 + hash(index * 8.3 + 23) * 0.06;
    const [cx, cy, cz] = surfacePoint(angle, 1);
    clod([cx * spread, Math.max(0.004, cy + 0.01) + size * 0.1, cz * spread], [size, size * 0.55, size], angle + 1.1, 0.86 + hash(index * 4.7) * 0.3);
  }
  // Drag marks: where the rake and the barrow's edge ran down the face.
  const marks = Math.round(6 + radius * 3);
  for (let index = 0; index < marks; index += 1) {
    const angle = hash(index * 11.7 + 31) * Math.PI * 2;
    const from = 0.18 + hash(index * 2.1 + 32) * 0.3;
    const to = from + 0.25 + hash(index * 3.7 + 33) * 0.3;
    const width = 0.022 + hash(index * 5.3 + 34) * 0.018;
    const steps = 4;
    const start = dPositions.length / 3;
    for (let step = 0; step <= steps; step += 1) {
      const level = from + ((to - from) * step) / steps;
      const [px, py, pz] = surfacePoint(angle, level);
      const [qx, qy, qz] = surfacePoint(angle + width / Math.max(0.2, Math.hypot(px, pz)), level);
      // Lifted a few millimetres off the face so it is a mark, not a hole.
      dPositions.push(px * 1.004, py + 0.004, pz * 1.004, qx * 1.004, qy + 0.004, qz * 1.004);
      // Out of the face, tilted up a little: a mark on a slope catches the sun
      // the way the slope does.
      const nl = Math.hypot(Math.cos(angle), 0.5, Math.sin(angle));
      const nx = Math.cos(angle) / nl;
      const ny = 0.5 / nl;
      const nz = Math.sin(angle) / nl;
      for (let side = 0; side < 2; side += 1) {
        dNormals.push(nx, ny, nz);
        dUvs.push((px + pz) / 1.2, py / 1.2);
        dColors.push(0.66, 0.65, 0.63);
      }
    }
    for (let step = 0; step < steps; step += 1) {
      const a = start + step * 2;
      dIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const material = ctx.lib.sandCutBox.clone();
  material.diffuseMapTiling = new Vec2(1, 1);
  material.normalMapTiling = new Vec2(1, 1);
  // UVs here are already in 0.8 m units, so one repeat is 0.8 m and the grain
  // sits at a quarter of that: the scale of a trowel scrape, not of a texture.
  material.normalDetailMapTiling = new Vec2(4, 4);
  // A metalness material with no environment atlas renders black, and a heap is
  // not metal: the excavated sand set's own metalness map is a photograph, not
  // a material property.
  material.useMetalness = false;
  material.metalness = 0;
  // Same reason as the cut face: the streaks, the damp toe and the clod tints
  // are vertex colours, and a material that does not opt in ignores them.
  material.diffuseVertexColor = true;
  material.diffuseVertexColorChannel = "rgb";
  material.cull = CULLFACE_NONE;
  material.update();

  const castShadow = (entity: Entity): void => {
    const render = (entity as unknown as { render?: { castShadows: boolean; meshInstances: { castShadows: boolean }[] } }).render;
    if (render === undefined) return;
    render.castShadows = true;
    for (const instance of render.meshInstances) instance.castShadows = true;
  };

  const node = meshEntity(ctx.app, group, name, { positions, normals, uvs, colors, indices }, material);
  node.setLocalPosition(position[0], position[1], position[2]);
  node.setLocalEulerAngles(0, yaw, 0);
  castShadow(node);
  const detail = meshEntity(
    ctx.app,
    group,
    `${name}-detail`,
    { positions: dPositions, normals: dNormals, uvs: dUvs, colors: dColors, indices: dIndices },
    material,
  );
  detail.setLocalPosition(position[0], position[1], position[2]);
  detail.setLocalEulerAngles(0, yaw, 0);
  castShadow(detail);
  return node;
};

const spoil = (ctx: StructureContext, group: Entity, spec: StructureSpec): number => {
  const [w, h, d] = spec.size;
  // One heap, tipped from the ramp end, with a second smaller load beside it
  // and spill at the toe where the barrow was emptied too fast.
  let count = 0;
  spoilCone(ctx, group, "spoil-main", Math.min(w, d) * 0.5, h, [0, 0, 0], 0, 1.7);
  count += 1;
  spoilCone(ctx, group, "spoil-second", Math.min(w, d) * 0.3, h * 0.62, [w * 0.32, 0, d * 0.16], 28, 4.3);
  count += 1;
  return count;
};


/**
 * Stairs ship as a model, not as boxes: the masonry kit builds them, and
 * `buildScene` skips the procedural builder for any structure that arrived with
 * an instance. This exists so the record stays exhaustive, and it throws rather
 * than drawing nothing so a level that authors stairs without a model is told
 * about it instead of getting a hole where the way down should be.
 */
const stairs = (_ctx: StructureContext, _group: Entity, spec: StructureSpec): number => {
  throw new Error(`structure ${spec.id} is kind "stairs" with no model; stairs ship as a model from the masonry kit`);
};

const builders: Readonly<Record<StructureSpec["kind"], (ctx: StructureContext, group: Entity, spec: StructureSpec) => number>> = {
  excavation,
  trench,
  revetment,
  scaffold,
  ladder,
  rope: ropeBarrier,
  stake,
  tent,
  canopy,
  crate,
  table,
  lamp,
  stairs,
  sign,
  spoil,
};

/** Builds every structure and returns the number of render nodes created. */
/**
 * The model's own size in metres, unioned over every mesh under it.
 *
 * Mesh bounds are in mesh space and the container's nodes carry no transform of
 * their own in this project's models, so the union is the model's size. A model
 * that ever ships a transformed node would need the transform applied here; the
 * unit test reads the shipped tent and would notice.
 */
const modelExtent = (model: Entity): [number, number, number] | null => {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let found = false;
  model.forEach((node) => {
    const render = (node as Entity & { render?: { meshInstances?: readonly { mesh?: { aabb?: { getMin(): { x: number; y: number; z: number }; getMax(): { x: number; y: number; z: number } } } }[] } }).render;
    for (const instance of render?.meshInstances ?? []) {
      const aabb = instance.mesh?.aabb;
      if (aabb === undefined) continue;
      const min = aabb.getMin();
      const max = aabb.getMax();
      minX = Math.min(minX, min.x);
      minY = Math.min(minY, min.y);
      minZ = Math.min(minZ, min.z);
      maxX = Math.max(maxX, max.x);
      maxY = Math.max(maxY, max.y);
      maxZ = Math.max(maxZ, max.z);
      found = true;
    }
  });
  return found ? [maxX - minX, maxY - minY, maxZ - minZ] : null;
};

export const buildStructures = (
  ctx: StructureContext,
  parent: Entity,
  structures: readonly StructureSpec[],
  models: ReadonlyMap<string, Entity> = new Map(),
): number => {
  let nodes = 0;
  for (const spec of structures) {
    const group = new Entity(`structure:${spec.id}`);
    const baseY =
      ctx.ground !== undefined && GROUND_KINDS.has(spec.kind)
        ? spec.position[1] + ctx.ground(spec.position[0], spec.position[2])
        : spec.position[1];
    group.setLocalPosition(spec.position[0], baseY, spec.position[2]);
    group.setLocalEulerAngles(0, spec.yaw ?? 0, 0);
    parent.addChild(group);

    // A structure that names a model is that model, placed at the structure's
    // position and yaw. The instance was loaded before the scene was built, so
    // there is no frame without it. If it is missing here the load failed, and
    // that already threw with the structure id.
    const model = models.get(spec.id);
    if (model !== undefined) {
      group.addChild(model);
      model.setLocalPosition(0, 0, 0);
      model.setLocalEulerAngles(0, 0, 0);
      // The model's own bounds, not the level's: the level's size is what the
      // structure has to be, and the model is whatever the artist delivered.
      const extent = modelExtent(model);
      if (extent !== null) {
        const scale = scaleForDeclaredSize(extent, spec.size);
        model.setLocalScale(scale[0], scale[1], scale[2]);
      }
      model.forEach((node) => {
        const renderable = node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } };
        if (renderable.render !== undefined) {
          renderable.render.castShadows = true;
          renderable.render.receiveShadows = true;
        }
      });
      continue;
    }

    nodes += builders[spec.kind](ctx, group, spec);
  }
  return nodes;
};

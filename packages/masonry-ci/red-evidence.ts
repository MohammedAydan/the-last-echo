// Prints the real failure message for every assertion against a deliberately
// broken input, then the green run on the good input. This is the evidence that
// each guard can actually block.
import {
  assertBudget,
  assertDeterministic,
  assertFootprint,
  assertFoundationLabel,
  assertKitTotal,
  assertLodRatios,
  assertManifold,
  assertNoCarvedDetail,
  assertNormalsOutward,
  assertPiece,
  assertUvDensityPerFace,
  at
} from '@echo/masonry-ci';
import { cloneMesh, generateBox, makeBox, makePiece, makeStepped } from './test/fixtures.js';

/** The real set: @echo/shared-contracts' level-manifest.ts, re-exported from @echo/masonry. */
const KINDS = ['cut-edge', 'cut-floor', 'sampled', 'fallback-0.44', 'stacked'];

function red(label: string, fn: () => unknown): void {
  try {
    fn();
    console.log(`NOT RED  ${label}`);
  } catch (err) {
    console.log(`RED      ${(err as Error).message}`);
  }
}

function green(label: string, fn: () => unknown): void {
  try {
    const out = fn();
    console.log(`GREEN    ${label}: ${JSON.stringify(out)}`);
  } catch (err) {
    console.log(`FAILED   ${label}: ${(err as Error).message}`);
  }
}

const piece = makePiece();
const id = piece.id;

// 1 manifold
{
  const mesh = cloneMesh(at(piece.lods, 0).mesh);
  mesh.indices = mesh.indices.slice(0, mesh.indices.length - 3);
  red('1 manifold', () => assertManifold(id, mesh));
  green('1 manifold', () => assertManifold(id, at(piece.lods, 0).mesh));
}

// 2 normals outward
{
  const mesh = cloneMesh(at(piece.lods, 0).mesh);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const tmp = at(mesh.indices, t + 1);
    mesh.indices[t + 1] = at(mesh.indices, t + 2);
    mesh.indices[t + 2] = tmp;
  }
  red('2 normals', () => assertNormalsOutward(id, mesh));
  green('2 normals', () => assertNormalsOutward(id, at(piece.lods, 0).mesh));
}

// 3 uv density
{
  const mesh = cloneMesh(at(piece.lods, 0).mesh);
  const perFace = mesh.positions.length / 3 / 6;
  for (let i = 0; i < perFace; i++) {
    mesh.uvs[i * 2] = at(mesh.uvs, i * 2) * 2;
    mesh.uvs[i * 2 + 1] = at(mesh.uvs, i * 2 + 1) * 2;
  }
  red('3 uv-density', () => assertUvDensityPerFace(id, mesh));
  const noTile = cloneMesh(at(piece.lods, 0).mesh) as { uvTileSize: number | undefined };
  noTile.uvTileSize = undefined;
  red('3 uv-density, no tile size', () => assertUvDensityPerFace(id, noTile as never));
  green('3 uv-density', () => assertUvDensityPerFace(id, at(piece.lods, 0).mesh));
}

// 4 determinism
{
  const noisy = () => {
    const mesh = makeBox({ length: 1, height: 0.5, depth: 0.8, grid: 4 });
    for (let i = 0; i < mesh.positions.length; i++) mesh.positions[i] = at(mesh.positions, i) + Math.random() * 1e-4;
    return mesh;
  };
  red('4 determinism', () => assertDeterministic(id, noisy));
  green('4 determinism', () => assertDeterministic(id, () => generateBox(42)));
}

// 5 budget
{
  const tris = at(piece.lods, 0).mesh.indices.length / 3;
  red('5 budget', () => assertBudget({ ...piece, budget: Math.round(tris / 1.4) }));
  green('5 budget', () => assertBudget(piece));
  green('5 budget, 50% under (a ceiling, not a target)', () => assertBudget({ ...piece, budget: piece.budget * 2 }));
  const nine = Array.from({ length: 9 }, (_, i) => ({ ...piece, id: `p${i}` }));
  red('5 kit-total', () => assertKitTotal(nine));
  green('5 kit-total', () => assertKitTotal(nine.slice(0, 8)));
}

// 6 lod ratios
{
  const broken = {
    ...piece,
    lods: piece.lods.map((l) => (l.level === 1 ? { ...l, mesh: at(piece.lods, 0).mesh } : l))
  };
  red('6 lod-ratios', () => assertLodRatios(broken));
  green('6 lod-ratios', () => assertLodRatios(piece));
}

// 7 footprint
{
  red('7 footprint', () => assertFootprint({ ...piece, params: { ...piece.params, length: 1.2 } }));
  green('7 footprint', () => assertFootprint(piece));
}

// 8 foundation label
{
  red('8 foundation', () => assertFoundationLabel({ ...piece, foundation: 'rock' }, KINDS));
  red('8 foundation, a label the old list had', () => assertFoundationLabel({ ...piece, foundation: 'ground' }, KINDS));
  red('8 foundation, no set supplied', () => assertFoundationLabel({ ...piece, foundation: 'stacked' }, []));
  green('8 foundation', () => assertFoundationLabel({ ...piece, foundation: 'stacked' }, KINDS));
}

// 9 no carved detail
{
  const bump = cloneMesh(at(piece.lods, 0).mesh);
  bump.positions[2] = at(bump.positions, 2) + 0.005;
  red('9 no-carved-detail (geometry)', () => assertNoCarvedDetail(id, bump));
  const mat = cloneMesh(at(piece.lods, 0).mesh);
  mat.faceMaterial[10] = 'relief';
  red('9 no-carved-detail (material)', () => assertNoCarvedDetail(id, mat));
  const unmeasured = cloneMesh(at(piece.lods, 0).mesh);
  unmeasured.amplitude = null;
  red('9 no-carved-detail, amplitude null', () => assertNoCarvedDetail(id, unmeasured));
  green('9 no-carved-detail', () => assertNoCarvedDetail(id, at(piece.lods, 0).mesh));
}

// A truncated buffer: the checker must stop, not compare undefined to nothing.
{
  const short = cloneMesh(at(piece.lods, 0).mesh);
  const full = short.positions.length;
  short.positions = short.positions.slice(0, full - 3);
  red('truncated positions buffer', () => assertNormalsOutward(id, short));
}

green('all per-piece assertions', () => assertPiece(piece, KINDS).map((r) => r.assertion));

// A stepped piece: the shape the per-face rule exists for.
{
  const mesh = makeStepped(0.5);
  green('3 uv-density on a stepped piece', () => assertUvDensityPerFace('block.stepped', mesh));
  const broken = cloneMesh(mesh);
  for (let t = 0; t < broken.indices.length / 3; t++) {
    if (at(broken.faceGroup, t) !== 3) continue;
    for (let j = 0; j < 3; j++) {
      const v = at(broken.indices, t * 3 + j);
      broken.uvs[v * 2] = at(broken.uvs, v * 2) * 0.5;
      broken.uvs[v * 2 + 1] = at(broken.uvs, v * 2 + 1) * 0.5;
    }
  }
  red('3 uv-density, one wall at half scale (object-level UV bbox unchanged)', () =>
    assertUvDensityPerFace('block.stepped', broken)
  );
  green('1 manifold on a stepped piece', () => assertManifold('block.stepped', mesh));
  green('2 normals on a stepped piece', () => assertNormalsOutward('block.stepped', mesh));
}

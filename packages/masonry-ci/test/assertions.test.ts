// Every assertion is proved twice: red against a deliberately broken input, then
// green against the good one. A guard that has never failed is not a guard.

import { describe, expect, it } from 'vitest';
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
import { cloneMesh, generateBox, makeBox, makePiece, makeStepped } from './fixtures.js';

/** The real set, from @echo/shared-contracts' level-manifest.ts. */
const KINDS = ['cut-edge', 'cut-floor', 'sampled', 'fallback-0.44', 'stacked'];

describe('1 manifold', () => {
  it('is red when a triangle is removed, leaving a boundary edge', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    mesh.indices = mesh.indices.slice(0, mesh.indices.length - 3);
    expect(() => assertManifold('block.ashlar.large', mesh)).toThrow(/manifold.*shared by 1 faces/);
  });

  it('is green on the closed box, with the six faces welded', () => {
    const result = assertManifold('block.ashlar.large', at(makePiece().lods, 0).mesh);
    expect(result.value).toBeGreaterThan(0);
  });
});

describe('2 normals outward', () => {
  it('is red when winding is flipped', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const tmp = at(mesh.indices, t + 1);
      mesh.indices[t + 1] = at(mesh.indices, t + 2);
      mesh.indices[t + 2] = tmp;
    }
    expect(() => assertNormalsOutward('block.ashlar.large', mesh)).toThrow(/signed volume -.*is not positive/);
  });

  it('is green on the box', () => {
    const result = assertNormalsOutward('block.ashlar.large', at(makePiece().lods, 0).mesh);
    expect(result.value).toBeCloseTo(1.0 * 0.5 * 0.8, 5);
  });
});

describe('3 uv density per face', () => {
  it('is red when one face has its UVs scaled by 2', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    const vertsPerFace = mesh.positions.length / 3 / 6;
    for (let i = 0; i < vertsPerFace; i++) {
      mesh.uvs[i * 2] = at(mesh.uvs, i * 2) * 2;
      mesh.uvs[i * 2 + 1] = at(mesh.uvs, i * 2 + 1) * 2;
    }
    expect(() => assertUvDensityPerFace('block.ashlar.large', mesh)).toThrow(/uv-density.*mm off 1\.000 x its 3D length/);
  });

  it('is red when the tile size is missing, because the checker refuses to guess one', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    (mesh as { uvTileSize: number | undefined }).uvTileSize = undefined;
    expect(() => assertUvDensityPerFace('block.ashlar.large', mesh)).toThrow(
      /uv-density.*uvTileSize is missing/
    );
  });

  it('is green when UVs are in metres', () => {
    const result = assertUvDensityPerFace('block.ashlar.large', at(makePiece().lods, 0).mesh);
    expect(result.value).toBeLessThanOrEqual(1e-3);
  });

  it('is green when UVs are authored for a 1.5 m tile', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    for (let i = 0; i < mesh.uvs.length; i++) mesh.uvs[i] = at(mesh.uvs, i) / 1.5;
    mesh.uvTileSize = 1.5;
    expect(assertUvDensityPerFace('block.ashlar.large', mesh).value).toBeLessThanOrEqual(1e-3);
  });

  it('is red when the declared tile size does not match the UVs', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    mesh.uvTileSize = 1.5; // UVs are still in metres
    expect(() => assertUvDensityPerFace('block.ashlar.large', mesh)).toThrow(/uv-density/);
  });

  it('is green when a face is rotated in the atlas, because edge lengths ignore rotation', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    const vertsPerFace = mesh.positions.length / 3 / 6;
    for (let i = 0; i < vertsPerFace; i++) {
      const u = at(mesh.uvs, i * 2);
      mesh.uvs[i * 2] = at(mesh.uvs, i * 2 + 1);
      mesh.uvs[i * 2 + 1] = u;
    }
    expect(assertUvDensityPerFace('block.ashlar.large', mesh).value).toBeLessThanOrEqual(1e-3);
  });
});

describe('4 determinism', () => {
  it('is red when the generator uses Math.random', () => {
    const noisy = () => {
      const mesh = makeBox({ length: 1, height: 0.5, depth: 0.8, grid: 4 });
      for (let i = 0; i < mesh.positions.length; i++) mesh.positions[i] = at(mesh.positions, i) + Math.random() * 1e-4;
      return mesh;
    };
    expect(() => assertDeterministic('block.ashlar.large', noisy)).toThrow(/determinism.*differs between two runs/);
  });

  it('is green for a seeded generator', () => {
    const result = assertDeterministic('block.ashlar.large', () => generateBox(42));
    expect(result.value).toBeGreaterThan(0);
  });
});

describe('5 budget', () => {
  it('is red when a piece is 140% of its row budget', () => {
    const piece = makePiece();
    const tris = at(piece.lods, 0).mesh.indices.length / 3;
    expect(() => assertBudget({ ...piece, budget: Math.round(tris / 1.4) })).toThrow(/budget.*over its row budget/);
  });

  it('is green at the row budget', () => {
    expect(assertBudget(makePiece()).value).toBe('4800 (+0.0%)');
  });

  it('is green under the row budget, and still reports how far under', () => {
    const piece = makePiece();
    const result = assertBudget({ ...piece, budget: piece.budget * 2 });
    expect(result.value).toBe('4800 (-50.0%)');
  });

  it('is red when the kit total reaches 40,000', () => {
    const piece = makePiece();
    const pieces = Array.from({ length: 9 }, (_, i) => ({ ...piece, id: `p${i}` }));
    expect(() => assertKitTotal(pieces)).toThrow(/kit-total.*43200.*kit limit of 40000/);
  });

  it('is green below the kit limit', () => {
    const piece = makePiece();
    const pieces = Array.from({ length: 8 }, (_, i) => ({ ...piece, id: `p${i}` }));
    expect(assertKitTotal(pieces).value).toBe(38400);
  });
});

describe('6 lod ratios', () => {
  it('is red when LOD1 is a copy of LOD0', () => {
    const piece = makePiece();
    const broken = { ...piece, lods: piece.lods.map((l) => (l.level === 1 ? { ...l, mesh: at(piece.lods, 0).mesh } : l)) };
    expect(() => assertLodRatios(broken)).toThrow(/lod-ratios.*LOD1 is 100.0% of LOD0/);
  });

  it('is green at 40% and 15%', () => {
    const result = assertLodRatios(makePiece());
    expect(result.value).toBe('0.422/0.160');
  });
});

describe('7 footprint', () => {
  it('is red when a param disagrees with the mesh', () => {
    const piece = makePiece();
    expect(() => assertFootprint({ ...piece, params: { ...piece.params, length: 1.2 } })).toThrow(
      /footprint.*axis x measures 1000.0 mm but param "length" says 1200.0 mm/
    );
  });

  it('is green when the params match', () => {
    expect(assertFootprint(makePiece()).value).toBe('ok');
  });
});

describe('8 foundation label', () => {
  it('is red for a label outside FOUNDATION_KINDS', () => {
    expect(() => assertFoundationLabel({ ...makePiece(), foundation: 'rock' }, KINDS)).toThrow(
      /foundation-label.*"rock" is not in FOUNDATION_KINDS/
    );
  });

  it('is red for a label the old string list had, now that the enum has moved on', () => {
    expect(() => assertFoundationLabel({ ...makePiece(), foundation: 'ground' }, KINDS)).toThrow(
      /foundation-label.*"ground" is not in FOUNDATION_KINDS/
    );
  });

  it('is red when no set is supplied, because a guard with nothing to check passes everything', () => {
    expect(() => assertFoundationLabel({ ...makePiece(), foundation: 'stacked' }, [])).toThrow(
      /foundation-label.*no valid foundation set/
    );
  });

  it('is green for each kind the enum actually has', () => {
    for (const kind of KINDS) {
      expect(assertFoundationLabel({ ...makePiece(), foundation: kind }, KINDS).value).toBe(kind);
    }
  });
});

describe('9 no carved detail', () => {
  it('is red when a plain face is pushed 5 mm off its plane (fitted plane reads 4.86 mm)', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    // Vertex 0 belongs to face group 0 (+z, tagged plain). Move it along the
    // face normal, not inside the plane, or the face stays flat and the check
    // has nothing to complain about.
    mesh.positions[2] = at(mesh.positions, 2) + 0.005;
    expect(() => assertNoCarvedDetail('block.ashlar.large', mesh)).toThrow(
      /no-carved-detail.*face group 0 has a vertex 4\.\d+ mm off its plane/
    );
  });

  it('is red when a carving material is bound', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    mesh.faceMaterial[10] = 'relief';
    expect(() => assertNoCarvedDetail('block.ashlar.large', mesh)).toThrow(
      /no-carved-detail.*triangle 10 binds carving material "relief"/
    );
  });

  it('is red when amplitude is null, because an unmeasured mesh must not pass', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    mesh.amplitude = null;
    expect(() => assertNoCarvedDetail('block.ashlar.large', mesh)).toThrow(
      /no-carved-detail.*amplitude is null/
    );
  });

  it('is green when the noise stays inside the declared amplitude', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    mesh.positions[2] = at(mesh.positions, 2) + 0.0025; // amplitude 2 mm + 1 mm tolerance
    expect(assertNoCarvedDetail('block.ashlar.large', mesh).value).toBeLessThanOrEqual(0.003);
  });
});

describe('the whole piece', () => {
  it('passes all eight per-piece assertions and names each one', () => {
    const results = assertPiece(makePiece(), KINDS);
    expect(results.map((r) => r.assertion)).toEqual([
      'manifold',
      'normals-outward',
      'uv-density',
      'budget',
      'lod-ratios',
      'footprint',
      'foundation-label',
      'no-carved-detail'
    ]);
  });

  it('reports the piece id and assertion name in the error, not a bare failure', () => {
    const piece = makePiece({ foundation: 'nonsense' });
    try {
      assertPiece(piece, KINDS);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as Error).message).toContain('block.ashlar.large');
      expect((err as Error).message).toContain('foundation-label');
    }
  });
});

describe('a stepped piece, which is what the per-face rule is for', () => {
  const mesh = makeStepped(0.5);

  const uvBBox = (m: typeof mesh) => {
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (let i = 0; i < m.uvs.length; i += 2) {
      uMin = Math.min(uMin, at(m.uvs, i));
      uMax = Math.max(uMax, at(m.uvs, i));
      vMin = Math.min(vMin, at(m.uvs, i + 1));
      vMax = Math.max(vMax, at(m.uvs, i + 1));
    }
    return { u: uMax - uMin, v: vMax - vMin };
  };

  /** Scales the UVs of every triangle in one face group, around the UV origin. */
  const scaleFace = (m: typeof mesh, group: number, k: number) => {
    for (let t = 0; t < m.indices.length / 3; t++) {
      if (at(m.faceGroup, t) !== group) continue;
      for (let j = 0; j < 3; j++) {
        const v = at(m.indices, t * 3 + j);
        m.uvs[v * 2] = at(m.uvs, v * 2) * k;
        m.uvs[v * 2 + 1] = at(m.uvs, v * 2 + 1) * k;
      }
    }
  };

  it('passes the per-face UV check', () => {
    expect(assertUvDensityPerFace('block.stepped', mesh).value).toBeLessThanOrEqual(1e-3);
  });

  it('is manifold, outward, and uncarved', () => {
    expect(assertManifold('block.stepped', mesh).value).toBeGreaterThan(0);
    expect(assertNormalsOutward('block.stepped', mesh).value).toBeGreaterThan(0);
    expect(assertNoCarvedDetail('block.stepped', mesh).value).toBeLessThanOrEqual(0.003);
  });

  it('is red when one wall is textured at the wrong scale', () => {
    const broken = cloneMesh(mesh);
    scaleFace(broken, 2, 1.2);
    expect(() => assertUvDensityPerFace('block.stepped', broken)).toThrow(/uv-density.*face group 2/);
  });

  it('slips past an object-level UV check, which is the reason the assertion is per face', () => {
    const broken = cloneMesh(mesh);
    // Face group 3 is the short wall; scaling it by 3 stays inside the UV
    // bounding box that the 2 m wall already sets.
    scaleFace(broken, 3, 0.5);
    const before = uvBBox(mesh);
    const after = uvBBox(broken);
    const naiveError = Math.abs(before.u - after.u) + Math.abs(before.v - after.v);
    expect(naiveError).toBe(0); // an object-level check sees no change at all
    expect(() => assertUvDensityPerFace('block.stepped', broken)).toThrow(/uv-density.*face group 3/);
  });
});

describe('a truncated buffer', () => {
  it('stops the run with the index and the length, not an undefined comparison', () => {
    const mesh = cloneMesh(at(makePiece().lods, 0).mesh);
    const full = mesh.positions.length;
    // Drop the last vertex: every triangle that used it now reads past the end.
    mesh.positions = mesh.positions.slice(0, full - 3);
    try {
      assertNormalsOutward('block.ashlar.large', mesh);
      throw new Error('should have thrown');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('out of bounds');
      expect(message).toContain(`length ${full - 3}`);
    }
  });
});

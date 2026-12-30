// The one place meshoptimizer is imported, so the tools agree on how a proxy is
// made and a change to the flags is a change in one file.
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * Simplifies a welded mesh toward `wanted` triangles, absolute error 5 cm.
 *
 * ErrorAbsolute, not relative: the gate compares metres, and a relative error
 * means a different thing on an 18 m pit than on a 3 m tent.
 */
export async function simplifyTo(mesh, wanted) {
  await MeshoptSimplifier.ready;
  const target = Math.min(wanted, mesh.indices.length / 3 - 1);
  const [indices, error] = MeshoptSimplifier.simplify(
    mesh.indices,
    mesh.positions,
    3,
    target * 3,
    0.05,
    ['ErrorAbsolute']
  );
  return { positions: mesh.positions, indices: new Uint32Array(indices), error };
}

// What switch distance does a proxy budget actually earn?
//
// The spec used to say "25% of the near triangle count". This measures it
// instead: simplify a structure-shaped mesh to a sweep of budgets, then ask the
// gate at which distance each one passes. The distance is a property of the
// proxy, not a round number.
//
//   node measure.mjs pit     planar box soup: the pit, revetments, trench shoring
//   node measure.mjs heap    an organic surface: the spoil heap
import { compare } from './proxy-gate.mjs';
import { camera, heapLike, pitLike, weld } from './meshes.mjs';
import { simplifyTo } from './simplify.mjs';

const which = process.argv[2] ?? 'pit';
const near = weld(which === 'heap' ? heapLike() : pitLike());
console.log(`${which}-like near mesh: ${near.indices.length / 3} triangles, ${near.positions.length / 3} vertices welded`);
console.log('\ntarget  actual  @10 m            @25 m            @50 m');

for (const target of [300, 480, 640, 800, 1000, 1200, 1500, 1700, 1900, 2200, 2600]) {
  const proxy = await simplifyTo(near, target);
  const tris = proxy.indices.length / 3;
  const cells = [10, 25, 50].map((d) => {
    const r = compare(near, proxy, camera(d));
    const why = r.ok
      ? ''
      : r.failures.some((f) => f.includes('99.9th'))
        ? 'depth'
        : r.failures.some((f) => f.includes('thick'))
          ? 'thick'
          : 'fringe';
    return `${(r.ok ? 'PASS' : `FAIL ${why}`).padEnd(11)} ${String(r.thicknessPx).padStart(2)}px ${r.fringe.toFixed(2)}x`;
  });
  console.log(`${String(target).padStart(6)}  ${String(tris).padStart(6)}  ${cells.map((c) => c.padEnd(17)).join('')}`);
}

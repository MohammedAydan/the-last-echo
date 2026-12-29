/**
 * Surface assignment policy: how much of a face a material may cover.
 *
 * This is the rule that would have caught the worst thing in the Giza frames. A
 * trench two and a half metres deep was lined with 2.2 metres of timber boards
 * on both long walls: 92 per cent of the face. Every board was right — the
 * material, the geometry, the grain — and the excavation still read as a wooden
 * box, because nothing said how much of a face a shoring may take. Lowering the
 * boards to 0.9 m (37 per cent) fixed it without changing a single material.
 *
 * The rule is a number per material family, and every number carries where it
 * came from. A family nobody has measured is reported as unbudgeted rather than
 * passed: a policy that only covers the failures we have already had is still a
 * policy, and pretending otherwise would hide the next one.
 */
import { materialById, MATERIALS } from "./descriptors.js";
import type { MaterialDescriptor } from "./descriptor.js";

/** One material's patch on a face. */
export interface SurfacePatch {
  readonly materialId: string;
  /** Square metres the patch covers. */
  readonly area: number;
}

/** One face of the built environment and everything assigned to it. */
export interface FaceAssignment {
  readonly face: string;
  /** Square metres the face measures. */
  readonly area: number;
  readonly patches: readonly SurfacePatch[];
}

export interface CoverageViolation {
  readonly face: string;
  readonly materialId: string;
  readonly share: number;
  readonly limit: number;
  readonly basis: string;
  readonly message: string;
}

export interface UnbudgetedCoverage {
  readonly face: string;
  readonly materialId: string;
  readonly share: number;
  readonly basis: string;
}

export interface CoverageReport {
  readonly violations: readonly CoverageViolation[];
  readonly unbudgeted: readonly UnbudgetedCoverage[];
  /** Per face and material, the share that was measured. Useful in a report. */
  readonly shares: readonly { readonly face: string; readonly materialId: string; readonly share: number }[];
}

const percent = (share: number): string => `${(share * 100).toFixed(0)}%`;

/** Group a face's patches by material and turn each into a share of the face. */
export const sharesOf = (face: FaceAssignment): readonly { readonly materialId: string; readonly share: number }[] => {
  if (!Number.isFinite(face.area) || face.area <= 0) {
    throw new Error(`face "${face.face}" has no area to measure against`);
  }
  const areas = new Map<string, number>();
  for (const patch of face.patches) {
    if (!Number.isFinite(patch.area) || patch.area < 0) {
      throw new Error(`face "${face.face}" has a patch of "${patch.materialId}" with an impossible area: ${patch.area}`);
    }
    areas.set(patch.materialId, (areas.get(patch.materialId) ?? 0) + patch.area);
  }
  return [...areas].map(([materialId, area]) => ({ materialId, share: area / face.area }));
};

/**
 * Measure every face against the budget of each material on it.
 *
 * Throws when a material has no descriptor: an unregistered material is a
 * surface nobody can state a rule for, which is how the shoring got there.
 */
export const auditCoverage = (faces: readonly FaceAssignment[]): CoverageReport => {
  const violations: CoverageViolation[] = [];
  const unbudgeted: UnbudgetedCoverage[] = [];
  const shares: { face: string; materialId: string; share: number }[] = [];

  for (const face of faces) {
    for (const { materialId, share } of sharesOf(face)) {
      const material: MaterialDescriptor = materialById(materialId);
      shares.push({ face: face.face, materialId, share });
      const { maxShare, basis } = material.coverage;
      if (maxShare === null) {
        unbudgeted.push({ face: face.face, materialId, share, basis });
        continue;
      }
      if (share > maxShare) {
        violations.push({
          face: face.face,
          materialId,
          share,
          limit: maxShare,
          basis,
          message:
            `${materialId} covers ${percent(share)} of ${face.face} against a budget of ${percent(maxShare)}. ` +
            `Basis: ${basis}`,
        });
      }
    }
  }

  return { violations, unbudgeted, shares };
};

/** The families whose coverage is measured, and the limit each one carries. */
export const COVERAGE_LIMITS: readonly { readonly family: string; readonly maxShare: number | null }[] = [
  ...new Set(MATERIALS.map((material) => material.family)),
].map((family) => {
  const budgeted = MATERIALS.filter((material) => material.family === family && material.coverage.maxShare !== null);
  const limits = budgeted.map((material) => material.coverage.maxShare as number);
  return { family, maxShare: limits.length === 0 ? null : Math.min(...limits) };
});

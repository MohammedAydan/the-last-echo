/**
 * @echo/validate — authoring rules over this repository's data.
 *
 * The boundary, agreed with the architecture: this package owns scale, licence,
 * material-on-surface and duplicate ids. It does not validate against JSON
 * Schema (level-loader owns that), it does not own the support rule (a prop
 * resting on a surface belongs to @echo/support), and it never mutates or fixes
 * the data it reads: every finding comes back as an issue with a data path and
 * an author decides.
 */
import { duplicateIdsRule } from "./rules/duplicate-ids.js";
import { licenceRule } from "./rules/licence.js";
import { materialOnSurfaceRule } from "./rules/material-on-surface.js";
import { scaleRule } from "./rules/scale.js";
import { transformRule } from "./rules/transform.js";
import type { Issue, Repo, Rule } from "./types.js";

export const RULES: readonly Rule[] = [
  scaleRule,
  licenceRule,
  materialOnSurfaceRule,
  duplicateIdsRule,
  transformRule,
];

export interface Report {
  readonly issues: readonly Issue[];
  readonly errors: readonly Issue[];
  readonly warnings: readonly Issue[];
}

export const validate = (repo: Repo, rules: readonly Rule[] = RULES): Report => {
  const issues = rules.flatMap((rule) => rule.run(repo));
  return {
    issues,
    errors: issues.filter((issue) => issue.severity === "error"),
    warnings: issues.filter((issue) => issue.severity === "warning"),
  };
};

export { loadRepo, parseCsv, REPO_ROOT } from "./repo.js";
export { readGlbBounds } from "./glb.js";
export type { Bounds } from "./glb.js";
export { SCALE_TOLERANCE_FRACTION, SCALE_TOLERANCE_METRES, scaleTolerance } from "./rules/scale.js";
export { duplicateIdsRule } from "./rules/duplicate-ids.js";
export { licenceRule } from "./rules/licence.js";
export { materialOnSurfaceRule } from "./rules/material-on-surface.js";
export { scaleRule } from "./rules/scale.js";
export { transformRule } from "./rules/transform.js";
export type {
  CatalogItem,
  DimensionDeclaration,
  Issue,
  LevelManifest,
  LicenceRow,
  MaterialSurfaceManifest,
  RegistryAsset,
  Repo,
  Rule,
  Severity,
} from "./types.js";

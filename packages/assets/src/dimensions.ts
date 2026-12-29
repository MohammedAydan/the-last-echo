/**
 * Real-world dimensions, as data.
 *
 * A prop is only the size of the thing it depicts if somebody wrote that size
 * down. This module carries the table of measured-against-documented sizes and
 * the rule that flags a prop more than a tolerance away from its reference.
 * A row with no source is kept and reported as unsourced: an empty cell is
 * honest, an invented number is not.
 */
import data from "./data/real-dimensions.json" with { type: "json" };

export type Vec3 = readonly [number, number, number];

export interface DimensionSource {
  readonly name: string;
  readonly url: string;
}

export interface DimensionRow {
  readonly assetId: string;
  readonly depicts: string;
  /** Measured from the shipped GLB, in metres, x/y/z. */
  readonly measured: Vec3;
  /** The documented size of the real object, in metres, x/y/z. Null when no source was found. */
  readonly real: Vec3 | null;
  readonly source: DimensionSource | null;
  readonly note?: string;
}

export interface DimensionTable {
  readonly schemaVersion: number;
  readonly tolerance: number;
  readonly rows: readonly DimensionRow[];
}

/** The JSON is hand-maintained; the cast is the one place its shape is trusted. */
export const dimensionTable: DimensionTable = {
  schemaVersion: data.schemaVersion,
  tolerance: data.tolerance,
  rows: data.rows.map((row) => ({
    ...row,
    measured: row.measured as unknown as Vec3,
    real: row.real === null ? null : (row.real as unknown as Vec3),
  })),
};

export interface DimensionProblem {
  readonly assetId: string;
  readonly axis: 0 | 1 | 2;
  readonly measured: number;
  readonly real: number;
  readonly ratio: number;
}

export interface DimensionReport {
  readonly checked: number;
  readonly unsourced: readonly string[];
  readonly problems: readonly DimensionProblem[];
}

/**
 * Compare every sourced row against its reference. The tolerance is a fraction
 * of the real size: 0.15 means 15% either way.
 */
export const checkDimensions = (table: DimensionTable = dimensionTable): DimensionReport => {
  const unsourced: string[] = [];
  const problems: DimensionProblem[] = [];
  let checked = 0;
  for (const row of table.rows) {
    if (row.real === null || row.source === null) {
      unsourced.push(row.assetId);
      continue;
    }
    checked += 1;
    for (const axis of [0, 1, 2] as const) {
      const measured = row.measured[axis];
      const real = row.real[axis];
      if (real <= 0) continue;
      const ratio = measured / real;
      if (Math.abs(ratio - 1) > table.tolerance) {
        problems.push({ assetId: row.assetId, axis, measured, real, ratio });
      }
    }
  }
  return { checked, unsourced, problems };
};

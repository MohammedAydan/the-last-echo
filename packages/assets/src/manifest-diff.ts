/**
 * Manifest diffing. A registry that changes quietly is how an asset ships
 * without its licence row or loses a LOD tier between builds, so the difference
 * between two manifests is a first-class result rather than something a human
 * eyeballs in a 3,000-line JSON file.
 */
import type { AssetRegistry, AssetRegistryEntry } from "@echo/shared-contracts";

export type FieldChange = {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
};

export interface EntryChange {
  readonly assetId: string;
  readonly changes: readonly FieldChange[];
}

export interface RegistryDiff {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly EntryChange[];
}

const WATCHED_FIELDS = [
  "status",
  "runtimePath",
  "licenseRecordId",
  "colliderPath",
  "triangles",
  "cullDistance",
  "shadowCaster",
  "lods",
] as const;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const diffRegistries = (before: AssetRegistry, after: AssetRegistry): RegistryDiff => {
  const beforeById = new Map(before.assets.map((entry) => [entry.assetId, entry]));
  const afterById = new Map(after.assets.map((entry) => [entry.assetId, entry]));

  const added = [...afterById.keys()].filter((id) => !beforeById.has(id)).sort();
  const removed = [...beforeById.keys()].filter((id) => !afterById.has(id)).sort();

  const changed: EntryChange[] = [];
  for (const [id, next] of afterById) {
    const previous = beforeById.get(id);
    if (previous === undefined) continue;
    const changes: FieldChange[] = [];
    for (const field of WATCHED_FIELDS) {
      const a = (previous as AssetRegistryEntry as unknown as Record<string, unknown>)[field];
      const b = (next as unknown as Record<string, unknown>)[field];
      if (!same(a, b)) changes.push({ field, before: a, after: b });
    }
    if (changes.length > 0) changed.push({ assetId: id, changes });
  }
  return { added, removed, changed };
};

/** One line per difference, for a CI log. */
export const formatDiff = (diff: RegistryDiff): readonly string[] => {
  const lines: string[] = [];
  for (const id of diff.added) lines.push(`+ ${id}`);
  for (const id of diff.removed) lines.push(`- ${id}`);
  for (const entry of diff.changed) {
    for (const change of entry.changes) {
      lines.push(
        `~ ${entry.assetId}.${change.field}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`,
      );
    }
  }
  return lines;
};

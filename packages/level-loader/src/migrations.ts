/**
 * Storage-form migrations.
 *
 * `schemaVersion` exists in the level manifest with no path behind it, which is
 * worse than no field at all: it looks handled. This is the path. It runs before
 * validation, on the storage form — the JSON a person edits — and it is the only
 * place that knows a document might be older than the code.
 *
 * The chain is one pure function per step. A step may not read the filesystem or
 * the clock, so a migration is reproducible from its input alone.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";

/** The storage version this build writes and reads. */
export const CURRENT_STORAGE_VERSION = 1;

/** A storage document, before it is typed or validated. */
export type StorageDocument = Record<string, unknown>;

export interface MigrationResult {
  readonly data: StorageDocument;
  /** The versions that were upgraded, in order. Empty when the document was current. */
  readonly applied: readonly number[];
}

/**
 * One step, keyed by the version it upgrades **from**. A step receives the document
 * at version `n` and returns it at `n + 1`.
 */
type Migration = (document: StorageDocument) => StorageDocument;

/**
 * Empty on purpose: version 1 is the only version that has ever existed.
 *
 * The first real change to the storage format adds its step here, and the tests
 * below say what a step has to satisfy.
 */
const STEPS: ReadonlyMap<number, Migration> = new Map<number, Migration>();

const versionOf = (raw: unknown): Result<number, ContractIssue> => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err(issue("", "storage.not-an-object", "a level document must be an object"));
  }
  const value = (raw as StorageDocument).schemaVersion;
  if (value === undefined) {
    return err(issue(joinPath("", "schemaVersion"), "storage.missing-version", "schemaVersion is required"));
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return err(
      issue(
        joinPath("", "schemaVersion"),
        "storage.bad-version",
        `schemaVersion must be a positive integer, found ${JSON.stringify(value)}`,
      ),
    );
  }
  if (value > CURRENT_STORAGE_VERSION) {
    return err(
      issue(
        joinPath("", "schemaVersion"),
        "storage.newer-than-code",
        `this level is version ${value} and this build reads up to ${CURRENT_STORAGE_VERSION}; update the build rather than the level`,
      ),
    );
  }
  return ok(value);
};

/**
 * Brings a storage document up to `CURRENT_STORAGE_VERSION`.
 *
 * A document already at the current version comes back untouched, with `applied`
 * empty — that is the ordinary case and it is covered by a test.
 */
export const migrateStorage = (raw: unknown): Result<MigrationResult, ContractIssue> => {
  const version = versionOf(raw);
  if (!version.ok) return version;

  let document = raw as StorageDocument;
  const applied: number[] = [];

  for (let from = version.value; from < CURRENT_STORAGE_VERSION; from += 1) {
    const step = STEPS.get(from);
    if (step === undefined) {
      return err(
        issue(
          joinPath("", "schemaVersion"),
          "storage.missing-step",
          `no migration from version ${from} to ${from + 1}`,
        ),
      );
    }
    document = step(document);
    applied.push(from);
  }

  return ok({ data: { ...document, schemaVersion: CURRENT_STORAGE_VERSION }, applied });
};

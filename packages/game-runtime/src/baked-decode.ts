/**
 * Turns the baked form back into the storage form.
 *
 * This exists so the runtime can read the artifact and still hand every consumer
 * the `ResolvedLevel` it already knows. The decode is the inverse of the bake and
 * nothing more: it rebuilds the manifest the level was baked from, and
 * `resolveLevel` does the rest exactly as it does on the unbaked path. That is
 * deliberate — a second resolution path would be a second set of defaults to keep
 * in step, and the two would drift.
 *
 * The round-trip test is the contract: bake Giza, decode it, resolve it, and the
 * result must equal what resolving the storage level produces, field for field.
 */
import {
  err,
  issue,
  ok,
  type AssetRegistry,
  type ContractIssue,
  type LevelManifest,
  type Result,
} from "@echo/shared-contracts";
import { resolveLevel, type ResolvedLevel } from "@echo/level-loader";
import type { BakedLevel } from "@echo/scene";

export interface DecodeContext {
  readonly registry: AssetRegistry;
  readonly knownStoryTriggers: ReadonlySet<string>;
  readonly knownInteractions: ReadonlySet<string>;
  readonly requireReadyAssets?: boolean;
}

const assetIdAt = (table: readonly string[], index: unknown, path: string): Result<string, ContractIssue> => {
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= table.length) {
    return err(issue(path, "baked.bad_asset_index", `${String(index)} is not an index into the asset table`));
  }
  return ok(table[index] as string);
};

export const decodeBakedLevel = (baked: BakedLevel): Result<LevelManifest, readonly ContractIssue[]> => {
  const problems: ContractIssue[] = [];

  // An artifact that still carries unpacked data is an artifact from a bake that
  // did not finish packing. The runtime cannot use what it cannot read, and
  // silently ignoring it is how a level ships half-built.
  if (baked.rest !== undefined) {
    const keys = Object.keys(baked.rest);
    if (keys.length > 0) {
      problems.push(
        issue("rest", "baked.unpacked_data", `the artifact still carries ${keys.length} unpacked field(s): ${keys.join(", ")}`),
      );
    }
  }

  // The manifest requires a profile. A null here is a level that was not valid
  // when it was baked, so it fails the load rather than being given a default:
  // inventing one would hide the level defect behind a plausible sky.
  if (baked.environmentProfile === null) {
    problems.push(
      issue("environmentProfile", "baked.missing_profile", `${baked.levelId} has no environmentProfile in its artifact`),
    );
  }
  if (baked.lightingProfile === null) {
    problems.push(
      issue("lightingProfile", "baked.missing_profile", `${baked.levelId} has no lightingProfile in its artifact`),
    );
  }

  const entities = baked.entities.map((entity, index) => {
    const asset = assetIdAt(baked.assets, entity.asset, `entities[${index}].asset`);
    if (!asset.ok) {
      problems.push(asset.error);
      return null;
    }
    return {
      id: entity.id,
      asset: asset.value,
      position: entity.position,
      yaw: entity.yaw,
      ...(entity.pitch === undefined ? {} : { pitch: entity.pitch }),
      ...(entity.scale === undefined ? {} : { scale: entity.scale }),
      interactive: entity.interactive,
      ...(entity.interactionId === undefined ? {} : { interactionId: entity.interactionId }),
      ...(entity.foundation === undefined ? {} : { foundation: entity.foundation }),
    };
  });

  const structures = baked.structures.map((structure, index) => {
    if (structure.model === undefined) return structure;
    const model = assetIdAt(baked.assets, structure.model, `structures[${index}].model`);
    if (!model.ok) {
      problems.push(model.error);
      return null;
    }
    return { ...structure, model: model.value };
  });

  if (problems.length > 0) return err(problems);

  const manifest = {
    schemaVersion: baked.schemaVersion as LevelManifest["schemaVersion"],
    levelId: baked.levelId as LevelManifest["levelId"],
    displayName: baked.displayName,
    worldBounds: baked.worldBounds as LevelManifest["worldBounds"],
    environmentProfile: baked.environmentProfile as string,
    lightingProfile: baked.lightingProfile as string,
    assetPack: baked.assetPack,
    spawn: baked.spawn as LevelManifest["spawn"],
    entities: entities as unknown as LevelManifest["entities"],
    audioZones: baked.audioZones as unknown as LevelManifest["audioZones"],
    ...(baked.audioEmitters.length === 0
      ? {}
      : { audioEmitters: baked.audioEmitters as unknown as LevelManifest["audioEmitters"] }),
    storyTriggers: baked.storyTriggers as unknown as LevelManifest["storyTriggers"],
    ...(baked.colliders.length === 0 ? {} : { colliders: baked.colliders as unknown as LevelManifest["colliders"] }),
    ...(baked.structures.length === 0
      ? {}
      : { structures: structures as unknown as LevelManifest["structures"] }),
    ...(baked.environment === null ? {} : { environment: baked.environment as LevelManifest["environment"] }),
  } as LevelManifest;

  return ok(manifest);
};

/** The whole seam: artifact bytes in, the same `ResolvedLevel` the old path built. */
export const resolveBakedLevel = (
  baked: BakedLevel,
  context: DecodeContext,
): Result<ResolvedLevel, readonly ContractIssue[]> => {
  const decoded = decodeBakedLevel(baked);
  if (!decoded.ok) return decoded;
  return resolveLevel(decoded.value, context);
};

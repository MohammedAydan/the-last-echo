/**
 * What a prop is made of, by category.
 *
 * The category is the asset id's namespace and its group — `prop.crate` from
 * `prop.crate.wooden_01`, `env.rock` from `env.rock.namaqualand_boulder_02` — so
 * a new crate of the same family needs no entry and a new family needs a
 * decision. It lives in the contracts because both sides of the pipeline need
 * it: the build step that bakes prop bounds refuses to write a manifest for a
 * category with no decision, and the runtime reads the same table to decide what
 * a boot lands on.
 *
 * The guarantee is the structure kind table's: a category with no decision is a
 * build failure, not walk-through geometry.
 */
import type { SurfaceType } from "./level-manifest.js";

export const PROP_CATEGORY_SURFACES: Readonly<Record<string, SurfaceType>> = {
  "prop.basket": "wood",
  "prop.artifact": "stone",
  "prop.bed": "metal",
  "prop.board": "wood",
  "prop.bush": "wood",
  "prop.barrel": "wood",
  "prop.broom": "wood",
  "prop.bucket": "wood",
  "prop.can": "metal",
  "prop.chest": "wood",
  "prop.chair": "wood",
  "prop.cot": "metal",
  "prop.crockery": "stone",
  "prop.compass": "metal",
  "prop.crate": "wood",
  "prop.generator": "metal",
  "prop.jug": "metal",
  "prop.lamp": "metal",
  "prop.lantern": "metal",
  "prop.ladder": "wood",
  "prop.pipeline": "stone",
  "prop.plank": "wood",
  "prop.recorder": "wood",
  "prop.rope": "wood",
  "prop.shoring": "wood",
  "prop.stool": "wood",
  "prop.sandbag": "sand",
  "prop.tool": "metal",
  "prop.table": "wood",
  "prop.tent": "wood",
  "prop.vessel": "stone",
  "prop.watercan": "metal",
  "env.boulder": "stone",
  "env.rock": "stone",
  "env.wood": "wood",
  "env.masonry": "stone",
};

/** The category an asset id belongs to: its namespace and its group. */
export const propCategoryOf = (assetId: string): string => {
  const parts = assetId.split(".");
  return parts.length >= 2 ? `${parts[0] ?? ""}.${parts[1] ?? ""}` : (parts[0] ?? assetId);
};

/** What a boot lands on for a prop, or null when nobody has decided. */
export const propSurfaceFor = (assetId: string): SurfaceType | null =>
  PROP_CATEGORY_SURFACES[propCategoryOf(assetId)] ?? null;

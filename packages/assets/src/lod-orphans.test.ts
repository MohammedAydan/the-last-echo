import { existsSync, readdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { AssetRegistry } from "@echo/shared-contracts";
import registryData from "../../../assets/manifests/asset-registry.json" with { type: "json" };

const ROOT = resolve(import.meta.dirname, "../../..");
const LOD_DIR = resolve(ROOT, "assets/runtime/lod");
const registry = registryData as unknown as AssetRegistry;

/**
 * The other half of `lod-files.test.ts`.
 *
 * That file asks whether what the registry promises exists. This one asks the
 * reverse: is there a file in the library that nothing points at? An unclaimed
 * GLB is not a failure on its own — **the repository cannot rebuild its own
 * assets, because the source scans are not in it, so a file nothing claims today
 * may be the only copy of something tomorrow** — but it has to be a decision
 * rather than a leak.
 *
 * To grow this list, add a line saying what the file is and why it is kept. That
 * edit is the decision. A list that grows by itself is how the nine below
 * appeared in the first place.
 */
const UNCLAIMED_ON_PURPOSE: Readonly<Record<string, string>> = {
  // The registry records an L1 for each of these and no L2, while the file on
  // disk is a real L2 that an earlier build produced. The row and the file
  // disagree, and the file is the only lighter copy of its asset in the repo.
  "assets/runtime/lod/iron_01_l2.glb": "L2 of prop.bed.iron_01, whose row records only L1",
  "assets/runtime/lod/lantern_metal_l2.glb": "L2 of prop.lantern.metal_01, whose row records only L1",
  "assets/runtime/lod/pottery_vase_l2.glb": "L2 of prop.vessel.vase_01, whose row records only L1",
  "assets/runtime/lod/rock_namaqualand_cliff_02_l2.glb": "L2 of env.rock.namaqualand_cliff_02, whose row records only L1",
  "assets/runtime/lod/veg_dead_tree_trunk_02_l2.glb": "L2 of env.veg.dead_tree_trunk_02, whose row records only L1",
  // These two assets record no tiers at all. Their files are from an earlier
  // build that the current one does not reproduce.
  "assets/runtime/lod/sarcophagus_aset_iri_khites_l1.glb": "L1 of prop.sarcophagus.aset_iri_khites, whose row records no tiers",
  "assets/runtime/lod/sarcophagus_aset_iri_khites_l2.glb": "L2 of prop.sarcophagus.aset_iri_khites, whose row records no tiers",
  // The statue's tiers are stale in the worst way: the current build stops at
  // 4,591 triangles and refuses both, and the files carry no material, no UVs
  // and no normals. Nothing draws the statue. They are kept, not used.
  "assets/runtime/lod/statue_yuny_renenutet_l1.glb": "stale L1 of prop.statue.yuny_renenutet, untextured and unreproducible",
  "assets/runtime/lod/statue_yuny_renenutet_l2.glb": "stale L2 of prop.statue.yuny_renenutet, untextured and unreproducible",
};

const claimedPaths = (): Set<string> => {
  const claimed = new Set<string>();
  for (const entry of registry.assets) {
    if (entry.runtimePath !== undefined) claimed.add(entry.runtimePath);
    for (const tier of entry.lods ?? []) claimed.add(tier.runtimePath);
  }
  return claimed;
};

const lodFilesOnDisk = (): string[] =>
  readdirSync(LOD_DIR)
    .filter((name) => name.endsWith(".glb"))
    .map((name) => `assets/runtime/lod/${name}`)
    .sort();

describe("LOD files nothing claims", () => {
  it("names every unclaimed file in the allowlist", () => {
    const claimed = claimedPaths();
    const unexplained = lodFilesOnDisk()
      .filter((path) => !claimed.has(path) && UNCLAIMED_ON_PURPOSE[path] === undefined)
      .map((path) => `${path} (${basename(path)}) is in the library and no registry row claims it`);
    expect(unexplained).toEqual([]);
  });

  it("keeps the allowlist honest: every entry still exists and is still unclaimed", () => {
    const claimed = claimedPaths();
    const stale = Object.keys(UNCLAIMED_ON_PURPOSE)
      .filter((path) => !existsSync(resolve(ROOT, path)) || claimed.has(path))
      .map((path) => `${path}: delete this line, the file is gone or a row now claims it`);
    expect(stale).toEqual([]);
  });
});

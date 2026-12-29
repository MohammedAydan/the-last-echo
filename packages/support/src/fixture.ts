import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The generated level fixture this package's tests run against.
 *
 * It is not a copy of the level file: it is the projection of the level, the
 * asset registry and the GLB bounds that the support rules actually read, written
 * by `scripts/build-fixture.mjs` from the paths the game itself loads. The
 * `lib fixtures` CI job regenerates it and fails on any difference, so a level or
 * a model that changes turns into a red check rather than a stale test.
 */
export interface FixtureEntity {
  readonly id: string;
  readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly scale?: number;
}

export interface FixtureStructure {
  readonly id: string;
  readonly kind: string;
  readonly position: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly yaw?: number;
}

export interface Fixture {
  readonly worldBounds: { readonly x: number; readonly y: number; readonly z: number };
  readonly entities: readonly FixtureEntity[];
  readonly structures: readonly FixtureStructure[];
  readonly bounds: Record<
    string,
    { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] }
  >;
}

const fixturePath = fileURLToPath(new URL("../fixtures/giza-support.json", import.meta.url));

export const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;

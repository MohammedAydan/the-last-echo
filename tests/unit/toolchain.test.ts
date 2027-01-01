import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../helpers/repo.js";

const read = (path: string): string => readFileSync(resolve(REPO_ROOT, path), "utf8");

const crates = [
  "apps/desktop/src-tauri/Cargo.toml",
  "crates/native-core/Cargo.toml",
  "crates/world-tools/Cargo.toml",
  "crates/acoustic-tools/Cargo.toml",
];

describe("toolchain pins", () => {
  const channel = /channel = "([0-9.]+)"/.exec(read("rust-toolchain.toml"))?.[1];

  it("declares a Rust channel", () => {
    expect(channel).toBeDefined();
  });

  it("uses one Rust version everywhere", () => {
    for (const crate of crates) {
      const version = /rust-version = "([0-9.]+)"/.exec(read(crate))?.[1];
      // rust-version is major.minor, the toolchain channel is major.minor.patch.
      expect(version, `${crate} rust-version`).toBeDefined();
      expect(channel?.startsWith(`${version}.`) ?? false, `${crate}: ${version} vs ${channel}`).toBe(true);
    }
  });

  it("pins the same Rust version in every workflow that installs Rust", () => {
    // Every workflow, not ci.yml by name. The Windows jobs moved to windows.yml
    // and they are the ones that build Rust, so a guard that read one file by name
    // would have gone on passing while guarding nothing.
    const dir = ".github/workflows";
    const files = readdirSync(resolve(REPO_ROOT, dir)).filter((name) => name.endsWith(".yml")).sort();
    const installing = files.filter((name) => read(`${dir}/${name}`).includes("dtolnay/rust-toolchain"));
    // A test that finds no workflow proves nothing about pinning.
    expect(installing.length).toBeGreaterThan(0);
    for (const name of installing) {
      expect(read(`${dir}/${name}`), name).toContain(`dtolnay/rust-toolchain@${channel}`);
    }
  });

  it("resolves every path dependency to a real crate", () => {
    for (const crate of crates) {
      const contents = read(crate);
      for (const match of contents.matchAll(/path = "([^"]+)"/g)) {
        const target = resolve(REPO_ROOT, resolve(crate, ".."), match[1] as string, "Cargo.toml");
        expect(existsSync(target), `${crate} -> ${match[1]}`).toBe(true);
      }
    }
  });
});

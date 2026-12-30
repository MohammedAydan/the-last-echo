/**
 * One event name, one place.
 *
 * An interaction is announced on the application's event bus and heard by three
 * runtimes: the sound map, the music director and the save runtime. The name
 * used to be a string literal typed at each of those sites, which agrees only
 * as long as nobody edits one of them, and a mismatch is silent: the sound
 * stops, nothing throws, every test stays green.
 *
 * This is the guard for that. It pins the wire names, and it fails if the
 * literal reappears anywhere but the module that owns it — including at a new
 * firing site in another package, which is exactly how the interaction kit will
 * arrive.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { INTERACTION_RAN_EVENT, INTERACTION_SOUND_EVENT } from "@echo/shared-contracts";
import { REPO_ROOT } from "../helpers/repo.js";

const OWNER = "packages/shared-contracts/src/interaction-events.ts";

/** Every TypeScript source file under packages/ and apps/, minus build output. */
const sourceFiles = (): readonly string[] => {
  const out: string[] = [];
  for (const root of ["packages", "apps"]) {
    const walk = (relative: string): void => {
      for (const entry of readdirSync(resolve(REPO_ROOT, relative), { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
        const path = `${relative}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(path);
      }
    };
    walk(root);
  }
  return out.sort();
};

const linesMentioning = (needle: string): readonly string[] =>
  sourceFiles()
    .filter((file) => file !== OWNER)
    .flatMap((file) =>
      readFileSync(resolve(REPO_ROOT, file), "utf8")
        .split("\n")
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => line.includes(needle))
        .map(({ line, at }) => `${at} ${line.trim()}`),
    );

describe("the interaction event name", () => {
  it("is the name the runtime fires and the audio runtime subscribes to", () => {
    // Pinned on purpose: changing what goes over the bus is a decision, and it
    // should fail here first.
    expect(INTERACTION_RAN_EVENT).toBe("echo:interaction");
    expect(INTERACTION_SOUND_EVENT).toBe("echo:interaction:sound");
  });

  it("is not typed as a literal anywhere but the module that owns it", () => {
    expect(linesMentioning('"echo:interaction"')).toEqual([]);
  });

  it("is used by name on both sides, so a rename moves both", () => {
    const firing = linesMentioning("app.fire(INTERACTION_RAN_EVENT");
    const listening = linesMentioning("app.on(INTERACTION_RAN_EVENT");
    expect(firing.length, "the firing site").toBeGreaterThan(0);
    expect(listening.length, "the listening sites").toBeGreaterThan(0);
  });
});

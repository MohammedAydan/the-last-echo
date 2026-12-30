import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FOUNDATION_KINDS } from "./level-manifest.js";

const schema = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "schemas/level-manifest.schema.json"), "utf8"),
) as { properties: { entities: { items: { properties: { foundation: { enum: string[] } } } } } };

const schemaKinds = schema.properties.entities.items.properties.foundation.enum;

/**
 * Two files describe the same enum and only one of them is checked at runtime.
 * A value added to the type and forgotten in the schema fails at load time with
 * a schema error that names the level, not the contract; a value added to the
 * schema and forgotten in the type fails to compile for whoever consumes it.
 * Both are the same drift, so they are compared here rather than discovered by
 * the next person who adds a kind.
 */
describe("foundation kinds", () => {
  it("keeps the type and the JSON schema in lockstep", () => {
    expect(schemaKinds).toEqual([...FOUNDATION_KINDS]);
  });

  it("has no duplicate kind", () => {
    expect(new Set(FOUNDATION_KINDS).size).toBe(FOUNDATION_KINDS.length);
  });
});

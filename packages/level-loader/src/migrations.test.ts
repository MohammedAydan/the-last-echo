import { describe, expect, it } from "vitest";
import { CURRENT_STORAGE_VERSION, migrateStorage } from "./migrations.js";

describe("migrateStorage", () => {
  it("leaves a current document untouched and reports nothing applied", () => {
    const document = { schemaVersion: CURRENT_STORAGE_VERSION, levelId: "giza", entities: [] };
    const result = migrateStorage(document);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.applied).toEqual([]);
    expect(result.value.data).toEqual(document);
  });

  it("does not mutate the document it was given", () => {
    const document = { schemaVersion: 1, levelId: "giza" };
    migrateStorage(document);
    expect(document).toEqual({ schemaVersion: 1, levelId: "giza" });
  });

  it("refuses a version newer than this build understands", () => {
    const result = migrateStorage({ schemaVersion: CURRENT_STORAGE_VERSION + 1 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("storage.newer-than-code");
    expect(result.error.path).toBe("schemaVersion");
  });

  it("refuses a document with no version", () => {
    const result = migrateStorage({ levelId: "giza" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("storage.missing-version");
  });

  it("refuses a version that is not a positive integer", () => {
    for (const schemaVersion of [0, -1, 1.5, "1", null]) {
      const result = migrateStorage({ schemaVersion });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("storage.bad-version");
    }
  });

  it("refuses something that is not an object", () => {
    for (const raw of [null, undefined, 3, "level", []]) {
      const result = migrateStorage(raw);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("storage.not-an-object");
    }
  });
});

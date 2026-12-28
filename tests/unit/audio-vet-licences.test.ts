import { describe, expect, it } from "vitest";
import { licenceVerdict } from "../../tools/audio/src/licences.js";

describe("audio vet licence gate", () => {
  it("accepts the free licences the repository ships under", () => {
    for (const licence of [
      "CC0",
      "CC0 1.0",
      "CC-BY-3.0",
      "CC-BY 3.0",
      "CC BY 3.0",
      "CC-BY-4.0",
      "CC BY 4.0",
      "PDM-1.0",
      "Public Domain Mark 1.0",
      "publicdomain/mark/1.0",
      "https://creativecommons.org/publicdomain/mark/1.0/",
    ]) {
      expect(licenceVerdict(licence).ok, `${licence} should be accepted`).toBe(true);
    }
  });

  it("refuses Pixabay however it is spelled, because it forbids redistribution", () => {
    for (const licence of ["Pixabay", "pixabay license", "Pixabay Content License", "pixabay.com"]) {
      const verdict = licenceVerdict(licence);
      expect(verdict.ok, `${licence} must be refused`).toBe(false);
      expect(verdict.problem).toContain("redistribution");
    }
  });

  it("refuses an unlabelled or unknown licence instead of assuming it is fine", () => {
    expect(licenceVerdict("").ok).toBe(false);
    expect(licenceVerdict("   ").ok).toBe(false);
    expect(licenceVerdict("All rights reserved").ok).toBe(false);
    expect(licenceVerdict("CC-BY-NC-4.0").ok).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { directionOf, strings, type Locale } from "./i18n.js";

const locales = Object.keys(strings) as Locale[];

describe("interface strings", () => {
  it("has the same keys in every locale", () => {
    // A missing key is how a shipped menu ends up half-translated, and it is
    // invisible until someone switches language in a build.
    const reference = Object.keys(strings.ar).sort();
    for (const locale of locales) {
      expect(Object.keys(strings[locale]).sort()).toEqual(reference);
    }
  });

  it("has no empty string in any locale", () => {
    for (const locale of locales) {
      for (const [key, value] of Object.entries(strings[locale])) {
        expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the Arabic title in Arabic in both locales", () => {
    // The title mark is bilingual by design: the Arabic is the mark, the Latin
    // name sits beneath it in either locale.
    expect(strings.ar.gameTitle).toBe(strings.en.gameTitle);
    expect(/[\u0600-\u06FF]/.test(strings.en.gameTitle)).toBe(true);
  });

  it("derives direction from the locale", () => {
    expect(directionOf("ar")).toBe("rtl");
    expect(directionOf("en")).toBe("ltr");
  });
});

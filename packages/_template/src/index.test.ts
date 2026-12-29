import { describe, expect, it } from "vitest";
import { clamp01 } from "./index.js";

describe("clamp01", () => {
  it("leaves values inside the range untouched", () => {
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.25)).toBe(0.25);
    expect(clamp01(1)).toBe(1);
  });

  it("clamps values outside the range", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(-Infinity)).toBe(0);
    expect(clamp01(Infinity)).toBe(1);
  });

  it("maps NaN to 0 instead of letting it through", () => {
    expect(clamp01(Number.NaN)).toBe(0);
  });
});

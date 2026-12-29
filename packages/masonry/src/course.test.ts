import { describe, expect, it } from "vitest";
import { blockLength, courseDepth, courseHeight, coursesFor } from "./course.js";

describe("courseHeight", () => {
  it("starts at the measured base course", () => {
    expect(courseHeight(0)).toBeCloseTo(1.46, 6);
  });

  it("ends at the measured top course", () => {
    expect(courseHeight(175)).toBeCloseTo(0.52, 2);
  });

  it("never grows as the courses rise", () => {
    for (let index = 1; index < 40; index += 1) {
      expect(courseHeight(index)).toBeLessThan(courseHeight(index - 1));
    }
  });

  it("shows the first twelve values the design was built on", () => {
    const heights = Array.from({ length: 12 }, (_, index) => Number(courseHeight(index).toFixed(2)));
    expect(heights).toEqual([1.46, 1.39, 1.18, 1.04, 1.03, 0.96, 0.84, 0.79, 0.79, 0.74, 0.68, 0.67]);
  });
});

describe("coursesFor", () => {
  it("gives a 2.8 m pit two courses, not four", () => {
    const courses = coursesFor(2.8);
    expect(courses).toHaveLength(2);
    expect(courses[1]!.top).toBeGreaterThanOrEqual(2.8);
  });

  it("stacks the courses from the floor up", () => {
    const courses = coursesFor(2.8);
    expect(courses[0]!.top).toBeCloseTo(courseHeight(0), 6);
    expect(courses[1]!.top).toBeCloseTo(courseHeight(0) + courseHeight(1), 6);
  });
});

describe("block dimensions", () => {
  it("lays blocks 1.5 to 2.5 times their height", () => {
    const height = courseHeight(0);
    expect(blockLength(0, 0)).toBeCloseTo(height * 1.5, 6);
    expect(blockLength(0, 1)).toBeCloseTo(height * 2.5, 6);
  });

  it("clamps a pick outside the unit interval rather than growing the block", () => {
    expect(blockLength(0, -3)).toBeCloseTo(blockLength(0, 0), 6);
    expect(blockLength(0, 9)).toBeCloseTo(blockLength(0, 1), 6);
  });

  it("tapers the depth by 40% over twenty courses", () => {
    expect(courseDepth(0)).toBeCloseTo(0.93, 6);
    expect(courseDepth(20)).toBeCloseTo(0.558, 6);
    expect(courseDepth(40)).toBeCloseTo(0.558, 6);
  });
});

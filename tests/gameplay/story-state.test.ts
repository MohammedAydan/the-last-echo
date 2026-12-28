import { describe, expect, it } from "vitest";
import { StoryStateStore } from "@echo/narrative";

describe("story state store", () => {
  it("starts empty and applies an event once", () => {
    const store = new StoryStateStore();
    expect(store.current().evidence_mahmoud).toBe(0);
    const result = store.apply({ type: "evidence_mahmoud.add", amount: 1 });
    expect(result.ok).toBe(true);
    expect(store.current().evidence_mahmoud).toBe(1);
  });

  it("notifies listeners with the new state", () => {
    const store = new StoryStateStore();
    const seen: number[] = [];
    const unsubscribe = store.subscribe((state) => seen.push(state.trust_salma));
    store.apply({ type: "trust_salma.add", amount: 1 });
    store.apply({ type: "trust_salma.add", amount: 1 });
    unsubscribe();
    store.apply({ type: "trust_salma.add", amount: 1 });
    expect(seen).toEqual([1, 2]);
    expect(store.current().trust_salma).toBe(3);
  });

  it("leaves the state untouched when an event is rejected", () => {
    const store = new StoryStateStore();
    for (let index = 0; index < 4; index += 1) store.apply({ type: "evidence_mahmoud.add", amount: 1 });
    const rejected = store.apply({ type: "evidence_mahmoud.add", amount: 1 });
    expect(rejected.ok).toBe(false);
    expect(store.current().evidence_mahmoud).toBe(4);
  });

  it("reports problems for a batch without dropping the valid events", () => {
    const store = new StoryStateStore();
    const problems = store.applyAll([
      { type: "trust_salma.add", amount: 3 },
      { type: "trust_salma.add", amount: 1 },
      { type: "helped_ziad.set", value: true },
    ]);
    expect(problems).toHaveLength(1);
    expect(store.current().trust_salma).toBe(3);
    expect(store.current().helped_ziad).toBe(true);
  });

  it("resolves an ending only after the final pulse", () => {
    const store = new StoryStateStore();
    expect(store.ending().ok).toBe(false);
    store.apply({ type: "final_pulse.set", value: "close" });
    const ending = store.ending();
    expect(ending.ok && ending.value).toBe("A_SILENCE");
  });
});

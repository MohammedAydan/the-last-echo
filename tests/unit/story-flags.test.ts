import { describe, expect, it } from "vitest";
import {
  EVIDENCE_MAHMOUD_MAX,
  TRUST_SALMA_MAX,
  applyStoryEvent,
  createInitialStoryState,
  resolveEnding,
  type StoryState,
} from "@echo/shared-contracts";

const stateWith = (overrides: Partial<StoryState>): StoryState => ({ ...createInitialStoryState(), ...overrides });

describe("story flags", () => {
  it("starts every flag at zero and no pulse chosen", () => {
    const state = createInitialStoryState();
    expect(state).toEqual({
      trust_salma: 0,
      evidence_mahmoud: 0,
      echo_responses: 0,
      helped_ziad: false,
      helped_hala: false,
      archive_kept: false,
      final_pulse: null,
    });
  });

  it("applies events immutably", () => {
    const before = createInitialStoryState();
    const after = applyStoryEvent(before, { type: "trust_salma.add", amount: 1 });
    expect(after.ok).toBe(true);
    expect(before.trust_salma).toBe(0);
    if (after.ok) expect(after.value.trust_salma).toBe(1);
  });

  it("refuses to exceed the documented maximum", () => {
    const state = stateWith({ trust_salma: TRUST_SALMA_MAX });
    const result = applyStoryEvent(state, { type: "trust_salma.add", amount: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("flag.out_of_range");
  });

  it("refuses a fractional step", () => {
    const result = applyStoryEvent(createInitialStoryState(), { type: "evidence_mahmoud.add", amount: 0.5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("flag.non_integer_delta");
  });

  it("counts every answered echo", () => {
    let state = createInitialStoryState();
    for (let index = 0; index < 3; index += 1) {
      const next = applyStoryEvent(state, { type: "echo.responded" });
      expect(next.ok).toBe(true);
      if (next.ok) state = next.value;
    }
    expect(state.echo_responses).toBe(3);
  });

  it("cannot resolve an ending before the final pulse", () => {
    const result = resolveEnding(createInitialStoryState());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ending.pulse_unset");
  });

  it("resolves A when the pulse is closed and nothing is kept", () => {
    const result = resolveEnding(stateWith({ final_pulse: "close", evidence_mahmoud: EVIDENCE_MAHMOUD_MAX }));
    expect(result.ok && result.value).toBe("A_SILENCE");
  });

  it("resolves B when the archive is kept even if the pulse is closed", () => {
    const result = resolveEnding(stateWith({ final_pulse: "close", archive_kept: true }));
    expect(result.ok && result.value).toBe("B_RETENTION");
  });

  it("resolves B when the pulse is preserved", () => {
    const result = resolveEnding(stateWith({ final_pulse: "preserve" }));
    expect(result.ok && result.value).toBe("B_RETENTION");
  });

  it("resolves C when the pulse is opened, whatever else happened", () => {
    const result = resolveEnding(stateWith({ final_pulse: "open", archive_kept: true, trust_salma: 3 }));
    expect(result.ok && result.value).toBe("C_ECHO");
  });
});

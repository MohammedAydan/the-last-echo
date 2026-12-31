/**
 * Whether the animation state graph has settled enough to photograph.
 *
 * "The numbers stopped changing" is not a condition an idle loop ever meets: the
 * pelvis drifts forever, so a rule written that way either never fires or fires on
 * a coincidence. What does mean something is the graph's own state: it is in the
 * state that was asked for, it has moved past the transition, and it is still
 * moving when read again a moment later.
 *
 * A graph stopped on zero passes the first two and fails the third - which is the
 * frame that looked like a broken rig.
 */
export interface GraphRead {
  readonly activeState: string | null;
  readonly progress: number | null;
}

export interface SettleOptions {
  /** Substring the active state must contain, e.g. "Walk" or "Idle". */
  readonly match: string;
  /** Progress the state must be past, so the blend into it is done. */
  readonly minProgress?: number;
}

export const isSettled = (first: GraphRead, second: GraphRead, options: SettleOptions): boolean => {
  const minProgress = options.minProgress ?? 0.25;
  const state = second.activeState ?? "";
  if (!state.includes(options.match)) return false;
  const before = first.progress ?? 0;
  const after = second.progress ?? 0;
  if (after <= before) return false;
  return after > minProgress;
};

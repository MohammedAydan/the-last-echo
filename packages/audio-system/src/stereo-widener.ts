/**
 * Width for a mono bed, without a second channel of file.
 *
 * Every bed in the library is a mono field recording, and a mono source sits in
 * the middle of the head: correct, and flat. Widening it in the file would mean
 * shipping a duplicated channel for nothing. So the width is made in the graph:
 * one side is delayed by a few milliseconds and its top end is rolled off, which
 * is what a spaced pair does to a real sound, and the ear reads the result as a
 * space rather than a point.
 *
 * The delay stays short (8-20 ms) so it reads as width and not as an echo, and
 * the side is low-passed so the effect does not brighten the image.
 */
export interface StereoWidenerOptions {
  /** Milliseconds between the two sides. Below 5 is inaudible, above 25 becomes a slap. */
  readonly delayMs?: number;
  /** The side is rolled off above this, so the widest part of the image is the low mid. */
  readonly sideLowpassHz?: number;
  /**
   * How loud the delayed side sits against the direct one. High values are wider
   * and cancel more when a laptop sums the channels, so this is the knob that
   * trades width for mono compatibility.
   */
  readonly sideGain?: number;
}

export interface StereoWidener {
  /** Connect a mono source here. */
  readonly input: AudioNode;
  /** Connect this to the bus. */
  readonly output: AudioNode;
  readonly delayMs: number;
}

export const DEFAULT_WIDENER: Required<StereoWidenerOptions> = { delayMs: 12, sideLowpassHz: 7000, sideGain: 0.45 };

export const createStereoWidener = (context: BaseAudioContext, options: StereoWidenerOptions = {}): StereoWidener => {
  const delayMs = options.delayMs ?? DEFAULT_WIDENER.delayMs;
  const sideLowpassHz = options.sideLowpassHz ?? DEFAULT_WIDENER.sideLowpassHz;
  const sideLevel = options.sideGain ?? DEFAULT_WIDENER.sideGain;

  const input = context.createGain();
  const merge = context.createChannelMerger(2);
  const delay = context.createDelay(0.1);
  const sideFilter = context.createBiquadFilter();
  const sideGain = context.createGain();
  const invert = context.createGain();

  delay.delayTime.value = delayMs / 1000;
  sideFilter.type = "lowpass";
  sideFilter.frequency.value = sideLowpassHz;
  sideGain.gain.value = sideLevel;
  invert.gain.value = -1;

  // Mid/side, not left/right: the source goes to both channels at full level and
  // the delayed copy is added to one side and subtracted from the other. Summing
  // the two channels therefore returns the source itself, so a laptop speaker
  // hears the bed at its own level instead of half of it.
  input.connect(merge, 0, 0);
  input.connect(merge, 0, 1);
  input.connect(delay);
  delay.connect(sideFilter);
  sideFilter.connect(sideGain);
  sideGain.connect(merge, 0, 0);
  sideGain.connect(invert);
  invert.connect(merge, 0, 1);

  return { input, output: merge, delayMs };
};

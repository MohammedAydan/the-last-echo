/**
 * Design tokens: the single source of truth for the interface.
 *
 * Every colour, size, radius, duration and easing curve the UI uses is declared
 * here and emitted as a CSS custom property. A component that hard-codes a
 * value is a component that cannot be re-themed, and the first screen that
 * needs "a slightly different grey" is how a design system stops being one.
 *
 * The values are the game's own palette: warm ink, bone, limestone paper,
 * phosphor amber for signal and oxide red for alarm. Nothing cool-blue, nothing
 * neon: the interface is a field instrument standing in desert light.
 */

export interface ColourScale {
  readonly ink900: string;
  readonly ink800: string;
  readonly ink700: string;
  readonly ink600: string;
  readonly bone: string;
  readonly boneDim: string;
  readonly boneMuted: string;
  readonly paper: string;
  readonly amber: string;
  readonly amberDim: string;
  readonly oxide: string;
  readonly oxideDim: string;
  readonly hairline: string;
  readonly hairlineStrong: string;
  readonly scrim: string;
  readonly shadow: string;
}

export const colour: ColourScale = {
  ink900: "#0a0908",
  ink800: "#12100d",
  ink700: "#1a1714",
  ink600: "#241f1a",
  bone: "#e8dfca",
  boneDim: "#b3a68c",
  boneMuted: "#7d7261",
  paper: "#ddd2b8",
  amber: "#dfa860",
  amberDim: "rgba(223, 168, 96, 0.42)",
  oxide: "#c2563c",
  oxideDim: "rgba(194, 86, 60, 0.5)",
  hairline: "rgba(232, 223, 202, 0.14)",
  hairlineStrong: "rgba(232, 223, 202, 0.3)",
  scrim: "rgba(8, 7, 6, 0.62)",
  shadow: "0 18px 48px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4)",
};

/** A 1.2 modular scale anchored at 1rem; display sizes are separate and fluid. */
export const typeScale = {
  micro: "0.6875rem",
  label: "0.75rem",
  small: "0.8125rem",
  body: "0.9375rem",
  bodyLarge: "1.0625rem",
  title: "1.25rem",
  heading: "1.5rem",
  display: "2.25rem",
  displayLarge: "clamp(2.4rem, 4.2vw, 4.2rem)",
} as const;

export const space = {
  hair: "1px",
  xs: "0.25rem",
  sm: "0.5rem",
  md: "0.75rem",
  lg: "1rem",
  xl: "1.5rem",
  xxl: "2.5rem",
  xxxl: "4rem",
} as const;

export const radius = {
  /** Instrument surfaces are nearly square; 2px only breaks the aliasing. */
  panel: "2px",
  control: "2px",
  keycap: "2px",
} as const;

export const motion = {
  instant: "90ms",
  quick: "160ms",
  base: "240ms",
  slow: "420ms",
  scene: "700ms",
  enter: "cubic-bezier(0.2, 0.7, 0.3, 1)",
  exit: "cubic-bezier(0.4, 0, 0.2, 1)",
} as const;

export const elevation = {
  panel: "0 18px 48px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4)",
  menu: "0 24px 64px rgba(0, 0, 0, 0.6)",
} as const;

/**
 * The fluid root. One number scales the entire interface: the capture harness
 * runs at 1280x720, a player at 1440p, and both must look intentional. Clamped
 * so a 4K window does not turn the HUD into a poster.
 */
export const rootFontSize = "clamp(14px, 0.62vw + 8px, 20px)";

export const fontStack =
  '"Noto Sans Arabic", "Segoe UI", "Dubai", system-ui, -apple-system, sans-serif';

/** The token sheet. Emitted once, before any component styles. */
export const tokenCss = (): string => `
:where(.e-root) {
  --e-ink-900: ${colour.ink900};
  --e-ink-800: ${colour.ink800};
  --e-ink-700: ${colour.ink700};
  --e-ink-600: ${colour.ink600};
  --e-bone: ${colour.bone};
  --e-bone-dim: ${colour.boneDim};
  --e-bone-muted: ${colour.boneMuted};
  --e-paper: ${colour.paper};
  --e-amber: ${colour.amber};
  --e-amber-dim: ${colour.amberDim};
  --e-oxide: ${colour.oxide};
  --e-oxide-dim: ${colour.oxideDim};
  --e-hairline: ${colour.hairline};
  --e-hairline-strong: ${colour.hairlineStrong};
  --e-scrim: ${colour.scrim};
  --e-shadow: ${elevation.panel};

  --e-font: ${fontStack};
  --e-text-micro: ${typeScale.micro};
  --e-text-label: ${typeScale.label};
  --e-text-small: ${typeScale.small};
  --e-text-body: ${typeScale.body};
  --e-text-body-lg: ${typeScale.bodyLarge};
  --e-text-title: ${typeScale.title};
  --e-text-heading: ${typeScale.heading};
  --e-text-display: ${typeScale.display};
  --e-text-display-lg: ${typeScale.displayLarge};

  --e-space-xs: ${space.xs};
  --e-space-sm: ${space.sm};
  --e-space-md: ${space.md};
  --e-space-lg: ${space.lg};
  --e-space-xl: ${space.xl};
  --e-space-xxl: ${space.xxl};
  --e-space-xxxl: ${space.xxxl};

  --e-radius: ${radius.panel};
  --e-radius-control: ${radius.control};

  --e-instant: ${motion.instant};
  --e-quick: ${motion.quick};
  --e-base: ${motion.base};
  --e-slow: ${motion.slow};
  --e-scene: ${motion.scene};
  --e-enter: ${motion.enter};
  --e-exit: ${motion.exit};

  /* 1 in a right-to-left layout, -1 in a left-to-right one. Glyphs that carry
     a direction (chevrons, arrows) multiply their X by this. */
  --e-dir: 1;
  /* The physical side inline-start and inline-end land on. Gradients cannot use
     logical keywords, so the direction has to be resolved to a physical side
     once, here, or a slider fills from the wrong end in one of the locales. */
  --e-inline-start: right;
  --e-inline-end: left;
  --e-scale: 1;
}
.e-root[dir="ltr"] { --e-dir: -1; --e-inline-start: left; --e-inline-end: right; }
@media (prefers-reduced-motion: reduce) {
  :where(.e-root) {
    --e-instant: 0ms;
    --e-quick: 0ms;
    --e-base: 0ms;
    --e-slow: 0ms;
    --e-scene: 0ms;
  }
}
`;

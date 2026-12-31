/**
 * The interface stylesheet, built from the tokens.
 *
 * One sheet, one class prefix (`e-`), no inline styling anywhere in the
 * components. A screen that needs a new visual pattern adds it here first, which
 * is the rule that keeps six screens reading as one system.
 */
import { tokenCss } from "./tokens.js";

const FONT_CSS = `
/* Noto Sans Arabic (SIL OFL 1.1), self-hosted: a font fetched from a CDN is a
   runtime download from a third party and a different interface offline. Paths
   are relative so the same build works from a dev server, from GitHub Pages at
   a subpath, and from the Tauri asset protocol. */
@font-face {
  font-family: "Noto Sans Arabic";
  font-style: normal;
  font-weight: 300 700;
  font-display: swap;
  src: url("./assets/runtime/ui/noto_sans_arabic_arabic.woff2") format("woff2");
  unicode-range: U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC;
}
@font-face {
  font-family: "Noto Sans Arabic";
  font-style: normal;
  font-weight: 300 700;
  font-display: swap;
  src: url("./assets/runtime/ui/noto_sans_arabic_latin.woff2") format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;

const COMPONENT_CSS = `
.e-root {
  position: fixed;
  inset: 0;
  z-index: 30;
  color: var(--e-bone);
  font-family: var(--e-font);
  font-size: 1rem;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  pointer-events: none;
  user-select: none;
  overflow: hidden;
}
.e-root *, .e-root *::before, .e-root *::after { box-sizing: border-box; }
.e-root[hidden] { display: none; }
/* An author display rule on a component beats the UA rule for [hidden], which
   is how a panel stays on screen after it was told to go away. */
.e-root [hidden], .e-panel[hidden], .e-recorder[hidden] { display: none !important; }
.e-root ::selection { background: var(--e-oxide-dim); }

/* ---- layers ------------------------------------------------------------ */
.e-layer { position: absolute; inset: 0; display: grid; pointer-events: none; }
.e-layer--interactive { pointer-events: auto; }
.e-scrim {
  position: absolute;
  inset: 0;
  /* Measured, not guessed. The first version reached 0.82 in the radial and 0.90
     in the linear, so the world behind a panel arrived at 0.72-0.92 of the way
     to black: a pause menu over what looked like an empty night. It still has to
     even out a sky 200 luminance units brighter than the ground behind the
     panel, and 0.5 does that while leaving the world visible - the sky behind a
     panel lands near 110 instead of 50. */
  background:
    radial-gradient(120% 90% at 50% 40%, rgba(8, 7, 6, 0.30), rgba(6, 5, 4, 0.55) 70%),
    linear-gradient(to top, rgba(6, 5, 4, 0.62), rgba(6, 5, 4, 0.22));
  opacity: 0;
  transition: opacity var(--e-slow) var(--e-enter);
}
.e-layer--shown .e-scrim { opacity: 1; }

/* ---- panel ------------------------------------------------------------- */
.e-panel {
  position: relative;
  display: grid;
  align-content: start;
  gap: var(--e-space-lg);
  padding: 1.5rem 1.5rem 1.25rem;
  /* No backdrop blur: a blur behind a full-screen panel is a full-screen
     compositing pass every frame, which is exactly the frame budget the
     interface must not spend. The panel is opaque enough without it. */
  background: rgba(13, 11, 9, 0.93);
  border: 1px solid var(--e-hairline);
  border-radius: var(--e-radius);
  box-shadow: var(--e-shadow);
}
.e-panel--flush { padding: 0; }
.e-panel__head { display: grid; gap: 0.35rem; }
.e-panel__title {
  margin: 0;
  font-size: var(--e-text-title);
  font-weight: 500;
  letter-spacing: 0.01em;
  color: var(--e-bone);
}
.e-panel__sub {
  margin: 0;
  font-size: var(--e-text-label);
  color: var(--e-bone-muted);
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.e-root[lang="ar"] .e-panel__sub { letter-spacing: 0; text-transform: none; font-size: var(--e-text-small); }
.e-rule {
  height: 1px;
  background: var(--e-hairline);
  border: 0;
  margin: 0;
}
.e-rule--oxide { background: linear-gradient(to var(--e-inline-end, left), var(--e-oxide), transparent 78%); height: 2px; }

/* Corner ticks: the signature that marks an instrument surface. */
.e-tick {
  position: absolute;
  width: 7px;
  height: 7px;
  border-color: var(--e-hairline-strong);
  border-style: solid;
  border-width: 0;
  pointer-events: none;
}
.e-tick--tl { inset-block-start: -1px; inset-inline-start: -1px; border-block-start-width: 1px; border-inline-start-width: 1px; }
.e-tick--tr { inset-block-start: -1px; inset-inline-end: -1px; border-block-start-width: 1px; border-inline-end-width: 1px; }
.e-tick--bl { inset-block-end: -1px; inset-inline-start: -1px; border-block-end-width: 1px; border-inline-start-width: 1px; }
.e-tick--br { inset-block-end: -1px; inset-inline-end: -1px; border-block-end-width: 1px; border-inline-end-width: 1px; }

/* ---- label ------------------------------------------------------------- */
.e-label {
  font-size: var(--e-text-label);
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  /* boneDim, not boneMuted: the muted grey measures 3.7-4.2:1 on a panel and
     1.6:1 on the HUD plate over bright sky, and this is 11px text. */
  color: var(--e-bone-dim);
}
.e-root[lang="ar"] .e-label { letter-spacing: 0; text-transform: none; font-size: var(--e-text-small); }
.e-num { font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1; }

/* ---- button ------------------------------------------------------------ */
.e-btn {
  --e-btn-bg: transparent;
  --e-btn-fg: var(--e-bone);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 2.25rem;
  padding: 0.45rem 1rem;
  font: inherit;
  font-size: var(--e-text-small);
  font-weight: 500;
  letter-spacing: 0.06em;
  color: var(--e-btn-fg);
  background: var(--e-btn-bg);
  border: 1px solid var(--e-hairline-strong);
  border-radius: var(--e-radius-control);
  cursor: pointer;
  transition:
    background-color var(--e-quick) var(--e-enter),
    border-color var(--e-quick) var(--e-enter),
    color var(--e-quick) var(--e-enter);
}
.e-root[lang="ar"] .e-btn { letter-spacing: 0; font-size: var(--e-text-body); }
.e-btn:hover { background: rgba(232, 223, 202, 0.07); border-color: rgba(232, 223, 202, 0.5); }
.e-btn:focus-visible { outline: 1px solid var(--e-amber); outline-offset: 2px; }
.e-btn:active { background: rgba(232, 223, 202, 0.12); }
.e-btn[disabled] { opacity: 0.4; cursor: default; }
.e-btn--primary {
  --e-btn-bg: rgba(223, 168, 96, 0.14);
  --e-btn-fg: #f2e7cf;
  border-color: var(--e-amber-dim);
}
.e-btn--primary:hover { --e-btn-bg: rgba(223, 168, 96, 0.22); border-color: var(--e-amber); }
.e-btn--quiet { border-color: transparent; color: var(--e-bone-dim); }
.e-btn--quiet:hover { border-color: var(--e-hairline); }
.e-btn--danger { color: #e8b8ab; border-color: var(--e-oxide-dim); }

/* ---- menu -------------------------------------------------------------- */
.e-menu { display: grid; gap: 0.15rem; }
.e-menu__item {
  position: relative;
  display: grid;
  grid-template-columns: 2.25rem 1fr auto;
  align-items: baseline;
  gap: 0.75rem;
  padding: 0.7rem 0.75rem;
  font: inherit;
  font-size: var(--e-text-body-lg);
  font-weight: 400;
  text-align: start;
  color: #c9bda4;
  background: transparent;
  border: 0;
  border-radius: var(--e-radius-control);
  cursor: pointer;
  transition: color var(--e-quick) var(--e-enter), background-color var(--e-quick) var(--e-enter);
}
.e-menu__item::before {
  content: "";
  position: absolute;
  inset-block: 0.35rem;
  inset-inline-start: 0;
  width: 2px;
  background: var(--e-amber);
  transform: scaleY(0);
  transform-origin: center;
  transition: transform var(--e-base) var(--e-enter);
}
.e-menu__item:focus-visible { outline: 1px solid var(--e-amber); outline-offset: -1px; }
.e-menu__item:focus { outline: none; }
.e-menu__item[data-focused="true"], .e-menu__item:hover { color: var(--e-bone); background: rgba(232, 223, 202, 0.05); }
.e-menu__item[data-focused="true"]::before { transform: scaleY(1); }
.e-menu__index { font-size: var(--e-text-micro); color: var(--e-bone-muted); letter-spacing: 0.08em; }
.e-menu__hint { font-size: var(--e-text-micro); color: var(--e-bone-muted); letter-spacing: 0.1em; }

/* ---- tabs -------------------------------------------------------------- */
.e-tabs { display: flex; gap: 0.25rem; border-block-end: 1px solid var(--e-hairline); }
.e-tab {
  font: inherit;
  font-size: var(--e-text-small);
  color: var(--e-bone-muted);
  background: transparent;
  border: 0;
  border-block-end: 2px solid transparent;
  padding: 0.5rem 0.75rem;
  cursor: pointer;
  transition: color var(--e-quick) var(--e-enter), border-color var(--e-quick) var(--e-enter);
}
.e-tab[aria-selected="true"] { color: var(--e-bone); border-block-end-color: var(--e-oxide); }
.e-tab:hover { color: var(--e-bone-dim); }
.e-tab:focus-visible { outline: 1px solid var(--e-amber); outline-offset: -1px; }

/* ---- row (settings) ---------------------------------------------------- */
.e-row {
  display: grid;
  grid-template-columns: minmax(7rem, 1fr) minmax(8rem, 12rem) 4rem;
  align-items: center;
  gap: var(--e-space-lg);
  padding-block: 0.85rem;
  border-block-end: 1px solid rgba(232, 223, 202, 0.06);
}
.e-row__label { font-size: var(--e-text-body); color: var(--e-bone); }
.e-row__value { font-size: var(--e-text-small); color: var(--e-bone-muted); text-align: end; font-variant-numeric: tabular-nums; }
.e-row--stacked { grid-template-columns: 1fr; gap: 0.4rem; }

/* ---- slider ------------------------------------------------------------ */
.e-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 1.5rem;
  background: transparent;
  cursor: pointer;
}
.e-slider::-webkit-slider-runnable-track {
  height: 2px;
  background: linear-gradient(
    to var(--e-inline-end, left),
    var(--e-amber) 0 calc(var(--e-fill, 50%)),
    rgba(232, 223, 202, 0.16) calc(var(--e-fill, 50%)) 100%
  );
  /* to-inline-end starts at the inline-start edge: the fill grows from the low
     end of the scale, which is the right edge in Arabic. At 100% the whole
     track is amber in both directions. */
}
.e-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 9px;
  height: 15px;
  margin-block-start: -6.5px;
  background: var(--e-bone);
  border: 1px solid var(--e-ink-900);
  border-radius: 1px;
}
.e-slider:focus-visible { outline: 1px solid var(--e-amber); outline-offset: 3px; }

/* ---- switch ------------------------------------------------------------ */
.e-switch {
  position: relative;
  width: 2.4rem;
  height: 1.2rem;
  padding: 0;
  background: rgba(232, 223, 202, 0.1);
  border: 1px solid var(--e-hairline-strong);
  border-radius: 1px;
  cursor: pointer;
  transition: background-color var(--e-quick) var(--e-enter), border-color var(--e-quick) var(--e-enter);
}
.e-switch::after {
  content: "";
  position: absolute;
  inset-block: 2px;
  inset-inline-start: 2px;
  width: calc(50% - 2px);
  background: var(--e-bone-dim);
  border-radius: 1px;
  transition: inset-inline-start var(--e-quick) var(--e-enter), background-color var(--e-quick) var(--e-enter);
}
.e-switch[aria-checked="true"] { background: rgba(223, 168, 96, 0.22); border-color: var(--e-amber-dim); }
.e-switch[aria-checked="true"]::after { inset-inline-start: calc(50%); background: var(--e-amber); }
.e-switch:focus-visible { outline: 1px solid var(--e-amber); outline-offset: 2px; }

/* ---- meter, rail, keycap ----------------------------------------------- */
.e-meter { height: 2px; background: rgba(232, 223, 202, 0.14); overflow: hidden; }
.e-meter__fill { height: 100%; width: 0; background: var(--e-amber); transition: width var(--e-instant) linear; }
.e-meter--oxide .e-meter__fill { background: var(--e-oxide); }

.e-rail { position: relative; height: 2px; background: rgba(232, 223, 202, 0.16); overflow: hidden; }
.e-rail__fill { position: absolute; inset-block: 0; inset-inline-start: 0; width: 0; background: var(--e-amber); transition: width var(--e-base) var(--e-enter); }
.e-rail--indeterminate .e-rail__fill {
  inset-inline-start: 0;
  width: 34%;
  animation: e-rail-grow 1.6s cubic-bezier(0.4, 0, 0.3, 1) infinite;
}
/* Grows from the start of the rail and fades as it is absorbed, so a frame
   caught at any moment says "in progress" and never "almost done". */
@keyframes e-rail-grow {
  0% { width: 6%; opacity: 1; }
  70% { width: 38%; opacity: 0.9; }
  100% { width: 46%; opacity: 0.15; }
}

.e-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.45rem;
  height: 1.45rem;
  padding-inline: 0.3rem;
  font-size: var(--e-text-micro);
  font-weight: 600;
  color: var(--e-bone);
  background: rgba(232, 223, 202, 0.08);
  border: 1px solid var(--e-hairline-strong);
  border-radius: var(--e-radius);
  box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.5);
}

/* ---- interaction prompt: the component the player sees most ------------- */
.e-prompt {
  position: absolute;
  inset-block-end: 22%;
  inset-inline: 0;
  margin-inline: auto;
  width: fit-content;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.4rem 0.7rem 0.4rem 0.5rem;
  background: rgba(10, 9, 8, 0.62);
  border: 1px solid var(--e-hairline);
  border-radius: var(--e-radius);
  opacity: 0;
  transform: translateY(4px);
  transition: opacity var(--e-quick) var(--e-enter), transform var(--e-quick) var(--e-enter);
}
.e-prompt[data-shown="true"] { opacity: 1; transform: none; }
.e-prompt__verb { font-size: var(--e-text-body); color: var(--e-bone); }

/* ---- subtitles: the document layer ------------------------------------- */
.e-sub {
  position: absolute;
  inset-block-end: 9%;
  inset-inline: 0;
  margin-inline: auto;
  max-width: 46rem;
  padding-inline: 2rem;
  text-align: center;
  opacity: 0;
  transition: opacity var(--e-base) var(--e-enter);
}
.e-sub[data-shown="true"] { opacity: 1; }
.e-sub__text { font-size: calc(var(--e-text-body) * var(--e-subtitle-scale, 1)); }
.e-sub__speaker {
  display: block;
  font-size: var(--e-text-micro);
  letter-spacing: 0.16em;
  color: var(--e-amber);
  margin-block-end: 0.3rem;
}
.e-root[lang="ar"] .e-sub__speaker { letter-spacing: 0; }
.e-sub__text {
  font-size: calc(var(--e-text-body-lg) * var(--e-sub-scale, 1));
  line-height: 1.55;
  color: #efe6d2;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 18px rgba(0, 0, 0, 0.55);
}

/* ---- title mark -------------------------------------------------------- */
.e-title {
  display: grid;
  gap: 0.5rem;
  justify-items: start;
}
.e-title__ar {
  margin: 0;
  font-size: var(--e-text-display-lg);
  font-weight: 300;
  line-height: 1;
  letter-spacing: 0.01em;
  color: #f0e6d2;
  text-shadow: 0 2px 30px rgba(0, 0, 0, 0.8);
}
.e-title__latin {
  font-size: var(--e-text-small);
  font-weight: 500;
  letter-spacing: 0.42em;
  text-transform: uppercase;
  color: var(--e-bone-dim);
}
.e-title__rule { width: 4.5rem; height: 2px; background: var(--e-oxide); }

/* ---- HUD --------------------------------------------------------------- */
.e-hud { position: absolute; inset: 0; pointer-events: none; }
/* The HUD sits on whatever the level gives it, and tonight that is near-black
   ground as well as lit sand. A translucent plate under the readings keeps the
   text legible on both without becoming the brightest object in the frame: it
   is the ink, not the bone, and the hairline is the only bright edge. */
.e-hud__corner {
  position: absolute;
  inset-block-start: 0.85rem;
  inset-inline-start: 0.9rem;
  display: grid;
  gap: 0.3rem;
  padding: 0.45rem 0.6rem;
  background: color-mix(in srgb, var(--e-ink-900) 62%, transparent);
  border: 1px solid var(--e-hairline);
}
.e-readout { display: flex; align-items: baseline; gap: 0.6rem; }
.e-readout[data-shown="false"] { display: none; }
.e-readout__label {
  font-size: var(--e-text-micro);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--e-bone-dim);
  min-inline-size: 3.1rem;
}
.e-readout__value { font-size: var(--e-text-small); color: var(--e-bone); letter-spacing: 0.04em; }
.e-root[lang="ar"] .e-readout__label { letter-spacing: 0; text-transform: none; font-size: var(--e-text-micro); }
.e-hud__line { font-size: var(--e-text-micro); letter-spacing: 0.1em; color: var(--e-bone-dim); font-variant-numeric: tabular-nums; }
.e-root[lang="ar"] .e-hud__line { letter-spacing: 0; font-size: var(--e-text-small); }
/* The crosshair's three states are the information: nothing near, something in
   reach, and the reticle actually on it. */
.e-crosshair {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  width: 5px;
  height: 5px;
  margin: -2.5px 0 0 -2.5px;
  border-radius: 50%;
  background: var(--e-bone);
  opacity: 0.5;
  transition: width var(--e-quick) var(--e-enter), height var(--e-quick) var(--e-enter),
    opacity var(--e-quick) var(--e-enter), border-color var(--e-quick) var(--e-enter);
}
.e-crosshair[data-state="hidden"] { display: none; }
.e-crosshair[data-state="near"] {
  width: 9px;
  height: 9px;
  margin: -4.5px 0 0 -4.5px;
  background: transparent;
  border: 1px solid var(--e-bone-dim);
  opacity: 0.85;
}
.e-crosshair[data-state="target"] {
  width: 11px;
  height: 11px;
  margin: -5.5px 0 0 -5.5px;
  background: transparent;
  border: 1px solid var(--e-amber);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  opacity: 1;
}

/* A bearing strip across the top: twenty-four pixels of screen, not a corner. */
.e-compass { position: absolute; inset-block-start: 0; inset-inline: 0; display: grid; justify-items: center; pointer-events: none; }
/* Left to right even in Arabic: a compass is a physical instrument, and a
   mirrored one puts east on the player's left. The strip keeps one coordinate
   system and the marks are placed in it, so a bearing means the same thing on
   screen whatever the language. */
/* Two rows, and the strip is tall enough for both: the cardinal letters on the
   first, the landmark marks on the second. At 20px the marks were cut in half by
   the strip's own overflow - the labels read as two fragments on the top edge. */
.e-compass__strip { position: relative; direction: ltr; width: min(28rem, 46vw); height: 28px; margin-block-start: 0.45rem; overflow: hidden; }
.e-compass__tick {
  position: absolute;
  inset-block-start: 7px;
  width: 1px;
  height: 5px;
  background: var(--e-hairline-strong);
  transform: translateX(-50%);
}
.e-compass__tick--cardinal {
  width: auto;
  height: auto;
  background: none;
  inset-block-start: 0;
  font-size: var(--e-text-micro);
  line-height: 1.15;
  /* The strip is laid out left to right so a bearing means one thing; the
     letters are still Arabic, so each one keeps its own direction. */
  direction: rtl;
  color: var(--e-bone-dim);
}
.e-compass__mark {
  position: absolute;
  inset-block-start: 13px;
  transform: translateX(-50%);
  font-size: var(--e-text-micro);
  line-height: 1.15;
  color: var(--e-amber);
  white-space: nowrap;
}

/* ---- recorder strip ---------------------------------------------------- */
.e-strip {
  position: absolute;
  inset-block-end: 1rem;
  inset-inline-start: 1rem;
  width: 17rem;
  display: grid;
  gap: 0.5rem;
  padding: 0.6rem 0.7rem;
  background: rgba(12, 10, 8, 0.8);
  border: 1px solid var(--e-hairline);
  border-radius: var(--e-radius);
}
.e-strip__head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.e-strip__state { font-size: var(--e-text-small); font-weight: 600; color: var(--e-bone); }
.e-strip__wave { width: 100%; height: 2.6rem; display: block; border-radius: var(--e-radius); background: rgba(232, 223, 202, 0.04); }
.e-strip__clips { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.e-strip__clip {
  font: inherit;
  font-size: var(--e-text-micro);
  color: var(--e-bone-dim);
  background: rgba(232, 223, 202, 0.06);
  border: 1px solid var(--e-hairline);
  border-radius: var(--e-radius);
  padding: 0.15rem 0.35rem;
  cursor: pointer;
}
.e-strip__clip[data-selected="true"] { color: #f3e8d1; border-color: var(--e-amber-dim); background: rgba(223, 168, 96, 0.16); }
.e-strip__help { display: flex; flex-wrap: wrap; gap: 0.35rem 0.6rem; }
.e-strip__help span { display: inline-flex; align-items: center; gap: 0.25rem; font-size: var(--e-text-micro); color: var(--e-bone-muted); }

/* ---- segmented control ------------------------------------------------- */
/* Square corners and a hairline: the same instrument language as the panels,
   not a pill. The selected option is filled, not underlined - an underline is
   what a tab means in this interface. */
.e-seg { display: inline-flex; border: 1px solid var(--e-hairline); border-radius: 2px; overflow: hidden; }
.e-seg__option {
  appearance: none;
  border: 0;
  border-inline-end: 1px solid var(--e-hairline);
  background: transparent;
  color: var(--e-bone-dim);
  font: inherit;
  font-size: var(--e-text-micro);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  padding: 0.42rem 0.9rem;
  cursor: pointer;
}
.e-seg__option:last-child { border-inline-end: 0; }
.e-root[lang="ar"] .e-seg__option { letter-spacing: 0; text-transform: none; font-size: var(--e-text-small); }
.e-seg__option[aria-checked="true"] { background: rgba(223, 168, 96, 0.16); color: var(--e-bone); }
.e-seg__option:focus-visible { outline: 1px solid var(--e-hairline-strong); outline-offset: -2px; }

/* ---- transitions ------------------------------------------------------- */
.e-fade { opacity: 0; transition: opacity var(--e-base) var(--e-enter); }
.e-fade[data-shown="true"] { opacity: 1; }
.e-rise { transform: translateY(6px); transition: transform var(--e-slow) var(--e-enter), opacity var(--e-slow) var(--e-enter); }
.e-rise[data-shown="true"] { transform: none; }
/* The Reduce motion switch, which set an attribute nothing matched. It is the
   same effect as the media query, asked for by the player instead of by the OS. */
.e-root[data-reduce-motion] *,
.e-root[data-reduce-motion] *::before,
.e-root[data-reduce-motion] *::after {
  transition-duration: 1ms !important;
  animation-duration: 1ms !important;
}
.e-root[data-reduce-motion] .e-rise,
.e-root[data-reduce-motion] .e-rise[data-shown="true"] { transform: none; }

/* The High contrast switch: hairlines and labels get the last of the range the
   palette has, without changing the material. */
.e-root[data-contrast] { --e-hairline: rgba(232, 223, 202, 0.34); --e-hairline-strong: rgba(232, 223, 202, 0.6); }
.e-root[data-contrast] .e-label,
.e-root[data-contrast] .e-readout__label,
.e-root[data-contrast] .e-hud__line { color: var(--e-bone); }

@media (prefers-reduced-motion: reduce) {
  .e-rise, .e-rise[data-shown="true"] { transform: none; }
  .e-rail--indeterminate .e-rail__fill { animation: none; width: 100%; opacity: 0.5; }
}

/* The recorder panel: the mechanic's own surface, sized for its content. */
.e-recorder {
  position: absolute;
  inset-block-end: 1rem;
  inset-inline-end: 1rem;
  width: 21.5rem;
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  gap: 0.5rem;
  padding: 0.75rem 0.85rem 0.9rem;
  pointer-events: auto;
}
.e-recorder .e-tabs { flex-wrap: wrap; gap: 0.15rem; }
.e-recorder .e-hud__line {
  /* A clue is a sentence, not a label: it wraps, it never runs off the panel. */
  overflow-wrap: anywhere;
  line-height: 1.55;
  font-size: var(--e-text-small);
}
.e-recorder .e-strip__clips { gap: 0.3rem; }
.e-recorder .e-strip__clip { padding: 0.2rem 0.4rem; }
`;

const STYLE_ID = "echo-ui-styles";

/** Installs the sheet once per document; returns the element it wrote. */
export const installStyles = (doc: Document): HTMLStyleElement => {
  const existing = doc.getElementById(STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = FONT_CSS + tokenCss() + COMPONENT_CSS;
  doc.head.append(style);
  return style;
};

export const stylesheet = (): string => FONT_CSS + tokenCss() + COMPONENT_CSS;

/**
 * The interface stylesheet, built from the tokens.
 *
 * One sheet, one class prefix (`e-`), no inline styling anywhere in the
 * components. A screen that needs a new visual pattern adds it here first, which
 * is the rule that keeps six screens reading as one system.
 */
import { tokenCss } from "./tokens.js";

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
.e-root ::selection { background: var(--e-oxide-dim); }

/* ---- layers ------------------------------------------------------------ */
.e-layer { position: absolute; inset: 0; display: grid; pointer-events: none; }
.e-layer--interactive { pointer-events: auto; }
.e-scrim {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(120% 90% at 50% 40%, rgba(8, 7, 6, 0.35), rgba(6, 5, 4, 0.82) 70%),
    linear-gradient(to top, rgba(6, 5, 4, 0.9), rgba(6, 5, 4, 0.25));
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
  background: rgba(14, 12, 10, 0.88);
  border: 1px solid var(--e-hairline);
  border-radius: var(--e-radius);
  box-shadow: var(--e-shadow);
  backdrop-filter: blur(3px) saturate(0.9);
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
  color: var(--e-bone-muted);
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
  color: var(--e-bone-dim);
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
  grid-template-columns: minmax(8rem, 1fr) minmax(9rem, 14rem) 4.5rem;
  align-items: center;
  gap: var(--e-space-lg);
  padding-block: 0.65rem;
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

.e-rail { position: relative; height: 1px; background: rgba(232, 223, 202, 0.16); overflow: hidden; }
.e-rail__fill { position: absolute; inset-block: 0; inset-inline-start: 0; width: 0; background: var(--e-amber); transition: width var(--e-base) var(--e-enter); }
.e-rail--indeterminate .e-rail__fill {
  width: 28%;
  animation: e-rail-travel 1.9s cubic-bezier(0.5, 0, 0.5, 1) infinite;
}
@keyframes e-rail-travel {
  0% { inset-inline-start: -30%; }
  100% { inset-inline-start: 100%; }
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
  backdrop-filter: blur(2px);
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
.e-hud { position: absolute; inset: 0; }
.e-hud__corner { position: absolute; inset-block-start: 1rem; inset-inline-start: 1.1rem; display: grid; gap: 0.3rem; }
.e-hud__line { font-size: var(--e-text-micro); letter-spacing: 0.1em; color: var(--e-bone-muted); font-variant-numeric: tabular-nums; }
.e-root[lang="ar"] .e-hud__line { letter-spacing: 0; font-size: var(--e-text-small); }
.e-crosshair {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  width: 3px;
  height: 3px;
  margin: -1.5px 0 0 -1.5px;
  background: rgba(232, 223, 202, 0.55);
  border-radius: 50%;
  transition: transform var(--e-quick) var(--e-enter), background-color var(--e-quick) var(--e-enter);
}
.e-crosshair[data-active="true"] { transform: scale(1.8); background: var(--e-amber); }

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

/* ---- transitions ------------------------------------------------------- */
.e-fade { opacity: 0; transition: opacity var(--e-base) var(--e-enter); }
.e-fade[data-shown="true"] { opacity: 1; }
.e-rise { transform: translateY(6px); transition: transform var(--e-slow) var(--e-enter), opacity var(--e-slow) var(--e-enter); }
.e-rise[data-shown="true"] { transform: none; }
@media (prefers-reduced-motion: reduce) {
  .e-rise, .e-rise[data-shown="true"] { transform: none; }
  .e-rail--indeterminate .e-rail__fill { animation: none; width: 100%; opacity: 0.5; }
}
`;

const STYLE_ID = "echo-ui-styles";

/** Installs the sheet once per document; returns the element it wrote. */
export const installStyles = (doc: Document): HTMLStyleElement => {
  const existing = doc.getElementById(STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = tokenCss() + COMPONENT_CSS;
  doc.head.append(style);
  return style;
};

export const stylesheet = (): string => tokenCss() + COMPONENT_CSS;

# UI direction — THE LAST ECHO

**One line:** the interface is a field instrument, not a video-game HUD. It looks like
equipment that was carried to the site in a canvas bag, and like paper that came out of it.

## Why this direction

The game is an Egyptian excavation site, seen by a restoration engineer, through a tape
recorder. The two things the player touches are *instruments* (the recorder, the lamp) and
*documents* (notes, labels, tapes). A UI in the modern game idiom — glass panels, neon
accents, pill buttons — would describe a different game. A UI made of hairlines, engraved
labels, oxide red and warm paper describes this one.

Everything on screen therefore belongs to one of two materials:

| layer | material | used for |
|---|---|---|
| **instrument** | matte near-black panel, 1px hairline, engraved small-caps label, phosphor-amber readout, tabular numerals | loading, menus, pause, settings, recorder strip, prompts |
| **document** | warm paper, typewritten label, punched slot, oxide stamp | subtitles, notes, chapter cards |

The world is always the brightest thing on screen. The UI never competes with it: panels sit
at 88–94% opacity over a scrim, hairlines stay under 30% contrast, and nothing glows.

## Language and direction

**Arabic is the primary UI language and the layout is right-to-left.** The dialogue is
Egyptian Arabic, the cast is Egyptian, and a left-to-right Arabic game reads as a port. The
English name is kept as the *title mark* — `الصدى الأخير` set large, `THE LAST ECHO` beneath
it in wide-tracked capitals — because the project, the repository and the player's own words
use the English name, and a bilingual title mark is what a shipped Egyptian game does.

English is a full second locale, not a translation overlay: the same component tree, the same
tokens, `dir="ltr"` on the root. Every layout is written in logical properties
(`margin-inline-start`, `inset-inline-end`, `border-inline-start`), so switching direction
mirrors the entire interface without a second stylesheet. Directional glyphs (chevrons, the
progress arrow) flip through `--e-dir`.

## Type

One family carries both languages: **Noto Sans Arabic** (SIL OFL 1.1), which has Latin and
Arabic in the same skeleton, so a mixed string does not jump between two typefaces.

- Display: 300 weight, generous negative tracking in Arabic, positive tracking in Latin caps.
- Text: 400/500 at 15–17px equivalent.
- Labels: 500, 11px, +0.14em tracking, uppercase in Latin, un-tracked in Arabic (Arabic
  letter-spacing breaks the joins; the stylesheet zeroes it for `[lang="ar"]`).
- Numerals: always `font-variant-numeric: tabular-nums` — a counter that reflows while it
  counts is the clearest tell of a prototype.

## Scale

Type sizes are a modular scale (1.2) anchored on a root that is fluid in viewport width and
clamped: `clamp(14px, 0.62vw + 8px, 20px)`. Panels are sized in `em`, so the whole interface
scales with one number — which is also what the **UI scale** setting writes. The capture
harness runs at 1280×720 and 1600×900; a player runs at 1080p or 1440p. The same panel is
correct at all four because nothing is positioned in raw pixels.

## Motion

Mechanical, never bouncy. Durations 90 / 160 / 240 / 420 / 700 ms, ease
`cubic-bezier(0.2, 0.7, 0.3, 1)` for entering and `cubic-bezier(0.4, 0, 0.2, 1)` for leaving.
Menus slide their focus rule; panels fade and rise 6px; the loading rail travels, it does not
pulse. `prefers-reduced-motion` collapses every duration to 0 and drops the rise.

## Hierarchy

Three levels, no more: **the world**, **one panel**, **one action**. A screen that needs two
panels side by side (settings) splits into a category rail and a content column, never into
two floating cards. Focus is shown by a hairline that fills, not by a glow.

## Signature

Four things appear on every instrument surface and nowhere else: the **hairline frame**, the
**corner ticks** at panel corners (6px, 1px, 45% opacity), the **oxide rule** under a section
title, and the **tabular counter**. They are what make six screens read as one system.

## What this replaces

The right-to-left calibration panel that shipped in the runtime was a developer tool: a
grid of controls with no hierarchy, in the corner of every frame. Its controls are rebuilt
here as a real **settings screen** and as the **recorder strip** on the HUD, on the same
tokens and the same components. There is one interface after this, not two.

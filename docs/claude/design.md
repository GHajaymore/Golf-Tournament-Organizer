# Design

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: themes, colour tokens, contrast, overflow. Index: `CLAUDE.md`.

## Design

- Two grounds, one set of tokens: `DARK_GROUND` and `LIGHT_GROUND` in `src/lib/themes.ts`.
  Components read `--color-*` custom properties and never hard-code a colour.
- The ramp reverses between grounds, so low steps are always foreground and high steps always
  background, whichever ground you are on.
- **The club's one setting drives the console and the public board.** `themeCss` is their
  stylesheet, so a club that picks its look gets it on every organizer screen and on `/live`.
  `auto` resolves dark unless the device asks for light. There was briefly a `playerThemeCss`
  resolving auto light-first; it made one club look like two products.
- **The player app wears the club's theme too — reversed 2026-09-24.** For five days
  (2026-09-19) it wore a fixed hand-hung scoreboard, the same green field at every club; Ajay's
  call since is one club theme, chosen once in settings, on the console, the public board AND the
  player app. `(player)/layout.tsx` renders `themeCss` and says why. This entry described the
  fixed scoreboard as current until 2026-10-10, and the organizer's guide repeated it to clubs —
  found by reading the first sheet of the printed guide, not by any test.
- **Outdoor legibility is a product requirement, not a nicety.** Scores are read on a phone in
  direct sun, and `SUNLIGHT_RATIO` is 7:1 on the dark ground against 4.5 on the light one.
  `sunlightVerdict` grades whatever ground the theme actually renders — so `auto` is graded as
  dark, and a club failing the bar is told that switching to Light is the remedy.
- Grid and flex children need `min-width: 0` to be allowed to shrink; `minmax(0, 1fr)`
  constrains the track, not the item. Anything wide (tables, scorecards) gets its own
  `overflow-x: auto` wrapper, so the page body never scrolls sideways.

## Moved from CLAUDE.md (20 Nov 2026): Design

Two grounds, one set of tokens (`DARK_GROUND`, `LIGHT_GROUND` in `src/lib/themes.ts`); components read
`--color-*` properties and never hard-code a colour. One club theme drives the console, the public board
AND the player app (`themeCss`). Outdoor legibility is a requirement (`SUNLIGHT_RATIO` 7:1 on dark, 4.5 on
light). Grid/flex children need `min-width: 0`; anything wide gets its own `overflow-x: auto` wrapper.
`docs/claude/design.md`.


## A refusal said on blur waits for the press (B165)

A box that refuses what was typed when it is left draws its line at the mousedown of the button the organizer pressed to leave it; the redraw and the scroll (`bringIntoView`) moved the button before mouseup and the press was lost. Say such a refusal through `saidAfterPress(() => set...)` (`src/lib/after-the-press.ts`): at once when no press is under way (a Tab), otherwise one task after the press's mouseup and click. A finger is NOT "no press": its pointerup comes BEFORE the compatibility mousedown that blurs the box, so the hold starts on pointerdown or mousedown and a touch pointerup does not end it. It is never stuck: keydown, window blur, visibilitychange, dragend, contextmenu, pointercancel and a ceiling timer all say what is held. Still `role="alert"`, still beside the box. `a-refusal-on-blur-waits-for-the-press.test.ts` sweeps every `onBlur` so a new one cannot bypass it.


## The card's roles (design C, 6 Dec 2026)

Design C, The Scorecard, is drawn from eight roles that are NOT in `varsForPresets`: `--color-band`, `--color-on-band`, `--color-on-band-muted`, `--color-band-line`, `--color-link`, `--color-ring`, `--color-hi`, `--color-on-hi`. `cardRolesFor(theme, ground)` solves them from the same ramps (`themeScale`) and `cardCss(theme, selector)` emits them through the same `declarations()` filter, so nothing a club typed reaches the sheet. They are solved for BOTH grounds (`themes.test.ts`, "the card's roles": every preset pair and every hue at three saturations; text 7:1 on the band, the lit cell and, on dark, the link and the tint; 4.5 on paper) and emitted only under `[data-card]`, which nothing sets until C1, so production's stylesheet is unchanged. `src/components/card/card.css` is scoped the same way, holds no hex, and is held to it by `the-card-look-is-scoped.test.ts`. Three things measured, not chosen: the link is accent-200 on both grounds (accent-300 is 6.87:1 on a dark Violet card); inside the lit cell every word is `--color-on-hi` and marks are `currentColor` (`--color-text` on it was 1.04:1 on dark, and the ring can be the lit colour); the band and the lit cell do not invert on dark (the spec's order of authority: the look follows the UI/UX spec). At switch-on the roles fold into `varsForPresets` and `cardCss` is deleted. Building blocks: `src/components/card/`.

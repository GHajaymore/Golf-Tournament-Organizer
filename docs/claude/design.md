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

**Where the two grounds are written (25 Dec 2026):** `src/lib/theme-grounds.ts`, a leaf with no imports. `themes.ts` passes them on, so read them from there as before. `global-error.tsx` reads the leaf: it is in every page's scripts, and through `themes.ts` it brought the whole colour system (5 KB compressed) to every phone. `the-console-shell-stays-light.test.ts` holds both.

## Moved from CLAUDE.md (20 Nov 2026): Design

Two grounds, one set of tokens (`DARK_GROUND`, `LIGHT_GROUND` in `src/lib/themes.ts`); components read
`--color-*` properties and never hard-code a colour. One club theme drives the console, the public board
AND the player app (`themeCss`). Outdoor legibility is a requirement (`SUNLIGHT_RATIO` 7:1 on dark, 4.5 on
light). Grid/flex children need `min-width: 0`; anything wide gets its own `overflow-x: auto` wrapper.
`docs/claude/design.md`.


## A refusal said on blur waits for the press (B165)

A box that refuses what was typed when it is left draws its line at the mousedown of the button the organizer pressed to leave it; the redraw and the scroll (`bringIntoView`) moved the button before mouseup and the press was lost. Say such a refusal through `saidAfterPress(() => set...)` (`src/lib/after-the-press.ts`): at once when no press is under way (a Tab), otherwise one task after the press's mouseup and click. A finger is NOT "no press": its pointerup comes BEFORE the compatibility mousedown that blurs the box, so the hold starts on pointerdown or mousedown and a touch pointerup does not end it. It is never stuck: keydown, window blur, visibilitychange, dragend, contextmenu, pointercancel and a ceiling timer all say what is held. Still `role="alert"`, still beside the box. `a-refusal-on-blur-waits-for-the-press.test.ts` sweeps every `onBlur` so a new one cannot bypass it.


## The card's roles (design C, 6 Dec 2026)

Design C, The Scorecard, is drawn from ten roles that are NOT in `varsForPresets`: `--color-band`, `--color-on-band`, `--color-on-band-muted`, `--color-band-line`, `--color-band-rule`, `--color-link`, `--color-tint`, `--color-ring`, `--color-hi`, `--color-on-hi`. `cardRolesFor(theme, ground)` solves them from the same ramps (`themeScale`) and `cardCss(theme, selector)` emits them through the same `declarations()` filter, so nothing a club typed reaches the sheet. They are solved for BOTH grounds (`themes.test.ts`, "the card's roles": every preset pair and every hue at three saturations; text 7:1 on the band, the lit cell and, on dark, the link and the tint; 4.5 on paper) and emitted only under `[data-look="card"]` (it was `[data-card]` until S0c: the print kit sets `data-card` on every printed card), which only `RoomCard` sets, on its own wrapper, so `themeCss` is unchanged and a room in the new look can stand beside one in the old. `src/components/card/card.css` is scoped the same way, holds no hex, and is held to it by `the-card-look-is-scoped.test.ts`. Three things measured, not chosen: the link is accent-200 on both grounds (accent-300 is 6.87:1 on a dark Violet card); inside the lit cell every word is `--color-on-hi` and marks are `currentColor` (`--color-text` on it was 1.04:1 on dark, and the ring can be the lit colour); the band and the lit cell do not invert on dark (the spec's order of authority: the look follows the UI/UX spec). When the last old screen is deleted the roles can fold into `varsForPresets` and `cardCss` goes. Building blocks: `src/components/card/`.

## Palette-ready tokens and fixed meaning (S0c, 8 Dec 2026)

Ajay, 8 Dec: Albatross clubs will supply a main colour, an accent and a light or dark ground; sunlight contrast is enforced by adjusting the shade; score, error, warning and Live/Final colours are fixed on every club. The colour system is ready for it now, with no visible change:

- **One input, one derivation.** `ClubPalette` (`main`, `accent`, `ground`, and `bar`: `"stored"` or `"sunlight"`) and `paletteOf(theme, bar)` (`bar` required). `deriveTokens(palette, ground)` returns the stylesheet tokens (`vars`), the card roles plus meaning (`card`), and every shade the sunlight bar moved (`adjustments`, before and after). `themeVarsFor`, `varsForPresets`, `themeCss`, `cardRolesFor` and `cardCss` are wrappers over it. On the stored bar production is byte-identical for every stored look: `stored-themes-are-byte-identical.test.ts` pins hashes recorded on #1492's head before S0c changed a line.
- **The sunlight bar** is `outdoorBar(ground)` (7 dark, 4.5 light; 400 keeps 5.5 on light), judged against the page, the card AND the raised card (`--color-surface-2`), by the same `solveLightness`: the shade moves, never the hue. A typed main colour (`exact`) is drawn as the band when white or near-black words clear 7 on it, otherwise its lightness moves the shorter way. `ENFORCED_PAIRS` names every pair guaranteed; `themes.test.ts` "any palette is readable in sun" measures them over 1,000 seeded palettes and a 1-degree sweep at saturation 0.25 and 0.95, from the emitted stylesheet.
- **Meaning is `semanticVars(ground)`**, which takes no palette (UI/UX Lead's table): one green per ground (`#8dde85` dark, `#215f1c` light) for good, under par, Live, Saved and money owed to you; ink for over par and Final; danger and warning unchanged; the lit Now cell `#9ee198` with `#0b2009` words on both grounds. `SEMANTIC_TOKENS` lists them. Until C1 only danger, its tint and warning reach `themeCss` (unchanged); the rest are emitted by `cardCss` under the card's scope. No meaning token is drawn on `--color-band`: on the band a status is `--color-on-band` and its word.
- **Guards:** `meaning-is-not-a-club-colour.test.ts` (500 seeded palettes at the sink; one source, both assignment forms; no mix of meaning with a club colour; the ratchet `LEGACY_MEANING_ON_THE_SECOND_COLOUR`, 145 uses of the second colour in 64 files, which C1 to C5 shrink as they move screens onto the meaning tokens). Hue distance still refuses a stored pair under 24 degrees (`pairVerdict`), because until every screen has moved, the stored second colour still carries meaning.

## The room kit (RD-03, 14 Dec 2026)

Every redesigned set-up room is made of the parts in `src/components/room/`. Measures: the UI/UX Lead's RD-01 spec. All states are on `/styleguide` (`#kit-dark`, `#kit-light`), which is development only.

- **`RoomCard` wears the look itself**, by drawing `CardLook` (`src/components/CardLook.tsx`, outside the kit's two folders so a box the frame opens may wear the look too), the one file in `src` that sets `data-look="card"`; Home's card (`HomeCard`) draws the same wrapper (27 Dec 2026). Home's own rules are a text the card sends (`home-sheet.ts`), so while `home` is building today's Home is sent no sheet for them; the scope test reads that text beside the two sheets. **Whatever draws a room for a page imports `card.css`, then `room.css`** (the create's doors `create.css` too): not `RoomCard`, because Home loads the create late and a late part brings no sheet (26 Dec 2026). The console layout sends `cardCss(theme, '#club-theme [data-look="card"]')` once beside `themeCss`: colours only. A page that mounts no room gets no component, no stylesheet and no different pixel (`the-card-look-is-scoped.test.ts` walks the three layouts' imports).
- **One row open at a time, and the card holds which.** `SetupRow`'s Change opens its editor and closes the last one, unless that one holds an unsaved change (`saves[row].dirty`): then it stays and the dock says "Save or cancel this line first." Nothing is open on arrival but the row `arriveOpen` names (a question the app needs answered, or `?open=tees`). Every other press that would close a row asks `room.closeRow()` first ("Use the standard", Customise folding), and a save that answers late closes only the row it was pressed on.
- **A dialog is drawn outside the card**, by the room: `.c-card` is a size container that clips, so a `position: fixed` dialog inside it is cut off. A lock note's way out may be a press (`WayOut.onPress`) that asks the room to open it.
- **`SetupRow` writes no rule.** `mark` is `markOf`'s answer; `rowStateOf` only picks the shape: standard, changed, answered, asks, unset, locked. `asks` is the room's word that the app needs the answer; only then is an empty row lit. `standardSays` is the standard as a person reads it, never the stored text. A fixed row names one of the card's `lockNotes`. `press` replaces Change with a link to another room, or with an explanation (`reads`), which an archived event leaves alone.
- **`Choice`** is native radios, one to three across; `Tick` is the yes beside it. **`Customise`** is the one disclosure: its words are handed in, because the spelling follows the country.
- **`Dock` is the only filled button in a room**, and a prop of the card, so there is one: the open row's Save with Cancel, else the press handed in, else none while the event waits for a day. A refusal from the server is `problem`, over the button. A button at work is `aria-disabled`, not `disabled`, so it keeps the keyboard. **A press that becomes another act takes nothing for one second** (`useJustChanged`): a second tap on "Save tees" must not publish the event. A label that changes while the act does not ("Remove 3 players") hands in `act`. A unit test that presses the dock right after a save needs pretend time; `press` in `pressable.ts` then waits the second out.
- **`useHeldRows`**: a list somebody presses in keeps the order it was first seen in until the round or the pressed figure changes. A row the list has lost keeps its place and its last words; a new one is put at the end. Nothing that can change while somebody is pressing stands above what they press.
- **`RoomState`**: empty, waiting (with `loading`, four blank ruled lines), refused, locked.
- **Cost.** `themeCss` works out only what it draws, and a ramp once solved is kept (`theme-css-does-no-extra-work.test.ts` counts the shades tried). The frame that draws above a room sets `--r-above` when its height changes.
- **A block nobody draws yet** is listed with the room it is written for (`WAITS_FOR_ROOM` in `domain-is-reachable.test.ts`) and fails the day that room is switched on without it. A sample on `/styleguide` does not count as drawn.

## A part loaded late brings no style sheet (26 Dec 2026)

A component loaded with `dynamic()` or `lazy()` imports no style sheet, nor does anything it imports. **The module that loads it imports the sheet** (`LifecycleStepperLazy` brings `lifecycle-stepper.css`), so the style comes with the page and only the script comes late. Why: a screen whose server render failed is drawn in the browser, and React shows nothing of it until each style sheet it asked for is in. A sheet the page did not name is fetched through a link React adds itself; if that link is swept away before the sheet arrives, which happens when the files come in an unlucky order, the page stays white for a minute, with no message and no way back. Measured on a failed dashboard: 50 white in 1,200. A `loading` is not a cure. Home's create form is the same: `CreateEventLazy` brings the card's, the room's and the create's sheets. What it costs is style on console pages that do not draw the part (the stepper's and the two frames' sheets are about 6 KB gzipped together), and one more care: **a sheet that comes with every page may name nothing another component uses**. The sign-up poster shared three class names with the phone's frame, and on a phone its link would have spread over whatever it stands in. `late-parts-bring-no-style.test.ts` holds both; `package.json`'s `sideEffects` names the module that imports a sheet, so it moves with the import.

## A button that says a name wraps (23 Dec 2026)

`.btn` is `white-space: nowrap`: right for "Save", wrong for "Replace <player>", which pushes a 320px page sideways. A name is never cut short with an ellipsis on a button that acts on a person, because two members can share their first 25 letters. So:

- **`btn btn-name`** for a button, link or tick label whose words carry a player, club, tournament or round. It keeps its own width, stops at its column and wraps inside itself; one line looks like any `.btn`, and it is 48px under a finger. **`btn-block`** where the button has its column to itself. Never both, and never on `.btn` itself (about 700 uses that must stay on one line).
- **Only in a row that wraps, a column or a grid.** In a table cell, a row that cannot wrap or a fixed width (`btn-icon` is 34px), `overflow-wrap: anywhere` squeezes the words to single letters.
- **The label is one piece.** Text beside a `<span>` is two flex items and wraps as two columns: put both in one `<span>`. An icon beside it is fine.
- **An inline `minHeight` beats the class**: write 48 or nothing.
- **`ConfirmButton` takes `saysAName`** when either press says a name; without it the second press stays on one line, as it must in a table row.
- `a-button-that-says-a-name-wraps.test.ts` sweeps every screen and lists each exemption with its reason. It cannot see a name that arrives as `.label`: pin that one by hand.

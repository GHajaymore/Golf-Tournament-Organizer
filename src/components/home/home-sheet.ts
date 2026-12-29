/**
 * HOME'S OWN SHEET (K7, the Home design of 27 Dec 2026, section 2), written here and sent by `HomeCard` in a `style` of its own.
 *
 * WHY NOT A `.css` FILE. A sheet a page imports is sent with that page whatever it draws, so a `home.css` would reach today's Home
 * while `home` is still "building". These rules are in the page only when the card is: switched off, nobody is sent them, and no
 * script either (the card is drawn on the server). The pull request that turns `home` on may make this a file.
 *
 * THE SAME RULES AS THE CARD'S TWO SHEETS, held by the same test (`the-card-look-is-scoped.test.ts` reads this text beside
 * `card.css` and `room.css`): every selector starts with `[data-look="card"]`, every colour is a token, nothing muted is drawn on
 * the lit cell and no meaning colour on the band. Measures are the kit's scale and nothing else: 4, 8, 14, 16, 24, 32.
 *
 * NOTHING ON HOME IS CUT SHORT. The kit's band, facts and totals shorten a long word with an ellipsis; Home's wrap instead (the
 * club's name, a date line, a team's name, "Week 12 of 20"), and a cell's marks go onto a second line at 320.
 *
 * ITS LABELS ARE 13, THE CONSOLE'S TYPE FLOOR (29 Dec 2026), at the room rows' own tracking; the card's 11.5 stays where a card is
 * not on a console screen. So they fit: the facts stand two by two until the card is 480 wide (four across, a phone's cell broke
 * "Stableford" inside the word), and a total's cell is never narrower than its label on one line ("Play · now").
 *
 * THE ROW THAT FOLDS STANDS OPEN FROM 600 ONLY WHERE THE BROWSER CAN STAND IT OPEN. The list is opened by a pseudo-element an older
 * iPad or Firefox does not know; there the row would be dead over a shut list. So both rules, the open list and the row that
 * no longer takes a press, sit in one block that asks first, and a browser that cannot keeps a fold that works at every width.
 *
 * HOME'S DOCK (H2 step 5, the last rules). The room kit's, in Home's own width: no room's side margins, and the outlined presses
 * under the filled one on a phone, left of it from 600. A long act wraps and is never cut. No comment stands inside the sheet: the
 * test reads its rules without taking comments off.
 */
export const HOME_CSS = `
[data-look="card"].h-room {
  display: block;
  width: 100%;
  min-width: 0;
  color: var(--color-text);
  container-type: inline-size;
  container-name: h-room;
}
[data-look="card"] .h-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  align-items: start;
  min-width: 0;
}
[data-look="card"] .h-home {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 760px;
  min-width: 0;
}
[data-look="card"] .h-home .c-club {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
}
[data-look="card"] .h-home .c-lab {
  font-size: 13px;
  line-height: 16px;
  letter-spacing: 0.05em;
}
[data-look="card"] .h-home .c-facts .c-fig {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
}
@container (max-width: 479px) {
  [data-look="card"] .h-home .c-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  [data-look="card"] .h-home .c-facts > div:nth-child(odd) {
    border-left: 0;
  }
  [data-look="card"] .h-home .c-facts > div:nth-child(n + 3) {
    border-top: 1px solid var(--color-rule);
  }
}
[data-look="card"] .h-home .c-tot {
  grid-template-columns: minmax(min-content, 1.35fr) minmax(min-content, 1fr) minmax(min-content, 1fr);
}
[data-look="card"] .h-home .c-tot .c-lab {
  white-space: nowrap;
}
[data-look="card"] .h-home .c-tot .sub {
  white-space: normal;
  overflow: visible;
  overflow-wrap: break-word;
}
[data-look="card"] .h-home .c-ticks {
  flex-wrap: wrap;
  row-gap: 8px;
  padding: 4px;
  margin-left: -4px;
}
[data-look="card"] .h-none {
  color: var(--color-text-muted);
}
[data-look="card"] .h-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
[data-look="card"] .h-light {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}
@media (prefers-reduced-motion: no-preference) {
  [data-look="card"] .h-light {
    animation: h-live 1.6s ease-in-out infinite;
  }
}
@keyframes h-live {
  50% {
    transform: scale(0.5);
  }
}
[data-look="card"] .h-body {
  min-width: 0;
}
[data-look="card"] .h-job {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 16px;
}
[data-look="card"] .h-job-kicker {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 16px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}
[data-look="card"] .h-job[data-home-refused] .h-job-kicker,
[data-look="card"] .h-job[data-home-held] .h-job-kicker {
  color: var(--color-text);
}
[data-look="card"] .h-job-kicker svg {
  flex: none;
  font-size: 16px;
}
[data-look="card"] .h-job-says {
  margin: 0;
  min-width: 0;
  font-family: var(--font-heading);
  font-style: italic;
  font-weight: 600;
  font-size: 22px;
  line-height: 28px;
  color: var(--color-text);
  overflow-wrap: anywhere;
}
[data-look="card"] .h-job-says:focus-visible {
  outline: 3px solid var(--color-ring);
  outline-offset: 4px;
}
[data-look="card"] .h-job-why {
  margin: 0;
  min-width: 0;
  max-width: 60ch;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--color-tint);
  box-shadow: inset 4px 0 0 var(--color-warning);
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
  color: var(--color-text);
  overflow-wrap: anywhere;
}
@container h-room (min-width: 380px) {
  [data-look="card"] .h-job-says {
    font-size: 26px;
    line-height: 32px;
  }
  [data-look="card"] .h-job-why,
  [data-look="card"] .h-rather {
    font-size: 16px;
    line-height: 24px;
  }
}
@container h-room (min-width: 600px) {
  [data-look="card"] .h-job {
    padding: 24px;
  }
  [data-look="card"] .h-job-says {
    font-size: 30px;
    line-height: 36px;
  }
}
[data-look="card"] .h-home .r-dock {
  margin-left: 0;
  margin-right: 0;
}
[data-look="card"] .h-home .r-two {
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  min-width: 0;
}
[data-look="card"] .h-home .r-two > * {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
[data-look="card"] .h-home .r-second {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 48px;
  white-space: normal;
  text-align: center;
  text-decoration: none;
  overflow-wrap: anywhere;
}
@container h-room (min-width: 600px) {
  [data-look="card"] .h-home .r-two {
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  [data-look="card"] .h-home .r-two > * {
    width: auto;
  }
}
[data-look="card"] .h-also {
  min-width: 0;
  padding: 0 16px 16px;
}
[data-look="card"] .h-also-rows {
  margin: 0;
  padding: 0;
  list-style: none;
  min-width: 0;
}
[data-look="card"] .h-also-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
  min-height: 56px;
  padding: 8px 0;
  border-top: 1px solid var(--color-rule);
  color: var(--color-text);
  text-decoration: none;
  font-size: 15px;
  line-height: 22px;
}
[data-look="card"] .h-also-row:focus-visible,
[data-look="card"] .h-also-rest > summary:focus-visible {
  outline: 3px solid var(--color-ring);
  outline-offset: 4px;
}
[data-look="card"] .h-also-says {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
[data-look="card"] .h-also-says svg {
  flex: none;
  margin-top: 2px;
  font-size: 16px;
}
[data-look="card"] .h-also-go {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  flex: none;
  max-width: 50%;
  min-width: 44px;
  min-height: 48px;
  color: var(--color-link);
  font-weight: 650;
  text-align: right;
  overflow-wrap: anywhere;
}
[data-look="card"] .h-also-rest > summary {
  display: flex;
  align-items: center;
  min-height: 48px;
  border-top: 1px solid var(--color-rule);
  color: var(--color-link);
  font-size: 15px;
  font-weight: 650;
  cursor: pointer;
}
[data-look="card"] .h-more {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
[data-look="card"] .h-more .h-more-press {
  gap: 4px;
  min-height: 48px;
  font-size: 15px;
}
[data-look="card"] .h-more-sheet {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
[data-look="card"] .h-more-sheet > li {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
[data-look="card"] .h-more-sheet p {
  max-width: 60ch;
}
[data-look="card"] .h-more-held {
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--color-tint);
  box-shadow: inset 4px 0 0 var(--color-warning);
  font-size: 15px;
  line-height: 22px;
  color: var(--color-text);
}
@container (min-width: 560px) {
  [data-look="card"] .h-also {
    padding: 0 24px 16px;
  }
  [data-look="card"] .h-also-row {
    min-height: 52px;
  }
}
[data-look="card"] .h-foot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 14px 16px 16px;
  border-top: 1px solid var(--color-rule);
  font-size: 13px;
  line-height: 20px;
  color: var(--color-text-muted);
}
[data-look="card"] .h-foot p {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-look="card"] .h-lock {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
[data-look="card"] .h-lock svg {
  flex: none;
  font-size: 16px;
  margin-top: 2px;
}
[data-look="card"] .h-foot a {
  color: var(--color-link);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 3px;
}
@media (pointer: coarse) {
  [data-look="card"] .h-foot a {
    display: inline-flex;
    align-items: center;
    min-height: 48px;
  }
}
@container (min-width: 560px) {
  [data-look="card"] .h-foot {
    padding: 16px 24px 24px;
  }
}
[data-look="card"] .h-aside {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 760px;
  min-width: 0;
}
[data-look="card"] .h-part {
  min-width: 0;
}
[data-look="card"] .h-part-name {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 700;
  line-height: 16px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}
[data-look="card"] .h-rather {
  margin: 0;
  max-width: 60ch;
  font-size: 15px;
  line-height: 22px;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}
[data-look="card"] .h-fold > summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  margin: 0;
  padding: 0 4px;
  border-top: 1px solid color-mix(in srgb, var(--color-text) 22%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--color-text) 22%, transparent);
  cursor: pointer;
}
[data-look="card"] .h-fold[open] > summary {
  margin-bottom: 8px;
}
[data-look="card"] .h-fold > summary:focus-visible {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}
@supports selector(::details-content) {
  @container h-room (min-width: 600px) {
    [data-look="card"] .h-fold::details-content {
      display: block;
      content-visibility: visible;
    }
    [data-look="card"] .h-fold > summary {
      min-height: 0;
      margin: 0 0 8px;
      padding: 0;
      border: 0;
      cursor: default;
      list-style: none;
      pointer-events: none;
    }
    [data-look="card"] .h-fold > summary::-webkit-details-marker {
      display: none;
    }
  }
}
@container h-room (min-width: 960px) {
  [data-look="card"] .h-cols {
    grid-template-columns: minmax(0, 680px) 248px;
  }
}
@container h-room (min-width: 1140px) {
  [data-look="card"] .h-cols {
    grid-template-columns: minmax(0, 760px) 320px;
    gap: 32px;
  }
}
`;

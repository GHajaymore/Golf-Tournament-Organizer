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
[data-look="card"] .h-home .c-facts .c-fig {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
}
[data-look="card"] .h-home .c-tot .sub {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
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
`;

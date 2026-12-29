/**
 * THE SHEET OF THE TWO BOXES IN THE NEW LOOK (K7 piece H3, the Home design of 27 Dec 2026, sections 3.4 and 3.5): the Publish box
 * and the boxes that make the results final.
 *
 * A TEXT, SENT BY THE BOX ITSELF. A box is loaded when it is pressed, and a part loaded late brings no style sheet of its own
 * (`docs/claude/design.md`); a sheet imported by whatever loads it would be on every console page today. So the box draws these
 * rules in a `style` beside itself, and nobody is sent them until a box in this look is open.
 *
 * IT LEANS ON NO OTHER SHEET OF THE CARD: a box opens over any console screen, and only a room's page has `card.css`. The fill
 * behind it and its place over the page are today's (`.dialog-backdrop`, which every page has). Every selector starts with
 * `[data-look="card"]` (the box wears the look itself, `CardLook`), every colour is a token, and the measures are the kit's
 * scale: 4, 8, 14, 16, 24, 32. `the-card-look-is-scoped.test.ts` reads this text with the card's other sheets.
 *
 * REFUSED: the machine's sentence stands first, over the lines, on the warning edge, and the line at fault wears the same edge and
 * the words "Needs you" (never the colour alone).
 *
 * EVERY PRESS IS 48 HIGH: the two buttons, Change, and a link inside a list or the keep offer.
 *
 * A PHONE: a sheet from the bottom, 92% of the height at most; the lines scroll and the two buttons never do, the filled one over
 * the quiet one. A DESK: 600 wide, centred, the filled one last and at the right. The keyboard's order is the same on both: the
 * quiet one, then the filled one. Nothing is cut short: a name, a sentence and a button's words wrap.
 */
export const BOX_CSS = `
[data-look="card"] .bx-dialog-backdrop {
  place-items: end center;
  padding: 0;
}
[data-look="card"] .bx-box {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 600px;
  max-height: 92dvh;
  min-width: 0;
  overflow: hidden;
  border-radius: 16px 16px 0 0;
  background: var(--color-surface);
  color: var(--color-text);
  outline: none;
}
[data-look="card"] .bx-band {
  flex: none;
  padding: 16px 16px 14px;
  background: var(--color-band);
  color: var(--color-on-band);
  box-shadow: inset 0 4px 0 var(--color-band-rule);
}
[data-look="card"] .bx-kicker {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-on-band-muted);
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-title {
  margin: 4px 0 0;
  font-family: var(--font-heading);
  font-style: italic;
  font-weight: 600;
  font-size: 24px;
  line-height: 28px;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-scroll {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 16px 16px;
  font-size: 15px;
  line-height: 22px;
}
[data-look="card"] .bx-lines {
  margin: 0;
}
[data-look="card"] .bx-line {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-height: 56px;
  padding: 8px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--color-text) 22%, transparent);
}
[data-look="card"] .bx-line dt {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-line dd {
  margin: 0;
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-change {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 44px;
  min-height: 48px;
  padding: 0 4px;
  color: var(--color-link);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 3px;
}
[data-look="card"] .bx-lit {
  padding-left: 8px;
  box-shadow: inset 4px 0 0 var(--color-warning);
}
[data-look="card"] .bx-needs {
  display: block;
  color: var(--color-text);
}
[data-look="card"] .bx-stop {
  margin: 16px 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--color-tint);
  box-shadow: inset 4px 0 0 var(--color-warning);
  font-weight: 600;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-part {
  margin: 16px 0 0;
  min-width: 0;
}
[data-look="card"] .bx-part h3 {
  margin: 0 0 4px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}
[data-look="card"] .bx-part ul {
  margin: 0;
  padding-left: 16px;
}
[data-look="card"] .bx-part li {
  padding: 4px 0;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-part a {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
  color: var(--color-link);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 3px;
}
[data-look="card"] .bx-says {
  margin: 16px 0 0;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-first {
  margin: 16px 0 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--color-tint);
  font-weight: 600;
  overflow-wrap: anywhere;
}
[data-look="card"] .bx-foot {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 14px 16px calc(16px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid color-mix(in srgb, var(--color-text) 22%, transparent);
  background: var(--color-surface);
}
[data-look="card"] .bx-presses {
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  min-width: 0;
}
[data-look="card"] .bx-act,
[data-look="card"] .bx-quiet {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  padding: 8px 16px;
  border-radius: 12px;
  font-size: 16px;
  font-weight: 700;
  line-height: 22px;
  text-align: center;
  text-decoration: none;
  overflow-wrap: anywhere;
  cursor: pointer;
}
[data-look="card"] .bx-act {
  min-height: 54px;
  border: 0;
  background: var(--color-accent-200);
  color: var(--color-on-accent);
}
[data-look="card"] .bx-quiet {
  border: 2px solid var(--color-link);
  background: transparent;
  color: var(--color-link);
}
[data-look="card"] .bx-act[disabled],
[data-look="card"] .bx-quiet[disabled] {
  cursor: default;
  border-style: dashed;
}
[data-look="card"] .bx-box :focus-visible {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}
@media (min-width: 821px) {
  [data-look="card"] .bx-dialog-backdrop {
    place-items: center;
    padding: 24px;
  }
  [data-look="card"] .bx-box {
    max-height: calc(100dvh - 48px);
    border-radius: 12px;
  }
  [data-look="card"] .bx-band {
    padding: 24px 24px 16px;
  }
  [data-look="card"] .bx-scroll {
    padding: 0 24px 24px;
  }
  [data-look="card"] .bx-foot {
    padding: 16px 24px;
  }
  [data-look="card"] .bx-presses {
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  [data-look="card"] .bx-act,
  [data-look="card"] .bx-quiet {
    width: auto;
    min-height: 48px;
  }
  [data-look="card"] .bx-act {
    min-width: 180px;
  }
}
`;

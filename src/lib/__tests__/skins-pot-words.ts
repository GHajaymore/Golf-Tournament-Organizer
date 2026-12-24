import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SkinsPotClient } from "@/components/SkinsPotClient";
import type { skinsPotFor } from "@/lib/services/skins-pot";

/**
 * WHAT A SKINS POT'S CARD SAYS, for the money hard cases (Test Engineer, 22 Dec 2026). The prizes screen hands
 * `skinsPotFor`'s view straight to `SkinsPotClient`; this draws the same component from the same view and reads it as
 * text, so a test asserts the words a secretary or a player reads, not a field. A test file that uses it mocks
 * `next/navigation` (the card's round picker and presses ask the router).
 *
 * The words are the Golf Product Lead's (22 Dec 2026, Q2): a pot waiting only for cards to be returned says so; a pot with
 * holes really blank keeps the line it has always had.
 */
export const CARDS_NOT_RETURNED =
  "Provisional: every hole is in, but not every card is returned yet. The pot is final once they are, or when the round is closed.";
/** A round of sides' stroke-play cards: nobody can return one before the close (Golf Product Lead, 24 Dec 2026). */
export const FINAL_AT_THE_CLOSE = "Provisional: every hole is in. The pot is final when the round is closed.";
export const HOLES_BLANK = "Provisional — some holes have no score yet.";
export const WON_SHOWS_LATER = "What each player won shows once the pot is final.";

type PotView = NonNullable<Awaited<ReturnType<typeof skinsPotFor>>>;

/**
 * Markup with every tag taken out, the strip repeated until nothing changes, so no tag can survive by being split
 * across another (CodeQL js/incomplete-multi-character-sanitization). React's static markup escapes `<` in text and
 * attributes, so for what these tests render the first pass already takes everything and the repeat finds nothing.
 */
export function withoutTags(html: string): string {
  let text = html;
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/<[^>]+>/g, "");
  }
  return text;
}

export function potCardText(stageId: string, view: PotView | null): string {
  if (!view) throw new Error("the pot has no view to draw: nobody is in it, or it is not on this round");
  const html = renderToStaticMarkup(createElement(SkinsPotClient, { rounds: [{ stageId, label: "Round 1" }], activeStageId: stageId, view }));
  return withoutTags(html)
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

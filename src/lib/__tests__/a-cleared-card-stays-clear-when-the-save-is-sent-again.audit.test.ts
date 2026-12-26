import { describe, expect, it } from "vitest";
import {
  CARD_IN_A_MATCH,
  clearedThenSentAgain,
  clearTheMatch,
  ids,
  landsUnheard,
  SIDE_IN_A_MATCH,
  SIDE_IN_A_MEDAL,
  STROKE_CARD,
  TAPPED,
} from "./cleared-sent-again";

/**
 * LANDED, UNHEARD, CLEARED, SENT AGAIN: STILL CLEAR (serious row 49; QA's condition of 24 Dec 2026), on real rows, at the four writers
 * a phone's card goes through: tapped holes, a player's card in a match, a side's card, a stroke card.
 *
 * zz-Ann enters hole 5 on her phone. The club stores it, and the answer never reaches the phone. The club then clears that match,
 * or that round. Her phone, which cannot tell "stored, answer lost" from "never arrived", sends the very same card again.
 *
 * WHAT A CLUB EXPECTS, worked by hand and not from the code: the committee took those scores off, and nobody has entered one
 * since. So the club holds no card and no hole, and Ann's phone says, naming hole 5, that her score is not on the card: she can then
 * enter it again if it is right. Never "Sent" over a score the committee removed.
 *
 * THE TWIN: the same resend with no Clear in between is the ordinary bad signal. It is taken quietly, nobody is asked, and there is
 * one card and one result, as after the first.
 *
 * THIS FILE IS HALF OF THE CONDITION. A whole round cleared, where the lost answer was the card's FIRST, is in
 * `a-cleared-round-stays-clear-when-the-save-is-sent-again.audit.test.ts`. Row 49 closes when both files are green.
 *
 * `a-late-save-on-real-rows.audit.test.ts` has the neighbour, a tap that NEVER arrived; `lost-scores-part-2.audit.test.ts` has a hole
 * cleared by another phone. Neither sends a card that had landed after the committee's Clear.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-card-stays-clear-when-the-save-is-sent-again.audit.test.ts
 */
describe("row 49, a match cleared", () => {
  it.each([TAPPED, CARD_IN_A_MATCH])("$name: landed, unheard, the match cleared, sent again: still clear, and the phone is told", async (writer) => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await clearedThenSentAgain(writer, save, () => clearTheMatch(ids.match));
  });

  /** Why a side's card has no row above. The day this Clear is allowed, that row is owed. */
  it(`CONTROL, ${SIDE_IN_A_MATCH.name}: a match's own Clear is refused, in words, while a side's card is in, and takes nothing off`, async () => {
    await landsUnheard(SIDE_IN_A_MATCH, await SIDE_IN_A_MATCH.aSave());
    const refused = await clearTheMatch(ids.sideMatch);
    expect([refused.ok, (refused.error ?? "") !== ""]).toEqual([false, true]);
    expect(await SIDE_IN_A_MATCH.held()).toEqual(SIDE_IN_A_MATCH.landed);
  });
});

describe("row 49, the whole round cleared", () => {
  it(`${TAPPED.name}: landed, unheard, the round cleared, sent again: still clear, and the phone is told`, async () => {
    const save = await TAPPED.aSave();
    await landsUnheard(TAPPED, save);
    await clearedThenSentAgain(TAPPED, save, TAPPED.clearRound);
  });

  it.each([SIDE_IN_A_MEDAL, STROKE_CARD])("$name, hole 4 in and heard: hole 5 landed, unheard, the round cleared, sent again: still clear, and the phone is told", async (writer) => {
    const save = await writer.aLaterSave();
    await landsUnheard(writer, save, { cards: ["A 4:4 5:4"], holes: "" });
    await clearedThenSentAgain(writer, save, writer.clearRound);
  });
});

describe("row 49, the twin: nothing is cleared", () => {
  it.each([TAPPED, CARD_IN_A_MATCH, SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, STROKE_CARD])("CONTROL, $name: landed, unheard, sent again: taken quietly, and nothing doubles", async (writer) => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    const again = await save.send();
    expect([again.ok, again.says], "a card the club holds already was put to the player").toEqual([true, ""]);
    expect(await writer.held(), "one card, one result, as after the first").toEqual(writer.landed);
  });
});

import { describe, it } from "vitest";
import { CARD_IN_A_MATCH, clearedThenSentAgain, landsUnheard, SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, STROKE_CARD } from "./cleared-sent-again";

/**
 * A WHOLE ROUND CLEARED, AND THE FIRST SCORE OF A CARD SENT AGAIN: STILL CLEAR (serious row 49, 24 Dec 2026), on real rows.
 *
 * zz-Ann's first score on a card lands and its answer is lost. The organizer presses Clear scores on the round. Her phone sends the
 * same card again. The committee took the score off and nobody has entered one since, so the club holds no card and no hole, and her
 * phone says that hole 5 is not on the card.
 *
 * RED WHEN WRITTEN, all four, by reading: Clear scores (`clearRoundScores`) deletes the cards and nothing remembers that it did, so the
 * card begun by the resend starts from nothing, the blank it finds is the blank the phone read, and the score is stored again and
 * shown as Sent. A match's own Clear is remembered on the match; that and the twins are in
 * `a-cleared-card-stays-clear-when-the-save-is-sent-again.audit.test.ts`. Row 49 closes when both files are green.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-round-stays-clear-when-the-save-is-sent-again.audit.test.ts
 */
describe("row 49, the whole round cleared, the first score of a card", () => {
  it.each([CARD_IN_A_MATCH, SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, STROKE_CARD])("$name: landed, unheard, the round cleared, sent again: still clear, and the phone is told", async (writer) => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await clearedThenSentAgain(writer, save, writer.clearRound);
  });
});

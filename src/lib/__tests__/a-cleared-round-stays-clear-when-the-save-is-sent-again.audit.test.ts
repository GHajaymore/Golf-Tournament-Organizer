import { describe, expect, it } from "vitest";
import { CARD_IN_A_MATCH, clearedThenSentAgain, ids, landsUnheard, prisma, SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, STROKE_CARD } from "./cleared-sent-again";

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

/**
 * The number a match is cleared at is above every stroke card of it that the Clear takes (`numberOfAMatchClear`), as at Score entry's
 * own Clear. One save leaves a card only one above its match, where a Clear numbered from the match alone lands on that same number
 * and nothing shows it: so the cards are put forty on, as `a-press-on-the-whole-match-in-its-order.audit.test.ts` does.
 */
describe("row 49, a match cleared with its round is numbered above every card of it", () => {
  const numberOf = async (matchId: string) => (await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { writeNo: true } })).writeNo;
  it.each([
    { writer: CARD_IN_A_MATCH, match: () => ids.match, putAt: (writeNo: number) => prisma.matchScorecard.updateMany({ where: { matchId: ids.match }, data: { writeNo } }) },
    { writer: SIDE_IN_A_MATCH, match: () => ids.sideMatch, putAt: (writeNo: number) => prisma.teamScorecard.updateMany({ where: { matchId: ids.sideMatch }, data: { writeNo } }) },
  ])("$writer.name: its cards forty on from the match, the round cleared: the match's number is above theirs", async ({ writer, match, putAt }) => {
    await landsUnheard(writer, await writer.aSave());
    const cardsAt = (await numberOf(match())) + 40;
    expect((await putAt(cardsAt)).count, "CONTROL: both cards of the match").toBe(2);
    expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await numberOf(match()), "a card begun after the Clear would count through a number one of the cards it took had").toBeGreaterThan(cardsAt);
  });
});

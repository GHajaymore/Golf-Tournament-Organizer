import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aPhone, BLANK, clearedThenSentAgain, type Held, ids, landsUnheard, prisma, STROKE_CARD, strokeDoorFor } from "./cleared-sent-again";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * A ROUND A CUT WAS MADE INTO IS CLEARED, OR ITS CARDS ARE DEALT AGAIN: STILL CLEAR (serious row 49, 24 Dec 2026), on real rows. Worked
 * from section 8 of the design "a cleared round stays clear" before the cure was built.
 *
 * Who made the cut is recorded as who holds a card, so a Clear gives each of them a blank one back. That blank card is a cleared card:
 * it starts from the Clear's number, with every hole marked as cleared at it, or the save from before the Clear finds the blank its page
 * had read and is written. And the field is the field it was.
 *
 * By hand. Four players, each match won by the first-named: zz-Ann three, zz-Ben two, zz-Cal one, zz-Dee none. The top two play the
 * medal. Dealing the cards again is the other door that takes a round's cards: it is refused while one holds a score, so the way to it
 * is a score taken off again, whose save never heard its answer.
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-round-gives-back-the-cards-of-a-cut.audit.test.ts
 */
const { generateNextRound } = await import("@/app/actions/tournament");
const { strokeCutField } = await import("@/lib/services/stroke-cut");

const ANN_WINS_THE_FIRST = JSON.stringify(["A", ...new Array<string>(17).fill("H")]);
let table = "";
const BLANK_CARDS: Held = { cards: ["A", "B"], holes: "" };
const ANNS_FOUR: Held = { cards: ["A 5:4", "B"], holes: "" };

// The shared club's medal becomes the round after a round robin; its other rounds are not wanted here.
beforeAll(async () => {
  await prisma.stage.deleteMany({ where: { eventId: ids.event, id: { not: ids.medal } } });
  await prisma.event.update({ where: { id: ids.event }, data: { format: "match" } });
  await prisma.stage.update({
    where: { id: ids.medal },
    data: { position: 1, format: "Individual Stroke Play", cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2 },
  });
  table = (await prisma.stage.create({ data: { eventId: ids.event, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross" } })).id;
});

/** Give out the medal's cards, as the press on Rounds does: on a live tournament that is a committee correction. */
async function dealTheCards() {
  await openCorrectionOn(prisma, ids.event, "rounds");
  try {
    expect(await generateNextRound(ids.medal), "CONTROL: the cut's cards are given out").toEqual({ ok: true });
  } finally {
    await endCorrectionOn(prisma, ids.event);
  }
}
// After the shared rows' own reset, which takes every card and every result.
beforeEach(async () => {
  await prisma.stage.updateMany({ where: { eventId: ids.event }, data: { cutMadeAt: null } });
  await prisma.match.deleteMany({ where: { eventId: ids.event } });
  const { groupId } = await prisma.player.findUniqueOrThrow({ where: { id: ids.ann }, select: { groupId: true } });
  const inOrder = [ids.ann, ids.ben, ids.cal, ids.dee];
  await prisma.match.createMany({
    data: inOrder.flatMap((playerAId, i) =>
      inOrder.slice(i + 1).map((playerBId) => ({ eventId: ids.event, stageId: table, groupId: groupId ?? "", round: 1, playerAId, playerBId, holes: ANN_WINS_THE_FIRST })),
    ),
  });
  await dealTheCards();
  expect(await STROKE_CARD.held(), "CONTROL: a blank card each for zz-Ann and zz-Ben").toEqual(BLANK_CARDS);
});

/** Every hole cleared, at that number, and no page known. */
const allClearedAt = (no: number) => JSON.stringify({ h: Array.from({ length: 18 }, () => [no, null]), p: [] });
const asKept = () => prisma.scorecard.findMany({ where: { stageId: ids.medal }, select: { writeNo: true, sends: true } });
const playersIn = async () => [...((await strokeCutField(ids.event, ids.medal)) ?? [])].sort();

describe("row 49, a round a cut was made into, cleared", () => {
  // RED: they are made new, at number 0, as if nobody had ever scored there.
  it("RED the blank cards given back carry the Clear: its number, and every hole cleared at it", async () => {
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave(), ANNS_FOUR);
    expect(await STROKE_CARD.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await STROKE_CARD.held(), "CONTROL: a blank card each").toEqual(BLANK_CARDS);
    // Hers was at 1 and his at 0, so the press is number 2 for both.
    expect(await asKept()).toEqual([{ writeNo: 2, sends: allClearedAt(2) }, { writeNo: 2, sends: allClearedAt(2) }]);
  });

  // RED.
  it("RED zz-Ann's unheard save sent again: still clear, and the phone is told", async () => {
    const save = await STROKE_CARD.aSave();
    await landsUnheard(STROKE_CARD, save, ANNS_FOUR);
    await clearedThenSentAgain(STROKE_CARD, save, STROKE_CARD.clearRound, BLANK_CARDS);
  });

  // CONTROL.
  it("CONTROL the field is still the field: the two who came through, and nobody else is given a card", async () => {
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave(), ANNS_FOUR);
    expect(await STROKE_CARD.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await playersIn()).toEqual([ids.ann, ids.ben].sort());
    const cal = await aPhone<number>(0, strokeDoorFor(() => ids.cal)).press(5, 4).send();
    expect(cal.ok, "a player the cut left out was given a card").toBe(false);
    expect(await STROKE_CARD.held()).toEqual(BLANK_CARDS);
  });

  // CONTROL.
  it("CONTROL a page opened after the Clear says the card's own number, and its first score is written", async () => {
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave(), ANNS_FOUR);
    expect(await STROKE_CARD.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    const { writeNo } = await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.medal, playerId: ids.ann }, select: { writeNo: true } });
    const first = await STROKE_CARD.phone(writeNo).press(5, 6).send();
    expect({ ok: first.ok, says: first.says }).toEqual({ ok: true, says: "" });
    expect(await STROKE_CARD.held()).toEqual({ cards: ["A 5:6", "B"], holes: "" });
  });
});

describe("row 49, a round's cards dealt again", () => {
  /** Her 4 is in at number 1 and its answer is lost; the desk takes it off, number 2; the committee gives the cards out again. */
  const dealtAgain = async () => {
    const save = await STROKE_CARD.aSave();
    await landsUnheard(STROKE_CARD, save, ANNS_FOUR);
    const off = await STROKE_CARD.phone(1, BLANK.map((v, i) => (i === 4 ? 4 : v))).press(5, null).send();
    expect({ ok: off.ok, says: off.says }, "CONTROL: the 4 is taken off").toEqual({ ok: true, says: "" });
    expect(await STROKE_CARD.held(), "CONTROL: and nobody has a score").toEqual(BLANK_CARDS);
    return save;
  };

  // RED: the old card remembered her press; the new one remembers nothing, and the 4 is written.
  it("RED the 4 that was taken off, sent again: still off, and the phone is told", async () => {
    const save = await dealtAgain();
    await clearedThenSentAgain(STROKE_CARD, save, async () => (await dealTheCards(), { ok: true }), BLANK_CARDS);
  });

  // RED. Hers was at 2 and his at 0, so 3 for both.
  it("RED the cards dealt again start above the ones they replace", async () => {
    await dealtAgain();
    await dealTheCards();
    expect(await asKept()).toEqual([{ writeNo: 3, sends: allClearedAt(3) }, { writeNo: 3, sends: allClearedAt(3) }]);
  });
});

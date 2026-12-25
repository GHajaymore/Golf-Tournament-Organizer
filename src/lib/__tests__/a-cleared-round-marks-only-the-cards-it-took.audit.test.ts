import { describe, expect, it } from "vitest";
import type { HoleResult } from "@/lib/domain";
import {
  aPhone, type Answer, atTheCodeOf, CARD_IN_A_MATCH, clearedThenSentAgain, clearTheRound, type Door, ids, landsUnheard, numbersLeftOn, only, OWN_BALL, prisma,
  SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, sideDoorFor, STROKE_CARD, strokeDoorFor, TAPPED, toldNow,
} from "./cleared-sent-again";

const { savePlayMatchHoles } = await import("@/app/actions/play");

/**
 * A CLEARED CARD LEAVES ITS NUMBER, AND ONLY THE CARD THAT WAS TAKEN DOES (serious row 49, 24 Dec 2026), on real rows. Worked from
 * section 8 of the design "a cleared round stays clear" before the cure was built.
 *
 * The number is kept per card. Chosen players: theirs, and nobody else's. A player who never had a card is told nothing and refused
 * nothing, however long ago the page was opened. The side's one card and a side's own ball are two cards, and neither answers for the
 * other. A match's cards leave theirs on the match, never on the round.
 *
 * Each row says RED (wrong when written, by reading: nothing remembers a round's Clear) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-round-marks-only-the-cards-it-took.audit.test.ts
 */
const taken = (answer: Answer, what: string) => expect({ ok: answer.ok, says: answer.says }, what).toEqual({ ok: true, says: "" });

const FALSE_ALARM = "a first score nobody ever cleared was refused, or the player told that the club changed it";

describe("row 49, a cleared card sent again", () => {
  // RED, all five.
  it.each([CARD_IN_A_MATCH, SIDE_IN_A_MATCH, SIDE_IN_A_MEDAL, OWN_BALL, STROKE_CARD])("RED $name: only zz-Ann ticked, and her unheard save sent again: still clear, and the phone is told", async (writer) => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await clearedThenSentAgain(writer, save, () => clearTheRound(writer.stage(), [ids.ann]));
  });

  it("RED a partner's own ball in a medal, the whole round cleared: still clear, and the phone is told", async () => {
    const save = await OWN_BALL.aSave();
    await landsUnheard(OWN_BALL, save);
    await clearedThenSentAgain(OWN_BALL, save, OWN_BALL.clearRound);
  });
});

describe("row 49, the control against a false alarm", () => {
  /** zz-Ann has a score in; zz-Ben has no card, and his page was opened before any Clear. */
  const bensOldPage = async () => {
    const ben = aPhone<number>(0, strokeDoorFor(() => ids.ben));
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave());
    return ben;
  };
  const CLEARS: { what: string; ticked: () => string[] }[] = [
    { what: "the whole round cleared", ticked: () => [] },
    { what: "zz-Ann ticked", ticked: () => [ids.ann] },
    { what: "zz-Ann and zz-Ben both ticked", ticked: () => [ids.ann, ids.ben] },
  ];

  // CONTROL, all three.
  it.each(CLEARS)("CONTROL $what: a player who never had a card, on a page opened before it: the first score is written, and nothing is said", async ({ ticked }) => {
    const ben = await bensOldPage();
    expect(await clearTheRound(ids.medal, ticked()), "CONTROL: it was cleared").toMatchObject({ ok: true });
    taken(await ben.press(5, 4).send(), FALSE_ALARM);
    expect(await STROKE_CARD.held()).toEqual({ cards: ["B 5:4"], holes: "" });
  });

  // CONTROL.
  it("CONTROL a player who was not ticked goes on with his card, and nothing is said", async () => {
    const ben = aPhone<number>(0, strokeDoorFor(() => ids.ben));
    const fourth = await ben.press(4, 4).send();
    taken(fourth, "CONTROL: hole 4 is in");
    ben.hears(fourth);
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave(), { cards: ["A 5:4", "B 4:4"], holes: "" });
    expect(await clearTheRound(ids.medal, [ids.ann]), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await STROKE_CARD.held(), "his card is no part of that Clear").toEqual({ cards: ["B 4:4"], holes: "" });
    taken(await ben.press(5, 4).send(), "his card was not cleared, and his next score was refused or questioned");
    expect(await STROKE_CARD.held()).toEqual({ cards: ["B 4:4 5:4"], holes: "" });
  });

  // CONTROL.
  it("CONTROL a partner whose own ball never had a card, on a page opened before the whole round was cleared", async () => {
    const cal = aPhone<number>(0, sideDoorFor(() => ids.duo, () => ids.cal));
    await landsUnheard(OWN_BALL, await OWN_BALL.aSave());
    expect(await OWN_BALL.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    taken(await cal.press(5, 4).send(), FALSE_ALARM);
    expect(await OWN_BALL.held()).toEqual({ cards: ["B 5:4"], holes: "" });
  });
});

describe("row 49, a match nobody had scored, cleared with its round", () => {
  /** zz-Cal's phone at the round's code, tapping who won each hole of that match. */
  const calTaps =
    (matchId: string): Door<HoleResult> =>
    async (cells, read, from) => {
      atTheCodeOf(ids.singles, ids.cal);
      const res: { ok: boolean; error?: string; notIn?: number[]; writeNo?: number } = await savePlayMatchHoles(matchId, cells, { readHoles: read, from });
      const says = res.ok ? ((res.notIn ?? []).length > 0 ? "an older press was not written" : "") : (res.error ?? "");
      return { ok: res.ok, says, writeNo: res.writeNo, whole: res };
    };

  // CONTROL, and RED on the cure's first head: every match of the round was stamped as cleared, scored or not, so thirty matches
  // with two scored and a whole-round Clear had twenty-eight pairs refused on their first hole.
  it("CONTROL the whole round cleared: the first tap on a match nobody had scored, from a page opened before it, is written and nothing is said; the scored match beside it stays clear", async () => {
    const { groupId } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { groupId: true } });
    const other = await prisma.match.create({
      data: { eventId: ids.event, stageId: ids.singles, groupId, round: 1, playerAId: ids.cal, playerBId: ids.dee, holes: JSON.stringify(new Array<HoleResult>(18).fill(null)) },
    });
    try {
      const anns = await TAPPED.aSave();
      const cals = aPhone<HoleResult>(other.writeNo, calTaps(other.id)).press(5, "A");
      await landsUnheard(TAPPED, anns);
      expect(await clearTheRound(ids.singles), "CONTROL: it was cleared").toMatchObject({ ok: true });
      const first = await cals.send();
      expect({ ok: first.ok, says: first.says }, FALSE_ALARM).toEqual({ ok: true, says: "" });
      const { holes } = await prisma.match.findUniqueOrThrow({ where: { id: other.id }, select: { holes: true } });
      expect((JSON.parse(holes) as HoleResult[])[4]).toBe("A");
      // The scored neighbour in the same round: zz-Ann's tap from before the Clear, sent again.
      const again = await anns.send();
      expect(await TAPPED.held(), "a hole the committee cleared came back by itself").toEqual({ cards: [], holes: "-".repeat(18) });
      expect(again.says, "the phone says nothing of hole 5").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
    } finally {
      await prisma.match.deleteMany({ where: { id: other.id } });
    }
  });
});

describe("row 49, the numbers a Clear leaves on the round", () => {
  /** zz-Ann's card is at number 1 and zz-Ben's at 3; zz-Cal and zz-Dee have none. */
  const twoCards = () =>
    prisma.scorecard.createMany({
      data: [
        { eventId: ids.event, stageId: ids.medal, playerId: ids.ann, strokes: JSON.stringify(only(5, 4)), writeNo: 1 },
        { eventId: ids.event, stageId: ids.medal, playerId: ids.ben, strokes: JSON.stringify(only(6, 5)), writeNo: 3 },
      ],
    });

  // RED: there is nowhere to keep one. One more than the highest it took, 3, for the whole press.
  it("RED the whole round: one number for the press, above every card it took, for those cards and no other player's", async () => {
    await twoCards();
    expect(await clearTheRound(ids.medal), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await numbersLeftOn(ids.medal)).toEqual({ [`p:${ids.ann}`]: 4, [`p:${ids.ben}`]: 4 });
  });

  // RED. Ann's was at 1, so 2; Ben's card is not that press's business.
  it("RED zz-Ann ticked: hers alone, above her own card", async () => {
    await twoCards();
    expect(await clearTheRound(ids.medal, [ids.ann]), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await numbersLeftOn(ids.medal)).toEqual({ [`p:${ids.ann}`]: 2 });
  });

  // CONTROL, and RED on the cure's first head: a blank card was "taken" and marked, so a Clear pressed twice raised the number on
  // cards nobody had touched between, and a page opened before the press had its first score refused.
  it("CONTROL a blank card nobody wrote on leaves nothing: only the card with a score on it leaves its number", async () => {
    await prisma.scorecard.createMany({
      data: [
        { eventId: ids.event, stageId: ids.medal, playerId: ids.ann, strokes: JSON.stringify(only(5, 4)), writeNo: 1 },
        { eventId: ids.event, stageId: ids.medal, playerId: ids.ben, strokes: JSON.stringify(new Array<number | null>(18).fill(null)) },
      ],
    });
    expect(await clearTheRound(ids.medal), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await numbersLeftOn(ids.medal)).toEqual({ [`p:${ids.ann}`]: 2 });
  });

  // RED.
  it("RED a side's one card and a side's own ball are kept under two keys", async () => {
    await landsUnheard(SIDE_IN_A_MEDAL, await SIDE_IN_A_MEDAL.aSave());
    await landsUnheard(OWN_BALL, await OWN_BALL.aSave());
    expect(await SIDE_IN_A_MEDAL.clearRound(), "CONTROL: the scramble was cleared").toMatchObject({ ok: true });
    expect(await OWN_BALL.clearRound(), "CONTROL: the four-ball was cleared").toMatchObject({ ok: true });
    expect(await numbersLeftOn(ids.scramble)).toEqual({ [`t:${ids.pair}:`]: 2 });
    expect(await numbersLeftOn(ids.balls)).toEqual({ [`t:${ids.duo}:${ids.ann}`]: 2 });
  });

  // RED, both: there is nowhere to look yet. With the column there, a match's card must not be found on it.
  it.each([CARD_IN_A_MATCH, SIDE_IN_A_MATCH])("RED $name leaves its number on the match, and nothing on the round", async (writer) => {
    await landsUnheard(writer, await writer.aSave());
    expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await numbersLeftOn(writer.stage())).toEqual({});
  });
});

describe("row 49, the side's one card and a side's own ball: neither answers for the other", () => {
  const aSidesCard = (stageId: string, teamId: string, playerId: string) =>
    prisma.teamScorecard.create({ data: { eventId: ids.event, stageId, matchId: "", teamId, playerId, strokes: JSON.stringify(only(7, 5)), writeNo: 5 } });

  // CONTROL. The other card is a stray one of a round whose scoring was changed: the two keys are then in one round.
  it("CONTROL the side's one card was cleared: a partner's own ball, never begun, takes its first score and nothing is said", async () => {
    await aSidesCard(ids.balls, ids.duo, "");
    const old = OWN_BALL.phone(0);
    expect(await OWN_BALL.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await toldNow(ids.balls, OWN_BALL.key()), "nothing was ever taken from that ball's card").toBe(0);
    taken(await old.press(5, 4).send(), FALSE_ALARM);
    expect(await OWN_BALL.held()).toEqual({ cards: ["A 5:4"], holes: "" });
  });

  // CONTROL.
  it("CONTROL a partner's own ball was cleared: the side's one card, never begun, takes its first score and nothing is said", async () => {
    await aSidesCard(ids.scramble, ids.pair, ids.ann);
    const old = SIDE_IN_A_MEDAL.phone(0);
    expect(await SIDE_IN_A_MEDAL.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await toldNow(ids.scramble, SIDE_IN_A_MEDAL.key()), "nothing was ever taken from the side's one card").toBe(0);
    taken(await old.press(5, 4).send(), FALSE_ALARM);
    expect(await SIDE_IN_A_MEDAL.held()).toEqual({ cards: ["A 5:4"], holes: "" });
  });
});

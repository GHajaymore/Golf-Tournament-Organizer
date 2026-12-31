import { describe, expect, it, vi } from "vitest";
import { ids, landsUnheard, type MedalWriter, only, prisma, SIDE_IN_A_MEDAL, STROKE_CARD } from "./cleared-sent-again";

/**
 * A ROUND IS CLEARED AND SCORED AGAIN FROM A FILE: STILL CLEAR WHERE THE FILE IS BLANK (serious row 49, the two file imports, 25 Dec
 * 2026), on real rows. From the second read of the cure, finding 1: a Clear followed by a file is how a club scores a round again, and
 * the card a file begins was made with the defaults, number 0 and nothing kept, after the Clear had left a number for it. A save from
 * before the Clear, still on its way, then found a blank hole on a card that remembered nothing, and was written.
 *
 * Two orders, at both doors (a player's stroke card, `importScores`; a side's one card in a medal, `importTeamScores`):
 *   (a) her page was opened on no card (told 0); hole 5 lands, unheard; Clear; a file with hole 5 blank; the save goes again.
 *   (b) her page had been told 3; hole 5 lands, unheard; Clear; the file; three scores more on the card; the save goes again. The
 *       card's number must never go back under one a page was told.
 * And the control: a hole the file filled is the file's.
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-file-after-a-clear-starts-from-its-number.audit.test.ts
 */
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
const { importScores, importTeamScores } = await import("@/app/actions/tournament");

type Strokes = (number | null)[];
interface FileDoor {
  name: string;
  writer: MedalWriter;
  /** The club's file for that round, with zz-Ann's (or her side's) row and no other. */
  file: (strokes: Strokes) => Promise<{ ok: boolean; written: number }>;
  /** A card begun before the row, as the club holds one: these strokes, at this number. */
  begun: (strokes: Strokes, writeNo: number) => Promise<unknown>;
  /** The number of the card as it is now. */
  numberNow: () => Promise<number>;
}
const DOORS: FileDoor[] = [
  {
    name: "a file of stroke cards (importScores)",
    writer: STROKE_CARD,
    file: (strokes) => importScores(ids.medal, "strokes", [{ playerId: ids.ann, strokes }]),
    begun: (strokes, writeNo) => prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.medal, playerId: ids.ann, strokes: JSON.stringify(strokes), writeNo } }),
    numberNow: async () => (await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.medal, playerId: ids.ann }, select: { writeNo: true } })).writeNo,
  },
  {
    name: "a file of sides' cards (importTeamScores)",
    writer: SIDE_IN_A_MEDAL,
    file: (strokes) => importTeamScores(ids.scramble, [{ teamId: ids.pair, strokes }]),
    begun: (strokes, writeNo) =>
      prisma.teamScorecard.create({ data: { eventId: ids.event, stageId: ids.scramble, matchId: "", teamId: ids.pair, playerId: "", strokes: JSON.stringify(strokes), writeNo } }),
    numberNow: async () => (await prisma.teamScorecard.findFirstOrThrow({ where: { stageId: ids.scramble, teamId: ids.pair }, select: { writeNo: true } })).writeNo,
  },
];

const CAME_BACK = "a score the committee cleared came back by itself, on the card the file began";
const NOT_TOLD = "the phone says nothing of hole 5, so the player reads Sent over a score the club does not hold";

describe.each(DOORS)("row 49, a round cleared and scored again from $name", ({ writer, file, begun, numberNow }) => {
  // RED: the file's card began at 0 with nothing kept, so the blank the page had read was the blank it found.
  it("RED (a) landed, unheard, cleared, a file with that hole blank, sent again: still blank, and the phone is told", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await file(only(1, 6)), "CONTROL: the file is in").toMatchObject({ ok: true, written: 1 });
    expect(await writer.held(), "CONTROL: the file's hole 1, and nothing on hole 5").toEqual({ cards: ["A 1:6"], holes: "" });
    const again = await save.send();
    expect(await writer.held(), CAME_BACK).toEqual({ cards: ["A 1:6"], holes: "" });
    expect(again.says, NOT_TOLD).toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });

  // RED: at 0 the old save (told 3) is refused for a while; three scores later the card is at 3, and it is written.
  it("RED (b) her page had been told 3; cleared, the file, three scores more, sent again: still blank, and the phone is told", async () => {
    await begun(only(4, 4), 3);
    const save = writer.phone(3, only(4, 4)).press(5, 4);
    await landsUnheard(writer, save, { cards: ["A 4:4 5:4"], holes: "" });
    expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await file(only(1, 6)), "CONTROL: the file is in").toMatchObject({ ok: true, written: 1 });
    expect(await numberNow(), "the card a file began is numbered under one a page was told").toBeGreaterThan(3);
    // A page opened on the file's card goes on with it: holes 2, 3 and 6.
    const next = writer.phone(await numberNow(), only(1, 6));
    for (const hole of [2, 3, 6]) {
      const answer = await next.press(hole, 4).send();
      expect({ ok: answer.ok, says: answer.says }, `CONTROL: hole ${hole} is in, and nothing is said`).toEqual({ ok: true, says: "" });
      next.hears(answer);
    }
    const again = await save.send();
    expect(await writer.held(), CAME_BACK).toEqual({ cards: ["A 1:6 2:4 3:4 6:4"], holes: "" });
    expect(again.says, NOT_TOLD).toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });

  // CONTROL: the file says a 6 on hole 5, and the 4 from before the Clear does not go over it.
  it("CONTROL a hole the file filled is the file's: the save from before the Clear is not written over it", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(await file(only(5, 6)), "CONTROL: the file is in").toMatchObject({ ok: true, written: 1 });
    const again = await save.send();
    expect(again.ok, "the older 4 was taken over the file's 6").toBe(false);
    expect(await writer.held()).toEqual({ cards: ["A 5:6"], holes: "" });
  });

  // CONTROL against a false alarm: no Clear ever took a card of hers, so the file's card starts at nothing, as it always did.
  it("CONTROL a file on a round nobody cleared: its card starts at nothing, and the file is its first write; a page opened before it adds its hole unasked", async () => {
    const save = await writer.aSave();
    expect(await file(only(1, 6)), "CONTROL: the file is in").toMatchObject({ ok: true, written: 1 });
    // 0 until 27 Dec 2026: the file's hole 1 is a write now, so it takes the card's first number.
    expect(await numberNow()).toBe(1);
    const first = await save.send();
    expect({ ok: first.ok, says: first.says }).toEqual({ ok: true, says: "" });
    expect(await writer.held()).toEqual({ cards: ["A 1:6 5:4"], holes: "" });
  });
});

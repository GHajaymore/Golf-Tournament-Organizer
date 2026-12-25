import { beforeEach, describe, expect, it, vi } from "vitest";
import { aPhone, type Answer, clearTheRound, type Held, ids, landsUnheard, type MedalWriter, numbersLeftOn, prisma, SIDE_IN_A_MEDAL, sideDoorFor, STROKE_CARD, strokeDoorFor } from "./cleared-sent-again";
import { landsFreely, takesTheEventLock } from "./lands-in-between";

/**
 * A SAVE THAT LANDS WHILE THE ROUND IS BEING CLEARED (serious row 49, 24 Dec 2026), on real rows. Worked from section 8 of the design "a
 * cleared round stays clear" before the cure was built.
 *
 * The Clear reads the number of every card it takes and then takes them. A save that reads the card in that moment waits for it, finds
 * it gone, and is judged again on a card nobody has begun: that is where the Clear's number must be met. And the number must be the
 * card's when it is taken, not when the press was made: a 4 made a 5 and then a 4 again shows the same card, two numbers on.
 *
 * The save is started from a hook on the app's own delete and never waited for there: it is waiting for the Clear itself.
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-save-lands-while-a-round-is-cleared.audit.test.ts
 */
type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query of the app's client that `when` matches is held while `run` goes first, or is `answered` and then held. */
const between = vi.hoisted(() => ({ arm: null as null | { when: Fires; answered: boolean; run: () => Promise<void> }, ran: 0 }));
vi.mock("@/lib/db", async (original) => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    ...(await original<object>()),
    prisma: new Client().$extends({
      query: {
        async $allOperations({ model, operation, args, query }) {
          const arm = between.arm;
          if (arm && arm.when(String(model ?? ""), String(operation), args)) {
            between.arm = null;
            if (arm.answered) {
              const read = await query(args);
              await arm.run();
              between.ran += 1;
              return read;
            }
            await arm.run();
            between.ran += 1;
          }
          return query(args);
        },
      },
    }),
  };
});
beforeEach(() => Object.assign(between, { arm: null, ran: 0 }));

const NOTHING: Held = { cards: [], holes: "" };
/** Time enough for a save to read the card and to come to wait for the Clear. Nothing is judged by it: the answer is waited for after. */
const UNDER_WAY = 400;
const TAKES: Record<string, Fires> = {
  [STROKE_CARD.name]: (model, operation) => model === "Scorecard" && operation === "deleteMany",
  [SIDE_IN_A_MEDAL.name]: (model, operation) => model === "TeamScorecard" && operation === "deleteMany",
};

/** The round is cleared, `send` having gone from the phone as the cards are taken: its answer, once both are over. */
async function clearedAsItWasSent(when: Fires, stageId: string, send: () => Promise<Answer>): Promise<Answer> {
  const sent: { answer: Promise<Answer> | null } = { answer: null };
  between.arm = {
    when,
    answered: false,
    run: async () => {
      sent.answer = send();
      // It may yet be refused by the database: that is this row's to see, below, and nobody else's.
      sent.answer.catch(() => {});
      await new Promise((go) => setTimeout(go, UNDER_WAY));
    },
  };
  expect(await clearTheRound(stageId), "CONTROL: it was cleared").toMatchObject({ ok: true });
  expect(between.ran, "CONTROL: the save was sent as the cards were taken").toBe(1);
  if (sent.answer === null) throw new Error("CONTROL: nothing was sent");
  return sent.answer;
}

describe("row 49, a save on its way while the round is cleared", () => {
  // RED, both. Her page was opened before anybody scored; the club's hole 4 began the card that is taken.
  it.each<MedalWriter>([STROKE_CARD, SIDE_IN_A_MEDAL])("RED $name: refused, nothing is held, and the phone is told", async (writer) => {
    const press = writer.phone(0).press(5, 4);
    expect((await writer.phone(0).press(4, 4).send()).ok, "CONTROL: the club entered hole 4").toBe(true);
    const answer = await clearedAsItWasSent(TAKES[writer.name], writer.stage(), press.send);
    expect(await writer.held(), "a score made before the Clear was written on a new card, a moment after it").toEqual(NOTHING);
    expect(answer.says, "the phone says nothing of hole 5").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });

  // CONTROL against the false alarm: zz-Ben never had a card, so the Clear took nothing of his.
  it("CONTROL the first score of a player who had no card: written, and nothing is said", async () => {
    await landsUnheard(STROKE_CARD, await STROKE_CARD.aSave());
    const press = aPhone<number>(0, strokeDoorFor(() => ids.ben)).press(5, 4);
    const answer = await clearedAsItWasSent(TAKES[STROKE_CARD.name], ids.medal, press.send);
    expect({ ok: answer.ok, says: answer.says }).toEqual({ ok: true, says: "" });
    expect(await STROKE_CARD.held()).toEqual({ cards: ["B 5:4"], holes: "" });
  });

  // CONTROL, the same for a side's one card: another side of the scramble never had a card, so the Clear took nothing of theirs. No
  // first card of either kind can land WHILE the Clear runs: a card's row names its tournament, whose row the Clear holds FOR UPDATE, so
  // the database keeps the insert waiting until the Clear is over. The Clear deletes the ids it read all the same (a second line).
  it("CONTROL the first score of a side that had no card: written, and nothing is said", async () => {
    const { clubGroupId } = await prisma.team.findUniqueOrThrow({ where: { id: ids.pair }, select: { clubGroupId: true } });
    const others = await prisma.team.create({
      data: { eventId: ids.event, stageId: ids.scramble, name: "zz-cleared-sent-again blacks", clubGroupId, members: { create: [ids.ben, ids.dee].map((playerId, position) => ({ playerId, position })) } },
    });
    try {
      await landsUnheard(SIDE_IN_A_MEDAL, await SIDE_IN_A_MEDAL.aSave());
      const press = aPhone<number>(0, sideDoorFor(() => others.id, () => "")).press(5, 4);
      const answer = await clearedAsItWasSent(TAKES[SIDE_IN_A_MEDAL.name], ids.scramble, press.send);
      expect({ ok: answer.ok, says: answer.says }).toEqual({ ok: true, says: "" });
      expect(await prisma.teamScorecard.findMany({ where: { stageId: ids.scramble }, select: { teamId: true } }), "a first card that landed as the cards were taken went with them").toEqual([{ teamId: others.id }]);
    } finally {
      await prisma.teamScorecard.deleteMany({ where: { teamId: others.id } });
      await prisma.team.deleteMany({ where: { id: others.id } });
    }
  });
});

describe("row 49, a first save that found no card, and the round scored and cleared before it was written", () => {
  // RED, both. What a Clear left is asked once the card is known to be missing: asked before it, or not at all, the save is written.
  it.each<MedalWriter>([STROKE_CARD, SIDE_IN_A_MEDAL])("RED $name: refused, nothing is held, and the phone is told", async (writer) => {
    const [press, club] = [writer.phone(0).press(5, 4), writer.phone(0).press(4, 4)];
    const table = writer === STROKE_CARD ? "Scorecard" : "TeamScorecard";
    between.arm = {
      when: (model, operation) => model === table && operation.startsWith("find"),
      answered: true,
      run: () =>
        landsFreely(async () => {
          expect((await club.send()).ok, "CONTROL: the club entered hole 4").toBe(true);
          expect(await clearTheRound(writer.stage()), "CONTROL: and cleared the round").toMatchObject({ ok: true });
        }),
    };
    const answer = await press.send();
    expect(between.ran, "CONTROL: both landed after her save had looked for the card").toBe(1);
    expect(await writer.held(), "a score made before the Clear was written on a new card, a moment after it").toEqual(NOTHING);
    expect(answer.says, "the phone says nothing of hole 5").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });

  // The later moment: her save has looked, has asked the round what a card begins from, and is at its insert. Only the second look at
  // the round, after the insert, sees that Clear (`firstCardOf`).
  it.each<MedalWriter>([STROKE_CARD, SIDE_IN_A_MEDAL])("$name, at its insert: refused, nothing is held, and the phone is told", async (writer) => {
    const [press, club] = [writer.phone(0).press(5, 4), writer.phone(0).press(4, 4)];
    const table = writer === STROKE_CARD ? "Scorecard" : "TeamScorecard";
    between.arm = {
      when: (model, operation) => model === table && operation === "createMany",
      answered: false,
      run: () =>
        landsFreely(async () => {
          expect((await club.send()).ok, "CONTROL: the club entered hole 4").toBe(true);
          expect(await clearTheRound(writer.stage()), "CONTROL: and cleared the round").toMatchObject({ ok: true });
        }),
    };
    const answer = await press.send();
    expect(between.ran, "CONTROL: both landed as her card was about to be made").toBe(1);
    expect(await writer.held(), "a card judged before the Clear was made after it").toEqual(NOTHING);
    expect(answer.says, "the phone says nothing of hole 5").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });
});

describe("row 49, the number is the card's when it is taken", () => {
  // RED: there is nowhere to keep one. Written 1; 5 is 2 and 4 again is 3, both landing as the Clear comes to its lock; so 4.
  it.each<MedalWriter>([STROKE_CARD, SIDE_IN_A_MEDAL])("RED $name: scored 5 and then 4 again while the Clear waited: it goes above both", async (writer) => {
    const phone = writer.phone(0);
    const four = await phone.press(5, 4).send();
    expect(four.ok, "CONTROL: her 4 is in").toBe(true);
    phone.hears(four);
    between.arm = {
      when: (_model, operation, args) => takesTheEventLock(operation, args),
      answered: false,
      run: () =>
        landsFreely(async () => {
          for (const strokes of [5, 4]) {
            const answer = await phone.press(5, strokes).send();
            expect(answer.ok, `CONTROL: her ${strokes} is in`).toBe(true);
            phone.hears(answer);
          }
        }),
    };
    expect(await clearTheRound(writer.stage()), "CONTROL: it was cleared").toMatchObject({ ok: true });
    expect(between.ran, "CONTROL: both landed as the Clear came to its lock").toBe(1);
    expect(await writer.held(), "CONTROL: nothing is left").toEqual(NOTHING);
    expect(await numbersLeftOn(writer.stage())).toEqual({ [writer.key()]: 4 });
  });
});

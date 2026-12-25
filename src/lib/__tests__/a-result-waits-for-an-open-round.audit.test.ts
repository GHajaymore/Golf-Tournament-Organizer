import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A KNOCKOUT RESULT WHILE A ROUND BEFORE THE KNOCKOUT IS OPEN, ON REAL ROWS (the Golf Product Lead's ruling of 24 Dec 2026, tenth sheet,
 * item 1, rows KO-1 to KO-9). Written before the cure.
 *
 * The first result holds the draw for good. Recorded while a card that decides the draw can still be corrected, it holds the wrong
 * players in it. So THAT result, or the report that would do the same, waits until the round is closed. Once the draw is held already,
 * results are recorded as always, whatever is open: a club that corrects one card on the second day must not have its ties stopped.
 *
 * ON PAPER. A medal and the first four of it: Ann 1 over, Bob 3, Cal 5, Dee 7, Eve 9. First plays fourth and second plays third, so
 * Ann v Dee and Bob v Cal. Eve's card is then a 6: she passes Dee, so Ann v Eve, and Bob v Cal as before.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-result-waits-for-an-open-round.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { undoTieResult } from "@/app/actions/knockout-results";
import { approveBracketReport, recordTieResult, reportBracketResult, saveScorecard, setBracketWinner, setRoundClosed } from "@/app/actions/tournament";
import { byHand, knockout, knockoutDrawClub, medal, over, type Club, type Round } from "./knockout-draw-club";
import { reportOnThePage } from "./report-on-the-page";

const prisma = new PrismaClient();
const TAG = "zz-open-round-waits";
const kit = knockoutDrawClub(prisma, TAG);
beforeAll(kit.open, 60_000);
afterAll(kit.close, 60_000);

type Answer = { ok: boolean; error?: string; said?: string; draw?: string };
const FIVE = { Ann: 1, Bob: 3, Cal: 5, Dee: 7, Eve: 9 };
const FIRST = "winners-0-0";
const SECOND = "winners-0-1";
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Eve", "Bob v Cal"];

const AGAIN = (round = "Round 1") => `${round} is open again, so this draw may still change. Close ${round} first, then record the result.`;
const NOT_YET = (round: string) => `${round} is not closed yet, so this draw may still change. Close ${round} first, then record the result.`;
const TOLD_THE_PLAYER = "This draw is not settled yet, because the committee has Round 1 open. Tell the committee, and report your result when it is closed.";
const OPENED = "While Round 1 is open, no knockout result can be recorded. Close it again when the card is right.";

const staff = (t: Club) => {
  session = { eventId: t.eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
};
/** The player's own phone, signed in to this tournament under the address he is entered with. */
const as = async (t: Club, who: string) => {
  const { email } = await prisma.player.findUniqueOrThrow({ where: { id: t.id[who] }, select: { email: true } });
  session = { eventId: t.eventId, email, viewRole: "player", name: `${TAG} ${who}`, role: "player" };
};
const taken = (answer: Answer, what: string) => expect(answer.ok, `${what}: ${answer.error ?? ""}`).toBe(true);

const field = (names: readonly string[]) => Object.fromEntries(names.map((w, i) => [w, i + 1]));
/** The medal closed by its press, and the draw out. `more`: the rounds beside the medal and the knockout, where there are any. */
async function published(rounds: Round[] = [medal(), knockout()]): Promise<Club> {
  const t = await kit.tournament({ format: "stroke", rounds, field: field(Object.keys(FIVE)), top: 4 });
  await kit.cards(t, 0, FIVE);
  staff(t);
  taken(await setRoundClosed(t.stages[0], true, true), "SET-UP: Round 1 closes");
  return t;
}
const opens = (t: Club, round = 0): Promise<Answer> => setRoundClosed(t.stages[round], false);
const closes = (t: Club, round = 0): Promise<Answer> => setRoundClosed(t.stages[round], true, true);
/** The secretary's two presses for a winner: the To play list, and the draw itself. */
const records = (t: Club, key: string, winner: string, loser: string): Promise<Answer> =>
  recordTieResult({ key, players: [t.id[winner], t.id[loser]], winnerId: t.id[winner], how: "played", margin: "3&2", showed: "" });
const onTheDraw = (t: Club, key: string, winner: string, loser: string): Promise<Answer> => setBracketWinner(key, t.id[winner], [t.id[winner], t.id[loser]], "");
async function reports(t: Club, key: string, winner: string, loser: string): Promise<Answer> {
  await as(t, winner);
  try {
    return await reportBracketResult(key, t.id[winner], "3&2", [t.id[winner], t.id[loser]]);
  } finally {
    staff(t);
  }
}
const eveIsFourth = async (t: Club) => taken(await saveScorecard(t.stages[0], t.id.Eve, over(6)), "Eve's card is a 6 over");
/** What is written: the results, the reports waiting, and the draw as anybody sees it. */
const held = async (t: Club) => ({
  results: (await prisma.bracketWinner.findMany({ where: { eventId: t.eventId }, orderBy: { key: "asc" } })).map((r) => `${r.key} ${kit.nameOf(t, r.winnerId)}`),
  reports: (await prisma.bracketReport.findMany({ where: { eventId: t.eventId }, orderBy: { key: "asc" } })).map((r) => `${r.key} ${kit.nameOf(t, r.winnerId)}`),
  ties: (await kit.draw(t)).ties,
});

describe("the first result waits until the round is closed", () => {
  it("KO-1: Round 1 is open again and no tie has a result: a winner is refused at both of the secretary's presses, and nothing is written", async () => {
    const t = await published();
    expect((await kit.draw(t)).ties, "SET-UP: the draw on paper").toEqual(OLD);
    expect(await opens(t), "the press that opens it says so").toEqual({ ok: true, said: OPENED });
    expect(await records(t, FIRST, "Ann", "Dee"), "the To play list").toEqual({ ok: false, error: AGAIN() });
    expect(await onTheDraw(t, FIRST, "Ann", "Dee"), "the draw").toEqual({ ok: false, error: AGAIN() });
    expect(await held(t)).toEqual({ results: [], reports: [], ties: OLD });
  });

  it("KO-2: a player reports the result: refused in his own words, and no report is kept", async () => {
    const t = await published();
    taken(await opens(t), "SET-UP: Round 1 opens");
    expect(await reports(t, FIRST, "Ann", "Dee")).toEqual({ ok: false, error: TOLD_THE_PLAYER });
    expect(await held(t)).toEqual({ results: [], reports: [], ties: OLD });
  });

  it("KO-3: a report filed before the round was opened: approving it is refused and it stays waiting; the round closed, it is approved", async () => {
    const t = await published();
    taken(await reports(t, FIRST, "Ann", "Dee"), "SET-UP: Ann reports");
    expect(await opens(t), "a report holds the draw, so the press that opens the round says nothing of it").toEqual({ ok: true });
    expect(await approveBracketReport(FIRST, await reportOnThePage(prisma, t.eventId, FIRST))).toEqual({ ok: false, error: AGAIN() });
    expect(await held(t)).toEqual({ results: [], reports: [`${FIRST} Ann`], ties: OLD });
    taken(await closes(t), "Round 1 closes");
    taken(await approveBracketReport(FIRST, await reportOnThePage(prisma, t.eventId, FIRST)), "approved");
    expect(await held(t)).toEqual({ results: [`${FIRST} Ann`], reports: [], ties: OLD });
  });

  // A report waiting on ANOTHER tie holds the draw already, so there is nothing left for this result to hold. Her own report is not
  // counted for her tie, because the result answers it and it is gone.
  it("a report waits on the other tie: the draw is held, so this result is recorded; and the same player may report again", async () => {
    const t = await published();
    taken(await reports(t, FIRST, "Ann", "Dee"), "SET-UP: Ann reports");
    taken(await opens(t), "SET-UP: Round 1 opens");
    taken(await reports(t, FIRST, "Ann", "Dee"), "Ann reports it again");
    taken(await records(t, SECOND, "Bob", "Cal"), "Bob beat Cal");
    taken(await approveBracketReport(FIRST, await reportOnThePage(prisma, t.eventId, FIRST)), "and now a result holds the draw, so hers is approved");
    expect(await held(t)).toEqual({ results: [`${FIRST} Ann`, `${SECOND} Bob`], reports: [], ties: OLD });
  });

  it("KO-4: one result is in, Round 1 is opened and Eve's card corrected: the second winner is recorded, and the draw has not moved", async () => {
    const t = await published();
    taken(await records(t, FIRST, "Ann", "Dee"), "SET-UP: the first result");
    expect(await opens(t), "the draw is held, so there is nothing to say").toEqual({ ok: true });
    await eveIsFourth(t);
    taken(await records(t, SECOND, "Bob", "Cal"), "the second result");
    expect(await held(t)).toEqual({ results: [`${FIRST} Ann`, `${SECOND} Bob`], reports: [], ties: OLD });
  });

  it("KO-5: Eve's card corrected and Round 1 closed: the old pair is refused as a draw that has changed, and the new pair is recorded", async () => {
    const t = await published();
    taken(await opens(t), "SET-UP: Round 1 opens");
    await eveIsFourth(t);
    expect(await records(t, FIRST, "Ann", "Dee"), "while it is open, the round comes first").toEqual({ ok: false, error: AGAIN() });
    expect((await closes(t)).said).toBe("The draw has changed. Look at the Bracket and tell the players.");
    const old = await records(t, FIRST, "Ann", "Dee");
    expect(old).toEqual({ ok: false, error: `The draw has changed: that place now holds ${TAG} Ann v ${TAG} Eve, so nothing was recorded. Reload to see the draw as it is.` });
    taken(await records(t, FIRST, "Ann", "Eve"), "the new pair");
    expect(await held(t)).toEqual({ results: [`${FIRST} Ann`], reports: [], ties: NEW });
  });

  it("the only result is taken back while the round is open: nothing holds the draw, so it waits for the close like a first one", async () => {
    const t = await published();
    taken(await records(t, FIRST, "Ann", "Dee"), "SET-UP: the first result");
    taken(await opens(t), "SET-UP: Round 1 opens");
    taken(await undoTieResult({ key: FIRST, players: [t.id.Ann, t.id.Dee], showed: t.id.Ann }), "it is taken back");
    expect(await records(t, FIRST, "Ann", "Dee")).toEqual({ ok: false, error: AGAIN() });
    taken(await closes(t), "Round 1 closes");
    taken(await records(t, FIRST, "Ann", "Dee"), "and it is recorded again");
  });

  it("KO-7: Round 2 of two was never closed: refused as not closed yet, and it is Round 2 that is named", async () => {
    const t = await kit.tournament({ format: "stroke", rounds: [medal(), medal(), knockout()], field: field(["Ann", "Bob", "Cal", "Dee"]), top: 4, inFlights: true });
    await kit.cards(t, 0, { Ann: 1, Bob: 2, Cal: 3, Dee: 4 });
    await divided(t, [["Ann", "Bob"], ["Cal", "Dee"]]);
    staff(t);
    taken(await closes(t), "SET-UP: Round 1 closes, and Round 2 does not");
    expect(await records(t, "consolation-0-0", "Cal", "Dee")).toEqual({ ok: false, error: NOT_YET("Round 2") });
    expect((await held(t)).results).toEqual([]);
  });

  it("KO-8 and KO-9: every round before the knockout is closed: recorded, and nothing is said, though a round after the knockout is open", async () => {
    const t = await published([medal(), knockout(), medal()]);
    expect(await opens(t, 2), "a round after the knockout holds nothing").toEqual({ ok: true });
    const answer = await onTheDraw(t, FIRST, "Ann", "Dee");
    expect(answer).toEqual({ ok: true });
    taken(await reports(t, SECOND, "Bob", "Cal"), "and a report is taken");
    expect(await held(t)).toEqual({ results: [`${FIRST} Ann`], reports: [`${SECOND} Bob`], ties: OLD });
  });
});

/**
 * A REPORT IS ASKED OF THE DRAW ONLY FOR SOMEBODY IN THE TIE (24 Dec 2026). Eve's card is a 6 and the draw was never asked about it, as
 * a correction in a busy moment leaves it: the round is marked, and the next to ask makes the draw again. Eve is fifth, so she is in no
 * tie of the draw as it is written down.
 */
describe("a report while the draw is owed a check", () => {
  const owed = async () => {
    const t = await published();
    await prisma.scorecard.updateMany({ where: { stageId: t.stages[0], playerId: t.id.Eve }, data: { strokes: JSON.stringify(over(6)) } });
    await prisma.stage.update({ where: { id: t.stages[0] }, data: { drawOwedAt: new Date() } });
    return t;
  };
  const marked = async (t: Club) => (await prisma.stage.findUniqueOrThrow({ where: { id: t.stages[0] } })).drawOwedAt !== null;
  const lines = (t: Club) => prisma.auditLog.count({ where: { eventId: t.eventId } });
  const reportsAnothersTie = async (t: Club, who: string): Promise<Answer> => {
    await as(t, who);
    try {
      return await reportBracketResult(FIRST, t.id.Ann, "3&2", [t.id.Ann, t.id.Dee]);
    } finally {
      staff(t);
    }
  };

  it.each(["Eve", "Bob"])("%s reports a tie the reporter is not in: it asks nothing and changes nothing", async (who) => {
    const t = await owed();
    const before = await lines(t);
    expect(await reportsAnothersTie(t, who)).toEqual({ ok: false, error: "You can only report a tie you are playing in." });
    expect({ marked: await marked(t), added: (await lines(t)) - before, stored: (await kit.draw(t)).stored }).toEqual({ marked: true, added: 0, stored: ["Ann", "Bob", "Cal", "Dee"] });
    expect(await held(t)).toEqual({ results: [], reports: [], ties: OLD });
  });

  it("CONTROL Bob reports his own tie: the draw is asked first, and his report is taken on the draw it made", async () => {
    const t = await owed();
    taken(await reports(t, SECOND, "Bob", "Cal"), "Bob reports his own tie");
    expect(await marked(t)).toBe(false);
    expect(await held(t)).toEqual({ results: [], reports: [`${SECOND} Bob`], ties: NEW });
  });
});

/** The division as it is written down: flights by their players' names. */
async function divided(t: Club, flights: string[][]) {
  const plan = { v: 2, criterion: "handicap", flights: flights.map((who, i) => ({ name: `Flight ${"ABC"[i]}`, playerIds: who.map((w) => t.id[w]) })) };
  await prisma.event.update({ where: { id: t.eventId }, data: { bracketDraw: JSON.stringify(plan) } });
}

/**
 * KO-6: THREE FLIGHTS AND A RESULT IN FLIGHT A ONLY. What the draw's own ask answers for Flight B (`keepPublishedDraw`, which hands a
 * division to `divisionFollowsTheCut`): a result anywhere closes the division to every hand, and what still moves a flight nobody has
 * played in is a CUT made again, which takes a player it leaves out from every flight but one with a tie played. So a cut between the
 * open round and the knockout leaves Flight B free to move, and its first result waits; with no such cut nothing can move it.
 */
describe("KO-6: three flights, and a result in Flight A only", () => {
  const EIGHT = ["Ann", "Bob", "Cal", "Dee", "Eve", "Fay", "Gus", "Hal"];
  const FLIGHTS = [EIGHT.slice(0, 4), ["Eve", "Fay"], ["Gus", "Hal"]];
  const B = "consolation-0-0";
  const C = "flight3-0-0";

  it("no cut before the knockout: nothing can move Flight B, so its winner is recorded and so is a report in Flight C", async () => {
    const t = await kit.tournament({ format: "stroke", rounds: [medal(), knockout()], field: field(EIGHT), top: 8, inFlights: true });
    await kit.cards(t, 0, field(EIGHT));
    await divided(t, FLIGHTS);
    staff(t);
    taken(await closes(t), "SET-UP: Round 1 closes");
    taken(await records(t, FIRST, "Ann", "Dee"), "SET-UP: Flight A has a result");
    taken(await opens(t), "SET-UP: Round 1 opens");
    taken(await records(t, B, "Eve", "Fay"), "Flight B's winner");
    taken(await reports(t, C, "Gus", "Hal"), "a report in Flight C");
    expect((await held(t)).results).toEqual([`${B} Eve`, `${FIRST} Ann`]);
  });

  it("a cut taken after the open round: Flight B is not held, so its first result and its first report wait; Flight A's next tie is recorded", async () => {
    const TEN = [...EIGHT, "Ida", "Jon"];
    const t = await kit.tournament({ format: "stroke", rounds: [medal(), byHand(), knockout()], field: field(TEN), top: 8, inFlights: true });
    await prisma.stage.update({ where: { id: t.stages[1] }, data: { cutEnabled: true, cutMode: "count", cutCount: 8 } });
    await kit.cards(t, 0, field(TEN));
    // A close that makes a cut takes only cards that are final.
    await prisma.scorecard.updateMany({ where: { stageId: t.stages[0] }, data: { status: "approved" } });
    staff(t);
    taken(await closes(t), "SET-UP: Round 1 closes, and the cut is made");
    expect(await prisma.scorecard.count({ where: { stageId: t.stages[1] } }), "SET-UP: eight made the cut").toBe(8);
    await prisma.stage.update({ where: { id: t.stages[1] }, data: { closedAt: new Date() } });
    await divided(t, FLIGHTS);
    taken(await records(t, FIRST, "Ann", "Dee"), "SET-UP: Flight A has a result");
    taken(await opens(t), "SET-UP: Round 1 opens");
    expect(await records(t, B, "Eve", "Fay"), "Flight B's first result").toEqual({ ok: false, error: AGAIN() });
    expect(await reports(t, C, "Gus", "Hal"), "Flight C's first report").toEqual({ ok: false, error: TOLD_THE_PLAYER });
    taken(await records(t, SECOND, "Bob", "Cal"), "the other semi-final of Flight A");
    expect(await held(t)).toMatchObject({ results: [`${FIRST} Ann`, `${SECOND} Bob`], reports: [] });
  });
});

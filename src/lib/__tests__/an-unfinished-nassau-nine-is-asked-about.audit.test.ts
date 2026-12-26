import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * P-NASSAU-ASK, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). RED on main ba8eab5c9 for the fault's
 * reason; the controls are in `an-unfinished-nassau-nine-is-asked-about-controls.audit.test.ts`.
 *
 * THE RULING (Golf Product Lead, next-job rulings of 18 Dec 2026, Q2): the halving stands (Golf Pro, M4, 12 Dec), but the
 * organizer is ASKED before it happens, on closing a round and on Make results final. A match is counted ONCE when it
 * was won with a nine still undecided, nobody conceded, it was not entered as a final result, and league Nassau points
 * or a staked Nassau ride on it. Singles and sides, from any starting hole; for a group's own game only that group's
 * matches; no Nassau riding on it, no question. The words never name the game, the group, the players or the stake.
 * "No" writes nothing. TourneyHQ changes only the record; nothing is paid or moved.
 *
 * THE FAULT ON MAIN: `roundCloseFactsFor` counts a halved nine only in a Nassau-points league with TEAMS
 * (`event.leaguePoints === "nassau"`, `teamAId !== ""`), so a staked Nassau, or league points on singles, is halved by
 * the close without a word, and Make results final asks nothing at all.
 *
 * THE WORDS (Golf Product Lead, 22 Dec 2026, Q4): final, and each row asserts the WHOLE sentence with the round's own label
 * (`roundOrWeekLabel`: every event here has one playing round, so "Round 1", and "Week 1" where league points make it a
 * league). Main says "If one side walked off" and lacks "so nobody wins that nine in a Nassau"; both change. The sentence
 * comes first, any other sentence the dialog asks follows it, then the one question (N32).
 *
 * Cards (holes 1 to 18; A Ann's side won it, H halved, . not played), worked from Rule 3.2a and the Nassau's three legs:
 *   WON_5_4    AAAAAHHHHHHHHH....  front: Ann 5 up, done. Back: 10-14 halved, 15-18 unplayed, level with 4 to play:
 *                                  UNDECIDED. Match: 5 up with 4 to play after the 14th, won 5&4.
 *   OFF_TENTH  HHHHH....AAAAAHHHH  sent off the 10th: 10-18 played first (Ann 5 up, the back is done), then 1-5
 *                                  halved: 5 up with 4 to play, won 5&4, and the FRONT is the nine left undecided.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-unfinished-nassau-nine-is-asked-about.audit.test.ts
 */

import { WIPE_ON_CLOSE } from "@/lib/domain/close-terms";
import { holesOf, moneyClub, type MoneyEvent } from "./money-fixture";

const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { setRoundClosed, setEventStatus } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const TAG = "zz-money-five-nassred";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.desk@example.invalid`;
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const WON_5_4 = "AAAAAHHHHHHHHH....";
const OFF_TENTH = "HHHHH....AAAAAHHHH";

/** The ruled sentences, written out as the ruling gives them (22 Dec, Q4). */
const ONE_ON_CLOSE = (label: string) =>
  `1 match has a nine unfinished: closing ${label} halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first.`;
const TWO_ON_CLOSE = "2 matches have a nine unfinished: closing Round 1 halves each one, so nobody wins those nines in a Nassau. If one side gave it up, give the other side the holes left first.";
const ONE_ON_COMPLETE = "1 match in Round 1 has a nine unfinished: making the results final halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first.";

/** A launched tournament with its secretary at the desk. */
async function anEvent(data: NonNullable<Parameters<typeof club.event>[0]> = {}) {
  const e = await club.event({ launchedAt: new Date(), ...data });
  await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
  who.session = { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" };
  return e;
}
/** Every result agreed, so nothing but the nine can be what closing or completing asks about. */
const agreed = (stageId: string) => prisma.match.updateMany({ where: { stageId }, data: { scoreStatus: "confirmed" } });
const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;

/** A four-ball: Ann and Bea against Cat and Dot, one match on the card given. */
async function fourBall(e: MoneyEvent, holes: string) {
  const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball" });
  const side = async (name: string, a: string, b: string, seed: number) => {
    const { id } = await prisma.team.create({ data: { eventId: e.eventId, stageId, name: `${TAG} ${name}`, seed }, select: { id: true } });
    for (const [i, playerId] of [a, b].entries()) await prisma.teamMember.create({ data: { teamId: id, playerId, position: i + 1 } });
    return id;
  };
  const teamAId = await side("Larks", e.id.Ann, e.id.Bea, 0);
  const teamBId = await side("Hares", e.id.Cat, e.id.Dot, 1);
  await prisma.match.create({
    data: { eventId: e.eventId, stageId, groupId: e.groupId, round: 1, playerAId: "", playerBId: "", teamAId, teamBId, holes: holesOf(holes), scoreStatus: "confirmed" },
  });
  return stageId;
}

/** The close was asked, in the ruled sentence, and wrote nothing. */
async function askedOnClose(stageId: string, words: string) {
  const r = await setRoundClosed(stageId, true);
  expect(r.ok, "closing halved a Nassau nine without asking").toBe(false);
  expect(r.error ?? "", "the close did not say the ruled sentence, whole").toContain(words);
  expect(await closedAt(stageId), "asked, and closed anyway").toBeNull();
  return r.error ?? "";
}

describe("closing a round asks before it halves a Nassau nine", () => {
  it("N20 singles, a staked Nassau, won 5&4 with the back unfinished: asked, and No writes nothing", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, ONE_ON_CLOSE("Round 1"));
  });

  it("N23b league Nassau points on a SINGLES match, no stake: asked (singles count as sides do)", async () => {
    const e = await anEvent({ leaguePoints: "nassau" });
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    // League points make it a league, and a league closes a Week: the round's own label.
    await askedOnClose(stageId, ONE_ON_CLOSE("Week 1"));
  });

  it("N26 sent off the 10th and won 5&4 with the FRONT undecided: asked", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", OFF_TENTH]], { off: 10 });
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, ONE_ON_CLOSE("Round 1"));
  });

  it("N27 sides (four-ball) with a staked Nassau and no league: asked", async () => {
    const e = await anEvent();
    const stageId = await fourBall(e, WON_5_4);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, ONE_ON_CLOSE("Round 1"));
  });

  it("N28 a group's own staked Nassau: only that group's match is counted, and nobody, no group and no stake is named", async () => {
    const e = await anEvent();
    // Group 1: Ann v Bea, Group 2: Cat v Dot, both won 5&4 with the back unfinished. Only Group 1 has a Nassau on it.
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4], ["Cat", "Dot", WON_5_4]], { off: 1 });
    await agreed(stageId);
    await e.game(stageId, "nassau", { groupKey: "Group 1" });
    const said = await askedOnClose(stageId, ONE_ON_CLOSE("Round 1"));
    for (const private_ of ["Group 1", `${TAG} Ann`, `${TAG} Bea`, "$10", "10.00"]) {
      expect(said, `the question names "${private_}" of a group's private game`).not.toContain(private_);
    }
  });

  it("N30 two such matches under the field's staked Nassau: the plural words", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4], ["Cat", "Dot", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    await askedOnClose(stageId, TWO_ON_CLOSE);
  });

  it("N32 the four-ball with a staked Nassau AND a $2 nearest-the-pin nobody won: ONE dialog, both sentences, one question", async () => {
    // Case 32 as ruled (22 Dec, Q4): an unfinished nine plus a contest with money in it that nobody was named for. The nine
    // sentence first, then the contest's, then the one question; No writes nothing.
    const e = await anEvent();
    const stageId = await fourBall(e, WON_5_4);
    await e.game(stageId, "nassau");
    // "KP 7th" holds its hole in its name, so that is its title (`contestTitle` adds no " · 7th"). Everyone in, at $2.
    await prisma.contest.create({ data: { eventId: e.eventId, stageId, kind: "closest-pin", name: "KP 7th", hole: 7, buyInCents: 200, entryMode: "opt-out" } });
    const r = await setRoundClosed(stageId, true);
    expect(r.ok, "closing halved the nine and settled the contest without asking").toBe(false);
    expect(r.error, "not the one dialog, in the ruled words").toBe(
      `${ONE_ON_CLOSE("Round 1")} Nobody is named as the winner of KP 7th, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`,
    );
    expect(await closedAt(stageId), "No wrote something: the round closed").toBeNull();
    expect(await prisma.contestEntry.count({ where: { contest: { stageId }, won: true } }), "No named a winner").toBe(0);
  });
});

describe("Make results final asks too", () => {
  it("N31 the round still open with one such match: completing asks, and No leaves the event and the round open", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    const r = await setEventStatus(e.eventId, "completed");
    expect(r.ok, "making the results final halved a Nassau nine without asking").toBe(false);
    expect(r.error ?? "", "Make results final did not say the ruled sentence").toContain(ONE_ON_COMPLETE);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.eventId } })).status, "asked, and completed anyway").toBe("live");
    expect(await closedAt(stageId)).toBeNull();
  });
});

/**
 * ROW 66: A MATCH NOT FINISHED, ON REAL ROWS (Golf Product Lead, 25 Dec 2026, rulings 1 to 5; the example is the Golf Pro's).
 *
 *   STOPPED     AAAAAHHHHBBBH.....  A wins 1 to 5: the front is his, 5&4. 6 to 9 halved. B wins 10, 11 and 12, 13 halved, and it is dark.
 *                                   Overall A 5, B 3: A 2 up with 5 to play, UNDECIDED (Rule 3.2a(3)). Back: B 3 up with 5 to play,
 *                                   UNDECIDED. No Rule halves it, so it is not finished, and the league pays neither side, the front included.
 *   PLAYED_OUT  AAAHHHHHHAAAHHHHHH  every hole played: the front, the back and the match are all won.
 */
const STOPPED = "AAAAAHHHHBBBH.....";
const PLAYED_OUT = "AAAHHHHHHAAAHHHHHH";
const TO_COUNT_IT = "To count it, finish it on Score entry before you make the results final.";
const NASSAU_LEFT_OUT = `1 of 2 matches in Week 1 is not finished. Making the results final leaves it out of the table, and neither side scores a point for it, not even for a nine already won. ${TO_COUNT_IT} If one side gave it up, give the other side the holes left.`;
const LEFT_OUT = `1 of 2 matches in Round 1 is not finished. Making the results final leaves it out of the table, and neither side scores a point for it. ${TO_COUNT_IT}`;
const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status;

describe("Make results final asks about a match not finished", () => {
  it("a Nassau league's round closed with a match stopped in the dark: the close asked, the final asks the same count, and a yes goes through once", async () => {
    const e = await anEvent({ leaguePoints: "nassau" });
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", STOPPED], ["Cat", "Dot", PLAYED_OUT]]);
    await agreed(stageId);
    const close = await setRoundClosed(stageId, true);
    expect(close.error ?? "", "the close's own count").toContain("1 of 2 matches in Week 1 is not finished.");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });

    const asked = { ok: false, needsUnplayedConfirm: true, error: NASSAU_LEFT_OUT };
    expect(await setEventStatus(e.eventId, "completed"), "the table was made final a match short, and nobody was asked").toEqual(asked);
    // A yes to another question is not a yes to this one.
    expect(await setEventStatus(e.eventId, "completed", false, "Round 2 has no scores."), "a yes to another question was taken").toEqual(asked);
    expect(await statusOf(e.eventId), "asked, and completed anyway").toBe("live");

    // The press sent again with the question it was shown goes through, once: pressed after that, it is already completed.
    expect(await setEventStatus(e.eventId, "completed", false, NASSAU_LEFT_OUT)).toMatchObject({ ok: true });
    expect(await statusOf(e.eventId)).toBe("completed");
    expect((await setEventStatus(e.eventId, "completed", false, NASSAU_LEFT_OUT)).ok, "completed twice").toBe(false);

    // Ruling 5: reopened and the match finished, it is in the table, and nothing is left to ask.
    expect(await setEventStatus(e.eventId, "live")).toMatchObject({ ok: true });
    await prisma.match.update({ where: { id: matchIds[0] }, data: { holes: holesOf("AAAAAHHHHBBBHAAAAA") } });
    expect(await setEventStatus(e.eventId, "completed"), "asked with every match finished").toMatchObject({ ok: true });
  });

  it("a match out and another match's nine to halve, the round still open: two sentences, the nine another match's, giving up said once", async () => {
    const e = await anEvent();
    const { stageId } = await e.singles([["Ann", "Bea", STOPPED], ["Cat", "Dot", WON_5_4]]);
    await agreed(stageId);
    await e.game(stageId, "nassau");
    expect(await setEventStatus(e.eventId, "completed")).toEqual({
      ok: false,
      needsUnplayedConfirm: true,
      error: `${LEFT_OUT} 1 other match in Round 1 was won with a nine unfinished: making the results final halves that nine, so nobody wins it in a Nassau. If one side gave it up, give the other side the holes left first.`,
    });
    expect(await statusOf(e.eventId)).toBe("live");
  });

  it("a match with no hole played is one of them, in the same count; conceded before play it is a result, and nothing is asked", async () => {
    const e = await anEvent();
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", ".................."], ["Cat", "Dot", PLAYED_OUT]]);
    await agreed(stageId);
    expect(await setEventStatus(e.eventId, "completed")).toMatchObject({ ok: false, needsUnplayedConfirm: true, error: `${LEFT_OUT} If one side gave it up, give the other side the holes left.` });
    await prisma.match.update({ where: { id: matchIds[0] }, data: { forfeitedBy: e.id.Bea } });
    expect(await setEventStatus(e.eventId, "completed")).toMatchObject({ ok: true });
  });

  /** Ruling 4: a free club cannot reopen. The golf's question first, then the keeping notice, and nothing is final until the second yes. */
  it("a free club: two boxes, this question first, and nothing final until the second yes", async () => {
    const free = moneyClub(prisma, `${TAG}-free`);
    try {
      await free.open();
      const e = await free.event({ launchedAt: new Date() });
      await prisma.subscription.create({ data: { organizationId: e.organizationId, plan: "free", planTermsApply: true } });
      await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
      who.session = { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" };
      const { stageId } = await e.singles([["Ann", "Bea", STOPPED], ["Cat", "Dot", PLAYED_OUT]]);
      await agreed(stageId);
      const words = `${LEFT_OUT} If one side gave it up, give the other side the holes left.`;
      const golf = { ok: false, needsUnplayedConfirm: true, error: words };
      expect(await setEventStatus(e.eventId, "completed")).toEqual(golf);
      expect(await setEventStatus(e.eventId, "completed", true), "the keeping notice's yes answered the golf's question").toEqual(golf);
      expect(await setEventStatus(e.eventId, "completed", false, words)).toEqual({ ok: false, needsDeleteConfirm: true, error: WIPE_ON_CLOSE });
      expect(WIPE_ON_CLOSE, "the second box no longer says the results cannot be reopened").toContain("read-only");
      expect(await statusOf(e.eventId), "final before the second yes").toBe("live");
      expect(await setEventStatus(e.eventId, "completed", true, words)).toMatchObject({ ok: true });
      expect(await statusOf(e.eventId)).toBe("completed");
    } finally {
      await free.scrub();
    }
  });
});

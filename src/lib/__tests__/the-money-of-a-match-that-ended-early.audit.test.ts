import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { LEVEL, moneyClub, type MoneyEvent, type Who } from "./money-fixture";
import { MATCH_ENDINGS_FROM } from "../domain/rule-dates";
import { completeAnyway } from "./complete-anyway";
import { parkedRows } from "./parked-rows";

/**
 * THE MONEY OF A MATCH THAT ENDED EARLY, ON REAL ROWS (F1, 25 Dec 2026). The arithmetic of all sixteen hard cases is worked by
 * hand in `domain/__tests__/the-money-of-a-match-that-ended-early.test.ts`; this is the join: the concession, the absence, the
 * round's type and the play-off the organizer named, as they are stored, reaching the settle-up, the Nassau board and the report
 * TOGETHER. The numbers of the cases are that table's. $10 a player on the match and $10 on each leg of the Nassau.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-money-of-a-match-that-ended-early.audit.test.ts
 */
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { settleFirstPlace } = await import("@/app/actions/first-place");
const { applyMatchResult, forfeitMatch, setEventStatus } = await import("@/app/actions/tournament");
const { moneyFor, roundMoneyFor } = await import("../services/expenses");
const { nassauBoard } = await import("../services/points-standings");
const { eventReport } = await import("../services/event-report");
const { championSuggestions } = await import("../services/honours");

parkedRows("the-money-of-a-match-that-ended-early.audit.test.ts");

const prisma = new PrismaClient();
const TAG = "zz-audit-early-money";
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
beforeEach(() => {
  session = null;
});
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The organizer, at the desk. */
const theSecretaryOf = (e: MoneyEvent) => {
  session = { eventId: e.eventId, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
};

/** What the three readers say of one round's first match: Ann's settle-up, who has each leg on the board, and who won in the report. */
async function readers(e: MoneyEvent, stageId: string) {
  const [match] = await nassauBoard(e.eventId, stageId);
  const leg = (key: string) => {
    const segment = match.outcome.segments.find((s) => s.key === key);
    // Beside a halved Final result nobody gave the nines: settled and paying nothing, with nobody to name ("Square with the other nine").
    if (segment?.source === "level") return "level";
    return segment?.result?.complete ? segment.result.winner : null;
  };
  const lines = (await eventReport(e.eventId))!.sideGames.filter((g) => g.title.startsWith("The match")).flatMap((g) => g.winners.map((w) => w.detail));
  return { annCents: (await moneyFor(e.eventId, e.email("Ann"))).gamesCents, front: leg("front"), back: leg("back"), eighteen: leg("overall"), report: lines };
}
const bothGames = async (e: MoneyEvent, stageId: string) => {
  await e.game(stageId, "match");
  await e.game(stageId, "nassau");
};
const toAnn = [`to ${TAG} Ann`];

/** Ann up after nine, level after eighteen. */
const LEVEL_CARD = "AHHHHHHHHBHHHHHHHH";
/** Ann 2 up after sixteen; the last two are Bea's. */
const LATE_HOLES = "AHHHHHHHHAHHHHHHBB";

describe("a concession on a card that is level", () => {
  it("case 2, a round robin that stays level: the match, the front and the eighteen are Ann's, the back is Bea's", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", LATE_HOLES, "Bea"]]);
    await bothGames(e, stageId);
    // Match +10; Nassau +10, -10, +10.
    expect(await readers(e, stageId)).toEqual({ annCents: 2000, front: "A", back: "B", eighteen: "A", report: toAnn });
  });

  it("case 3, a single match, which goes to extra holes: the match is Ann's and the eighteen stays halved", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", LEVEL_CARD, "Bea"]], { type: "Single Match Stage" });
    await bothGames(e, stageId);
    // Match +10; Nassau +10, -10, 0.
    expect(await readers(e, stageId)).toEqual({ annCents: 1000, front: "A", back: "B", eighteen: "H", report: toAnn });
  });

  it("a tournament completed the day before the rule keeps what it paid, and one completed the day it begins follows it", async () => {
    const e = await club.event({ status: "completed", completedAt: new Date(MATCH_ENDINGS_FROM.getTime() - 86_400_000) });
    const { stageId } = await e.singles([["Ann", "Bea", LATE_HOLES, "Bea"]]);
    await bothGames(e, stageId);
    // As it paid: the level card halves the match and the eighteen; the nines are one each.
    expect(await readers(e, stageId)).toEqual({ annCents: 0, front: "A", back: "B", eighteen: "H", report: ["halved"] });
    await prisma.event.update({ where: { id: e.eventId }, data: { completedAt: MATCH_ENDINGS_FROM } });
    expect(await readers(e, stageId)).toEqual({ annCents: 2000, front: "A", back: "B", eighteen: "A", report: toAnn });
  });
});

describe("a cup completed on 20 December, conceded, whose card the side that conceded has since won (Golf's ruling, 25 Dec 2026, d6)", () => {
  /** Ann's side 1 up after fifteen when Cat's concedes; then a phone sends 16, 17 and 18 as Cat's: 2 up on the card. */
  const LATE_WIN = "AHHHHHHHHHHHHHHBBB";
  const oldFigures = { annCents: -2000, front: "A", back: "B", eighteen: "B", report: [`to ${TAG} side 2`] };
  const newFigures = { annCents: 2000, front: "A", back: "B", eighteen: "A", report: [`to ${TAG} side 1`] };

  it("every figure as it was; completed on the day the rule begins, or opened again by the organizer, the concession decides", async () => {
    const e = await club.event({ status: "completed", launchedAt: new Date("2026-12-14T10:00:00Z"), completedAt: new Date("2026-12-20T18:00:00Z") });
    const stageId = await e.stage({ type: "Team Session", format: "Four-Ball" });
    const [annAndBea, catAndDot] = await e.sides(stageId);
    const matchId = await e.sideMatch(stageId, annAndBea, catAndDot, LATE_WIN);
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: catAndDot, scoreStatus: "confirmed" } });
    await bothGames(e, stageId);
    // As it paid, off the card: the match -10; Nassau +10, -10, -10.
    expect(await readers(e, stageId), "completed on 20 December").toEqual(oldFigures);

    theSecretaryOf(e);
    expect(await setEventStatus(e.eventId, "live")).toEqual({ ok: true });
    // The match +10; Nassau +10, -10, +10.
    expect(await readers(e, stageId), "opened again").toEqual(newFigures);
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: MATCH_ENDINGS_FROM } });
    expect(await readers(e, stageId), "made final again on the day the rule begins").toEqual(newFigures);
  }, 60_000);
});

describe("a league's pair that did not turn up", () => {
  it.each([
    ["case 11: five holes a phone sent, all theirs", "BBBBB............."],
    ["case 12: a level card a phone sent", LEVEL_CARD],
  ])("%s. No hole is read: Ann's pair have the match and all three legs", async (_case, holes) => {
    const e = await club.event();
    const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball" });
    const [annAndBea, catAndDot] = await e.sides(stageId);
    const matchId = await e.sideMatch(stageId, annAndBea, catAndDot, holes);
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: catAndDot, absentSide: catAndDot } });
    await bothGames(e, stageId);
    // Match +10; Nassau +10, +10, +10.
    expect(await readers(e, stageId)).toEqual({ annCents: 4000, front: "A", back: "A", eighteen: "A", report: [`to ${TAG} side 1`] });
  });
});

describe("case 15, a cup: a side's concession and a halved result, each pressed by the organizer", () => {
  it.each([
    ["the concession first", ["concede", "halve"]],
    ["the result first", ["halve", "concede"]],
  ] as const)("%s: the match and the eighteen are Ann's side's, and the nines nobody gave pay nothing", async (_order, presses) => {
    const e = await club.event();
    const stageId = await e.stage({ type: "Team Session", format: "Four-Ball" });
    const [annAndBea, catAndDot] = await e.sides(stageId);
    const matchId = await e.sideMatch(stageId, annAndBea, catAndDot, "..................");
    await bothGames(e, stageId);
    theSecretaryOf(e);
    for (const press of presses) {
      expect(await (press === "concede" ? forfeitMatch(matchId, catAndDot) : applyMatchResult(matchId, "H", "")), press).toMatchObject({ ok: true });
    }
    expect((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).forfeitedBy, "STAGING: the concession stands beside the result").toBe(catAndDot);
    // Match +10; Nassau 0, 0, +10.
    expect(await readers(e, stageId)).toEqual({ annCents: 2000, front: "level", back: "level", eighteen: "A", report: [`to ${TAG} side 1`] });
  });
});

describe("a round robin whose last nine are counted back before a sudden death: two matches level after eighteen", () => {
  /** Level on the last nine as well, so the countback parts nothing and the two play off. */
  const LEVEL_LAST_NINE = "ABHHHHHHHHHHHHHHHH";
  const [CAT_AND_DOT_WAIT, CAT_AND_DOT_NEVER_PLAYED] = [
    `${TAG} Cat v ${TAG} Dot is level after 18. The side game on the match waits for the play-off.`,
    `${TAG} Cat v ${TAG} Dot finished level and no play-off was recorded, so the side game on the match pays nobody.`,
  ];
  /** Ann v Bea is level, and Bea has the last nine; Cat v Dot goes to the sudden death. $10 on each match. */
  async function twoLevel() {
    const e = await club.event({ matchTiebreakers: JSON.stringify(["last-9", "sudden-death"]) });
    const { stageId } = await e.singles([["Ann", "Bea", LEVEL_CARD], ["Cat", "Dot", LEVEL_LAST_NINE]]);
    await e.game(stageId, "match");
    /** `held`: the organizer keeps the standings from players. */
    return { e, round: async (who: Who, held: boolean) => (await roundMoneyFor(e.eventId, e.email(who), { held })).rounds[0] };
  }

  it("the one the last nine part waits for nobody; the other waits, and Ann, whose round it holds, is told so: without names while the standings are kept from her", async () => {
    const { e, round } = await twoLevel();
    expect((await moneyFor(e.eventId, e.email("Ann"))).gamesCents).toBe(0);
    const said = (await eventReport(e.eventId))!.sideGames.filter((g) => g.title.startsWith("The match")).flatMap((g) => g.winners.map((w) => w.detail));
    expect(said, "Ann v Bea is over and halved; Cat v Dot has no result yet").toEqual(["halved"]);
    for (const held of [false, true]) {
      for (const who of ["Ann", "Cat"] as const) {
        const view = await round(who, held);
        const told = who === "Ann" && held ? `${view.label}: the side game on a match waits for its result.` : CAT_AND_DOT_WAIT;
        expect(view, `${who}, standings kept from players: ${held}`).toMatchObject({ final: false, awaitsPlayOff: true, playOffLines: [told] });
      }
    }
  });

  it("completed with no play-off recorded, it holds nobody's round: while the standings are kept from players only its own two are told", async () => {
    const { e, round } = await twoLevel();
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: MATCH_ENDINGS_FROM } });
    expect(await round("Ann", true)).toMatchObject({ final: true, awaitsPlayOff: false, playOffLines: [] });
    expect(await round("Cat", true)).toMatchObject({ final: true, awaitsPlayOff: false, playOffLines: [CAT_AND_DOT_NEVER_PLAYED] });
    expect((await round("Ann", false)).playOffLines, "CONTROL: with the standings shown she is told").toEqual([CAT_AND_DOT_NEVER_PLAYED]);
  });
});

describe("case 4, a final level after eighteen, played off", () => {
  /** A medal (Ann 72, Bea 73, Cat 74, Dot 75), then its final, first against second: level after eighteen, both rounds closed. */
  async function finalLevel() {
    const closed = { closedAt: new Date() };
    const e = await club.event({ launchedAt: new Date(), format: "stroke" });
    const medal = await e.stage(closed);
    for (const [over, who] of (["Ann", "Bea", "Cat", "Dot"] as Who[]).entries()) {
      await e.card(medal, e.id[who], [4 + over, ...LEVEL.slice(1)], { status: "approved" });
    }
    const { stageId } = await e.singles([["Ann", "Bea", LEVEL_CARD]], { ...closed, type: "Single Match Stage", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) });
    await bothGames(e, stageId);
    const money = () => roundMoneyFor(e.eventId, e.email("Ann"));
    return { e, stageId, money, round: async () => (await money()).rounds.find((r) => r.stageId === stageId)! };
  }
  const WAITS = `${TAG} Ann v ${TAG} Bea is level after 18. The side game on the match waits for the play-off.`;

  it("waits for the play-off, and once the organizer has named Ann it is hers: the eighteen stays halved", async () => {
    const f = await finalLevel();
    // Nassau +10, -10, 0, and nothing yet of the match: her $10 on it is still her stake.
    expect(await readers(f.e, f.stageId)).toEqual({ annCents: 0, front: "A", back: "B", eighteen: "H", report: [] });
    expect(await f.round()).toMatchObject({ final: false, awaitsPlayOff: true, playOffLines: [WAITS] });
    expect((await f.money()).stake).toEqual({ games: 1, cents: 1000 });
    // Both rounds are closed and every card is in. The public report shows no amounts, so nothing but the match itself tells it.
    const settlesLater = async () => (await eventReport(f.e.eventId))!.moneyPending.includes("Side games settle");
    expect(await settlesLater(), "the report calls the side games settled with a play-off to come").toBe(true);

    theSecretaryOf(f.e);
    expect(await settleFirstPlace([{ groupId: "", winnerId: f.e.id.Ann, endedAt: "19th" }])).toEqual({ ok: true });
    expect(await readers(f.e, f.stageId)).toEqual({ annCents: 1000, front: "A", back: "B", eighteen: "H", report: toAnn });
    expect(await f.round()).toMatchObject({ final: true, awaitsPlayOff: false, playOffLines: [], yourCents: 1000 });
    expect((await f.money()).stake).toEqual({ games: 0, cents: 0 });
    expect(await settlesLater()).toBe(false);
  }, 60_000);

  it("completed with no play-off recorded: the side game on the match pays nobody, and says why", async () => {
    const f = await finalLevel();
    await prisma.event.update({ where: { id: f.e.eventId }, data: { status: "completed", completedAt: MATCH_ENDINGS_FROM } });
    expect(await readers(f.e, f.stageId)).toEqual({ annCents: 0, front: "A", back: "B", eighteen: "H", report: ["halved"] });
    expect(await f.round()).toMatchObject({
      final: true,
      awaitsPlayOff: false,
      playOffLines: [`${TAG} Ann v ${TAG} Bea finished level and no play-off was recorded, so the side game on the match pays nobody.`],
    });
  });
});

describe("ruling 5 (Golf, 25 Dec 2026): a round robin's Nassau eighteen under a concession, by the steps the club chose for a level match", () => {
  /**
   * WORKED FROM THE RULING. Ann is 2 up after sixteen, Bea has the 17th and the 18th, and Bea conceded. The front is Ann's 1 up and the
   * back Bea's 1 up, over on the card, so they pay +10 and -10 whatever came after. The match is Ann's: +10. The eighteen is level on the
   * card, and there the steps decide. A sudden death reached before "leave it halved" means the two played on, so it was conceded on an
   * extra hole and holes 1 to 18 were halved: 0. With none, or one that is never reached, nobody plays on, so the match was conceded on
   * the course and the eighteen went with it: +10. Ann's $10 in the first, $20 in the second. The steps are read back beside the
   * figures, with the two facts that say which rule is asked: the tournament is live, and was never completed.
   */
  const SUDDEN_DEATH = { annCents: 1000, front: "A", back: "B", eighteen: "H", report: toAnn };
  const NOBODY_PLAYS_ON = { annCents: 2000, front: "A", back: "B", eighteen: "A", report: toAnn };
  it.each<[string, string[], typeof SUDDEN_DEATH]>([
    ["sudden death", ["sudden-death"], SUDDEN_DEATH],
    ["sudden death, and \"leave it halved\" after it", ["sudden-death", "halved"], SUDDEN_DEATH],
    ["\"leave it halved\", and a sudden death after it that is never reached", ["halved", "sudden-death"], NOBODY_PLAYS_ON],
    ["the last nine only", ["last-9"], NOBODY_PLAYS_ON],
    ["none", [], NOBODY_PLAYS_ON],
  ])("the steps are %s", async (_steps, steps, wanted) => {
    const e = await club.event({ matchTiebreakers: JSON.stringify(steps) });
    const { stageId } = await e.singles([["Ann", "Bea", LATE_HOLES, "Bea"]]);
    await bothGames(e, stageId);
    const stored = await prisma.event.findUniqueOrThrow({ where: { id: e.eventId }, select: { matchTiebreakers: true, status: true, completedAt: true } });
    expect({ steps: JSON.parse(stored.matchTiebreakers), status: stored.status, completedAt: stored.completedAt, ...(await readers(e, stageId)) }).toEqual({
      steps, status: "live", completedAt: null, ...wanted,
    });
  });
});

describe("ruling 4b (Golf, 25 Dec 2026): a single match stopped part-way", () => {
  /** Ann has the 1st and the 2nd and nothing more is won: 2 up after 13, with five to play. The front nine is hers, and the back is level with five to play. */
  const TWO_UP_AFTER_13 = "AAHHHHHHHHHHH.....";
  /** The match alone, or the final after a medal (Ann 72, Bea 73, Cat 74, Dot 75). Its round is marked finished, so that nothing but the match is left to say. */
  async function stopped(only: boolean) {
    const closed = { closedAt: new Date() };
    const e = await club.event({ launchedAt: new Date(), format: only ? "match" : "stroke" });
    if (!only) {
      const medal = await e.stage(closed);
      for (const [over, who] of (["Ann", "Bea", "Cat", "Dot"] as Who[]).entries()) {
        await e.card(medal, e.id[who], [4 + over, ...LEVEL.slice(1)], { status: "approved" });
      }
    }
    const { stageId } = await e.singles([["Ann", "Bea", TWO_UP_AFTER_13]], { ...closed, type: "Single Match Stage", ...(only ? {} : { singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) }) });
    await prisma.match.updateMany({ where: { stageId }, data: { scoreStatus: "confirmed" } });
    await bothGames(e, stageId);
    theSecretaryOf(e);
    return { e, stageId };
  }
  const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status;
  /** Who is first, by the report and by the club's honours, and whether the report says anywhere that Ann won. */
  async function firstOf(e: MoneyEvent) {
    const report = (await eventReport(e.eventId))!;
    return { first: report.first, firstRows: report.rows.filter((r) => r.first).map((r) => r.name), saysAnnWon: new RegExp(`${TAG} Ann (won|wins|beat)\\b`).test(JSON.stringify(report)) };
  }
  const NOBODY_FIRST = { first: null, firstRows: [], saysAnnWon: false };
  /** The match pays nobody. Nassau: the front +10, the back and the eighteen nobody's. */
  const FRONT_NINE_ONLY = { annCents: 1000, front: "A", back: null, eighteen: null, report: [] };

  // A loop, so that each name is as it is written here: the parked rows are found by theirs.
  for (const { it: what, only } of [{ it: "the only round", only: true }, { it: "a final after a medal", only: false }]) {
    it(`${what}: nobody is first, the match pays nobody and the Nassau pays the front nine alone, before the results are final and after`, async () => {
      const { e, stageId } = await stopped(only);
      expect(await readers(e, stageId), "before").toEqual(FRONT_NINE_ONLY);
      expect(await firstOf(e), "before").toEqual(NOBODY_FIRST);
      expect(await completeAnyway((yes) => setEventStatus(e.eventId, "completed", false, yes))).toMatchObject({ ok: true });
      expect(await statusOf(e.eventId), "STAGING: the results are final").toBe("completed");
      expect(await readers(e, stageId), "after").toEqual(FRONT_NINE_ONLY);
      expect(await firstOf(e), "after").toEqual(NOBODY_FIRST);
      const honours = (await championSuggestions(e.organizationId)).find((p) => p.eventId === e.eventId);
      expect(honours?.suggestion.ok, "no champion is put to the committee").toBe(false);
    }, 60_000);

    it(`${what}: Make results final asks, in the ruling's words, and nothing is final until it is answered`, async () => {
      const { e } = await stopped(only);
      const asked = await setEventStatus(e.eventId, "completed");
      expect(asked).toMatchObject({ ok: false, needsUnplayedConfirm: true });
      expect(asked.error).toMatch(/^The match in .+ is not finished: \S+ Ann is 2 up after 13\. Making the results final records it with no winner\. To give it one, finish it on Score entry, or enter the result the Committee decides, before you make the results final\./);
      expect(await statusOf(e.eventId)).toBe("live");
    }, 60_000);

    it(`${what}: the results are final, and the report reads "Not finished. Ann 2 up after 13."`, async () => {
      const { e } = await stopped(only);
      await completeAnyway((yes) => setEventStatus(e.eventId, "completed", false, yes));
      expect(await statusOf(e.eventId), "STAGING: the results are final").toBe("completed");
      expect(JSON.stringify(await eventReport(e.eventId))).toContain(`Not finished. ${TAG} Ann 2 up after 13.`);
    }, 60_000);
  }
});

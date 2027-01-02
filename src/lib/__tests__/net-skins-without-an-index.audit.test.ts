import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { completeAnyway } from "./complete-anyway";
import { GROSS_MEDAL, MONEY_INDEX, noIndexClub, PARS, type Day, type Holds, type RoundData, type Session } from "./no-index-fixture";
import { potCardText, withoutTags } from "./skins-pot-words";

/**
 * NET SKINS AND LOW NET ON A COURSE WITH PARS AND NO STROKE INDEX, on real rows (Test Engineer, 24 Dec 2026). Tests only, written
 * before the cure from the golf ruling of 24 Dec 2026 (fifteenth sheet, item 2) and the Rules, by somebody who is not building it.
 *
 * THE RULING. Net skins give a stroke ON A HOLE and the index says which (Rules of Handicapping, Appendix E), so with no index they
 * are not started, and one that is there is not worked until the index is in or the tournament is completed, when every stake goes
 * back. A net TOTAL needs no index: it is the gross less the whole playing handicap (Rule 3.3), so low net is worked on full cards.
 *
 * BY HAND. zz-Ann plays off 0 and zz-Bea off 3; the index has 1, 2 and 3 on holes 16, 17 and 18. Both are level but on the 10th and
 * the 18th, where Bea is one over: Ann 72, Bea 74. 10.00 each, 20.00 in every pot.
 *   Net, back nine   Ann wins the 10th (1). 11 to 15 are halved and carry 5. Bea's stroke wins the 16th (6) and the 17th (1), and
 *                    halves the 18th. Ann 1, Bea 7: 20.00 over 8 is 2.50 each, so Ann 2.50 and Bea 17.50. Ann -7.50, Bea +7.50.
 *   Net, all 18      1 to 9 are halved and carry 9 into the 10th: Ann 10. The 16th and 17th as above: Bea 7. 20.00 over 17:
 *                    Ann 11.76, Bea 8.24. Ann +1.76, Bea -1.76.
 *   Gross, all 18    Ann 10 on the 10th; 11 to 17 halved, and she wins the 18th with the 7 carried: 8. Ann 18. Ann +10.00.
 *   Low net          Ann 72 less 0 is 72; Bea 74 less 3 is 71. Bea +10.00.
 *
 * The cards are returned and approved, so nothing else holds a pot: where the course has its index, every one of these pays at once.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/net-skins-without-an-index.audit.test.ts
 */
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/prizes",
  useSearchParams: () => new URLSearchParams(""),
}));

const { saveClubCourse } = await import("@/app/actions/courses");
const { saveSideGame } = await import("@/app/actions/side-games");
const { removeSkinsPot, saveSkinsPot, setSkinsEntrants } = await import("@/app/actions/skins");
const { setEventStatus } = await import("@/app/actions/tournament");
const { OrganizerLedger } = await import("@/components/OrganizerLedger");
const { NOTHING_SEEN } = await import("@/lib/domain/game-press");
const { BOARDS_NEED_AN_INDEX_ON } = await import("@/lib/domain/rule-dates");
const { reportFor } = await import("@/lib/services/event-report");
const { moneyFor, roundMoneyFor } = await import("@/lib/services/expenses");
const { skinsPotFor, skinsSeasonFor } = await import("@/lib/services/skins-pot");
const { weekViewFor } = await import("@/lib/services/week-view");

const prisma = new PrismaClient();
const TAG = "zz-no-index-money";
const club = noIndexClub(prisma, TAG);
const TEN = 1000;
type Scope = "full" | "front" | "back";

const BEA_STROKES = PARS.map((p, h) => (h === 9 || h === 17 ? p + 1 : p));
interface Two {
  day: Day;
  stageId: string;
  ann: string;
  bea: string;
}
/** Ann and Bea with their cards in, on a gross medal, which is what a course with pars alone may be published for. */
async function two(
  holds: Holds,
  over: { bea?: number; cards?: [(number | null)[], (number | null)[]] | null; round?: RoundData; status?: string } = {},
): Promise<Two> {
  const made = await club.day(holds, [{ ...GROSS_MEDAL, ...over.round }], { index: MONEY_INDEX, event: { status: over.status ?? "live" } });
  session.current = made.session;
  const { eventId, rounds } = made.day;
  const ann = await club.golfer(eventId, "Ann", 0);
  const bea = await club.golfer(eventId, "Bea", over.bea ?? 3);
  const cards = over.cards === undefined ? [PARS, BEA_STROKES] : over.cards;
  if (cards) {
    await club.card(eventId, rounds[0], ann, cards[0]);
    await club.card(eventId, rounds[0], bea, cards[1]);
  }
  return { day: made.day, stageId: rounds[0], ann, bea };
}
const skins = (t: Two, net: boolean, scope: Scope, groupKey = "") => club.skins(t.day.eventId, t.stageId, net, scope, TEN, [t.ann, t.bea], groupKey);
const lowNet = (t: Two) =>
  prisma.sideGame.create({
    data: {
      eventId: t.day.eventId, stageId: t.stageId, kind: "low-net", buyInCents: TEN, entryMode: "opt-in",
      entrants: { create: [t.ann, t.bea].map((playerId) => ({ playerId, confirmed: true })) },
    },
  });

const emailOf = async (id: string) => (await prisma.player.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
/** What the games did for each of them, on the settle-up's own reader. */
async function games(t: Two) {
  const of = async (id: string) => (await moneyFor(t.day.eventId, await emailOf(id), { isStaff: true })).gamesCents;
  return { ann: await of(t.ann), bea: await of(t.bea) };
}
/** `played`: the answer sent with it, or null for the first press, which asks. */
const saveIndex = (t: Two, played: "rescore" | "keep-history" | null = "rescore") => {
  const card = { id: t.day.courseId, name: t.day.courseName, city: "", pars: PARS, yards: [], strokeIndex: MONEY_INDEX };
  return saveClubCourse(played ? { ...card, played } : card);
};
const closes = (t: Two) => club.close(t.stageId);

const cannotYet = (t: Two) => `Net skins can't be worked out yet: ${t.day.courseName} has no stroke index on its card. Stakes are kept, and nobody owes anything on this game.`;
const cannot = (t: Two) => `Net skins can't be worked out: ${t.day.courseName} has no stroke index on its card. Everyone takes back what they put in.`;

/** Everywhere this pot could name a skin, a winner or an amount. A figure of nought or an empty list is what each must be. */
async function shown(t: Two, scope: Scope, groupKey = "") {
  const { eventId } = t.day;
  const view = await skinsPotFor(eventId, t.stageId, true, scope, groupKey);
  const rounds = await Promise.all([t.ann, t.bea].map(async (id) => (await roundMoneyFor(eventId, await emailOf(id))).rounds[0]));
  const week = await weekViewFor(eventId, t.stageId);
  return {
    skinsSoFar: view?.result?.skinsByPlayer.filter((s) => s.skins > 0) ?? [],
    winners: view?.result?.shares.filter((s) => s.skins > 0) ?? [],
    holesWon: view?.holes.filter((h) => h.playerId) ?? [],
    payments: view?.transfers ?? [],
    onTheSheet: (week?.skins ?? []).flatMap((g) => (g.view.result?.skinsByPlayer ?? []).filter((s) => s.skins > 0)),
    games: await games(t),
    onTheRound: rounds.map((r) => r?.yourCents ?? 0),
    season: await skinsSeasonFor(eventId),
  };
}
const NOTHING_SHOWN = { skinsSoFar: [], winners: [], holesWon: [], payments: [], onTheSheet: [], games: { ann: 0, bea: 0 }, onTheRound: [0, 0], season: [] };

beforeAll(club.open, 60_000);
beforeEach(() => {
  session.current = null;
});
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a net skins pot that is there already is not worked", () => {
  /** RED until cured, every row: today each one names a winner and pays him, on every screen. */
  const WAITS: { what: string; scope: Scope; bea?: number; closed?: boolean; round?: RoundData; cards?: [number[], number[]] }[] = [
    { what: "S1. all eighteen", scope: "full" },
    { what: "S2. the back nine", scope: "back" },
    { what: "S5. the back nine, on a round that is closed", scope: "back", closed: true },
    { what: "S10. the back nine, both off scratch: one rule, no exception", scope: "back", bea: 0 },
    { what: "a round of nine holes", scope: "full", round: { holes: 9, nine: "front" }, cards: [PARS.slice(0, 9), PARS.slice(0, 9).map((p, h) => (h === 0 ? p + 1 : p))] },
  ];
  it.each(WAITS)("$what: no skins so far, no winner, no amount and no payment, on any screen", async ({ scope, bea, closed, round, cards }) => {
    const t = await two("pars", { bea, round, cards });
    await skins(t, true, scope);
    if (closed) await closes(t);
    expect(await shown(t, scope)).toEqual(NOTHING_SHOWN);
  });

  it.each(WAITS)("$what: the card says why, in place of the table, and the settle-up knows a game waits", async ({ scope, bea, closed, round, cards }) => {
    const t = await two("pars", { bea, round, cards });
    await skins(t, true, scope);
    if (closed) await closes(t);
    const text = potCardText(t.stageId, await skinsPotFor(t.day.eventId, t.stageId, true, scope, ""));
    expect(text).toContain(cannotYet(t));
    expect(text, "a pot that waits for an index is not a pot that waits for a score").not.toContain("Provisional");
    expect((await moneyFor(t.day.eventId, await emailOf(t.ann), { isStaff: true })).gamesWait).toBe(true);
  });

  /** RED. */
  it("S2. the report prints no skins and holds the settle-up, as it does for any game that waits", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await closes(t);
    const found = await reportFor(t.day.eventId, { kind: "staff", email: session.current!.email });
    if (found?.kind !== "event") throw new Error("STAGING: no report to read");
    expect(found.report.skins).toEqual([]);
    expect(found.report.moneyPending).not.toBe("");
  });

  /** RED on Ann's figure: today both pots pay her, 20.00. */
  it("S3. beside a gross pot: the gross one pays as it always did, and the settle-up says it can still change", async () => {
    const t = await two("pars");
    await skins(t, false, "full");
    await skins(t, true, "back");
    await closes(t);
    expect(await games(t)).toEqual({ ann: TEN, bea: -TEN });
    const view = await moneyFor(t.day.eventId, session.current!.email, { isStaff: true });
    const ledger = withoutTags(renderToStaticMarkup(createElement(OrganizerLedger, { view, roundWaits: false }))).replace(/&#x27;/g, "'");
    expect(ledger).toContain("Round 1's net skins are not worked out yet, so this list can still change.");
  });
});

describe("the same pots where the strokes can be given, and what no index does not touch", () => {
  /** GREEN today, all of them: the Rules' own figures, and the controls the rows above stand on. */
  it("CONTROL S1. the index in, all eighteen: Ann 10 skins and Bea 7, +1.76 and -1.76", async () => {
    const t = await two("whole");
    await skins(t, true, "full");
    expect(await games(t)).toEqual({ ann: 176, bea: -176 });
    const view = await skinsPotFor(t.day.eventId, t.stageId, true, "full", "");
    const won = new Map(view?.result?.shares.map((s) => [s.playerId, s.skins]));
    expect([won.get(t.ann), won.get(t.bea)]).toEqual([10, 7]);
  });

  it("CONTROL S2. the index in, the back nine: Ann 1 skin and Bea 7, -7.50 and +7.50, a week in the season", async () => {
    const t = await two("whole");
    await skins(t, true, "back");
    const view = await skinsPotFor(t.day.eventId, t.stageId, true, "back", "");
    const won = new Map(view?.result?.shares.map((s) => [s.playerId, s.skins]));
    expect([won.get(t.ann), won.get(t.bea)]).toEqual([1, 7]);
    expect(await games(t)).toEqual({ ann: -750, bea: 750 });
    expect((await skinsSeasonFor(t.day.eventId)).map((s) => [s.playerId, s.netCents, s.weeksPlayed])).toEqual([[t.bea, 750, 1], [t.ann, -750, 1]]);
  });

  it("CONTROL S3. a gross pot at the course with no index: Ann takes all eighteen, +10.00", async () => {
    const t = await two("pars");
    await skins(t, false, "full");
    const view = await skinsPotFor(t.day.eventId, t.stageId, false, "full", "");
    expect(view?.result?.shares.find((s) => s.playerId === t.ann)?.skins).toBe(18);
    expect(await games(t)).toEqual({ ann: TEN, bea: -TEN });
  });

  it("CONTROL S10. both off scratch, the index in: Ann takes it, so S10 waits for the card alone", async () => {
    const t = await two("whole", { bea: 0 });
    await skins(t, true, "back");
    expect(await games(t)).toEqual({ ann: TEN, bea: -TEN });
  });
});

describe("what ends the wait", () => {
  /** GREEN today, and to stay so. */
  it("S7. the index is saved and the day re-scored: the pot is worked on it", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    expect(await saveIndex(t)).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ ann: -750, bea: 750 });
  });

  /** RED: today completing pays Ann, and counts the week. */
  it("S6. the tournament is completed: everybody takes back what they put in, and it is no week of the season", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await closes(t);
    expect(await completeAnyway((yes) => setEventStatus(t.day.eventId, "completed", false, yes))).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
    expect(await skinsSeasonFor(t.day.eventId)).toEqual([]);
    const { transfers } = await moneyFor(t.day.eventId, session.current!.email, { isStaff: true });
    const them = [t.ann, t.bea];
    expect(transfers.filter((x) => them.includes(x.fromPlayerId) && them.includes(x.toPlayerId)), "neither owes the other").toEqual([]);
  });

  /** RED. */
  it("S6. and the card says so, with no skins beside it", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await closes(t);
    await completeAnyway((yes) => setEventStatus(t.day.eventId, "completed", false, yes));
    const view = await skinsPotFor(t.day.eventId, t.stageId, true, "back", "");
    const text = potCardText(t.stageId, view);
    expect(text).toContain(cannot(t));
    expect(text).not.toContain("can't be worked out yet");
    expect(view?.holes.filter((h) => h.playerId) ?? []).toEqual([]);
  });

  /**
   * RED. The ruling: "The index comes: the pot is worked on it, as any game worked off a card is." The round is a GROSS medal, which has
   * an old card to keep, so under Re-score this completed tournament stays on the noughts (`howItIsKept`) and the pot with it.
   */
  it("S6, S7. completed first and the index saved after: worked on it, with no Reopen", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await closes(t);
    await completeAnyway((yes) => setEventStatus(t.day.eventId, "completed", false, yes));
    expect(await saveIndex(t)).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ ann: -750, bea: 750 });
  });

  /** Kept, the pot would be cut off from the only card that can ever work it (the ruling's addendum, A2). */
  it.each(["live", "completed"])("S6, S7. Keep is not offered for a gross medal with net skins on it, %s, and Keep sent anyway saves nothing", async (status) => {
    const t = await two("pars");
    await skins(t, true, "back");
    await closes(t);
    if (status === "completed") await completeAnyway((yes) => setEventStatus(t.day.eventId, "completed", false, yes));
    expect(await saveIndex(t, null)).toMatchObject({ ok: false, needsConfirm: true, cannotKeep: { away: [], noCard: [], netSkins: [t.day.eventName] } });
    expect(await saveIndex(t, "keep-history")).toEqual({
      ok: false,
      error: `Net skins on ${t.day.eventName} need a stroke index, so it has no old card to keep. Nothing was saved. Re-score gives it this card. The scores entered stay as they are.`,
    });
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
  });

  it("CONTROL. with low net on it, or net skins nobody is in, the gross medal keeps its card", async () => {
    const low = await two("pars");
    await lowNet(low);
    expect(await saveIndex(low, "keep-history")).toMatchObject({ ok: true });
    expect(await games(low), "the same either way").toEqual({ ann: -TEN, bea: TEN });
    const empty = await two("pars");
    await club.skins(empty.day.eventId, empty.stageId, true, "back", TEN, []);
    expect(await saveIndex(empty, "keep-history")).toMatchObject({ ok: true });
  });

  /** GREEN today: money already published is not taken back. */
  it("completed before the day: the pot and the low net stay as they were worked", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await club.completedOn(t.day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 86_400_000));
    expect(await games(t)).toEqual({ ann: TEN, bea: -TEN });
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: 2 * TEN, bea: -2 * TEN });
  });

  /** The first minute of it: the pot is over with no winner and each stake is back; low net is on the total, where Bea has it (S4). */
  it("completed on the day: the pot is not worked, and the low net goes by the total", async () => {
    const t = await two("pars");
    await skins(t, true, "back");
    await club.completedOn(t.day.eventId, new Date(BOARDS_NEED_AN_INDEX_ON));
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
    expect((await skinsPotFor(t.day.eventId, t.stageId, true, "back", ""))?.notWorkedOut).toMatchObject({ why: "no-index", over: true });
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: -TEN, bea: TEN });
  });
});

describe("a payment made before anybody saw the card was short", () => {
  const FOURBALL = "Group 1";
  async function paid(holds: Holds) {
    const t = await two(holds);
    const teeSheet = JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: FOURBALL, startHole: 1, time: "8:00 AM", playerIds: [t.ann, t.bea] }] });
    await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheet } });
    await skins(t, true, "back", FOURBALL);
    await prisma.settlement.create({ data: { eventId: t.day.eventId, fromPlayerId: t.bea, toPlayerId: t.ann, cents: TEN } });
    return t;
  }
  const ledger = (t: Two) => moneyFor(t.day.eventId, session.current!.email, { isStaff: true });

  /** RED on the pot; the payment is kept today and has to stay. */
  it("S8. Bea had marked 10.00 paid to Ann: the payment is kept, and the pot waits", async () => {
    const t = await paid("pars");
    expect((await ledger(t)).settlements.length).toBe(1);
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
    expect(await prisma.settlement.count({ where: { eventId: t.day.eventId } })).toBe(1);
  });

  /** GREEN today. Bea is owed the 7.50 she won and the 10.00 she should never have paid. */
  it("CONTROL S8. with the index in, Ann owes Bea 17.50, whether it was there or saved since", async () => {
    const there = await paid("whole");
    expect((await ledger(there)).transfers).toMatchObject([{ fromPlayerId: there.ann, toPlayerId: there.bea, cents: 1750 }]);
    const since = await paid("pars");
    expect(await saveIndex(since)).toMatchObject({ ok: true });
    expect((await ledger(since)).transfers).toMatchObject([{ fromPlayerId: since.ann, toPlayerId: since.bea, cents: 1750 }]);
  });
});

describe("low net is worked on the total", () => {
  const blankLast = (strokes: number[]): (number | null)[] => strokes.map((s, h) => (h === 17 ? null : s));

  /** RED: today nobody is given a stroke and the low GROSS is paid. */
  it("S4. 74 off 3 beats 72 off 0: Bea +10.00", async () => {
    const t = await two("pars");
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: -TEN, bea: TEN });
  });

  /** RED: 74 less 2 is 72, level with Ann, and a tie splits the pot. */
  it("S4. off 2 she ties, and each takes the stake back", async () => {
    const t = await two("pars", { bea: 2 });
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
  });

  /** RED. Nine holes: 36 for Ann, 37 for Bea, whose playing handicap over the nine is more than one. */
  it("S4. over a round of nine holes: Bea +10.00", async () => {
    const nine: [number[], number[]] = [PARS.slice(0, 9), PARS.slice(0, 9).map((p, h) => (h === 0 ? p + 1 : p))];
    const t = await two("pars", { bea: 6, round: { holes: 9, nine: "front" }, cards: nine });
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: -TEN, bea: TEN });
  });

  /** RED: a card short of a hole has no net there, so nobody can win. Today Ann's 67 for seventeen holes does. */
  it("nobody's card is full and the round is closed: every stake goes back", async () => {
    const t = await two("pars", { cards: [blankLast(PARS), blankLast(BEA_STROKES)] });
    await lowNet(t);
    await closes(t);
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
  });

  /** GREEN today, and the row that catches a whole handicap taken off a card with a hole missing: 69 less 3 would win. */
  it("S9. Bea's 18th is blank and the round is closed: she cannot win, Ann +10.00", async () => {
    const t = await two("pars", { cards: [PARS, blankLast(BEA_STROKES)] });
    await lowNet(t);
    await closes(t);
    expect(await games(t)).toEqual({ ann: TEN, bea: -TEN });
  });

  /** GREEN today. */
  it("CONTROL S4. the index in: the same answer, Bea +10.00", async () => {
    const t = await two("whole");
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: -TEN, bea: TEN });
  });
});

/**
 * A COURSE BY NAME ONLY (the ruling's addendum, A4; rows of the builder's, 24 Dec 2026). Read with no index, every hole is an 18, so a
 * player off less than 18 had no stroke anywhere and Ann was paid 10.00 where the Rules give Bea 7.50.
 */
describe("net skins at a course with no card at all", () => {
  const NO_CARD = "has no course card with par and stroke index";

  it("the pot is made, as with no course chosen", async () => {
    const t = await two("none", { cards: null });
    expect(await saveSkinsPot(t.stageId, { net: true, scope: "back", buyInCents: TEN, start: { playerIds: [t.ann, t.bea] } })).toMatchObject({ ok: true });
  });

  it("it is not worked: nothing on any screen, and the card says why", async () => {
    const t = await two("none");
    await skins(t, true, "back");
    await closes(t);
    expect(await shown(t, "back")).toEqual(NOTHING_SHOWN);
    expect(potCardText(t.stageId, await skinsPotFor(t.day.eventId, t.stageId, true, "back", ""))).toContain(
      `Net skins can't be worked out yet: ${t.day.courseName} ${NO_CARD}. Stakes are kept, and nobody owes anything on this game.`,
    );
  });

  it("completing asks, naming the card; on a yes everybody takes back what they put in", async () => {
    const t = await two("none");
    await skins(t, true, "back");
    await closes(t);
    expect(await setEventStatus(t.day.eventId, "completed")).toMatchObject({
      ok: false,
      error: `Net skins on Round 1 can't be worked out: ${t.day.courseName} ${NO_CARD}. Completing now leaves the game with no winner, and everyone takes back what they put in. To have a result, add the card in the course library on Event details first.`,
    });
    expect(await completeAnyway((yes) => setEventStatus(t.day.eventId, "completed", false, yes))).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ ann: 0, bea: 0 });
  });

  it("the card comes: the pot is worked on it", async () => {
    const t = await two("none");
    await skins(t, true, "back");
    expect(await saveIndex(t)).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ ann: -750, bea: 750 });
  });

  it("low net there is worked on the total: Bea +10.00", async () => {
    const t = await two("none");
    await lowNet(t);
    expect(await games(t)).toEqual({ ann: -TEN, bea: TEN });
  });
});

describe("a net skins pot is not started, or given a stake, where nobody can say where the strokes fall", () => {
  const GAME = { net: true, scope: "back" } as const;
  const noNetSkins = (course: string, wayOut: string) =>
    `Net skins can't be played on Round 1: ${course} has no stroke index on its card, so nobody can say where the strokes fall. ${wayOut}`;
  const ORGANIZER = "Add the stroke index in the course library on Event details, or play gross skins.";
  const potsOn = (t: Two) => prisma.skinsPot.findMany({ where: { stageId: t.stageId }, select: { net: true, buyInCents: true, stakeNote: true } });

  /** RED, all of them: today each is taken. */
  it.each(["live", "draft"])("the start form, on a %s tournament: refused, naming the course, and no pot is made", async (status) => {
    const t = await two("pars", { status, cards: null });
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, start: { playerIds: [t.ann, t.bea] } })).toMatchObject({
      ok: false,
      error: noNetSkins(t.day.courseName, ORGANIZER),
    });
    expect(await potsOn(t)).toEqual([]);
  });

  it("the start form, played for a drink and not for money: refused too", async () => {
    const t = await two("pars", { cards: null });
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: 0, stakeNote: "a drink", start: { playerIds: [t.ann, t.bea] } })).toMatchObject({
      ok: false,
      error: noNetSkins(t.day.courseName, ORGANIZER),
    });
    expect(await potsOn(t)).toEqual([]);
  });

  it("the skins card's first Save, and a bigger stake on a pot that stands: refused, and the stake is as it was", async () => {
    const t = await two("pars", { cards: null });
    const says = { ok: false, error: noNetSkins(t.day.courseName, ORGANIZER) };
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, ...NOTHING_SEEN })).toMatchObject(says);
    expect(await potsOn(t)).toEqual([]);
    await skins(t, true, "back");
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: 2 * TEN, saw: { buyInCents: TEN, stakeNote: "" } })).toMatchObject(says);
    expect(await potsOn(t)).toEqual([{ net: true, buyInCents: TEN, stakeNote: "" }]);
  });

  it("an assistant is told who has the course library", async () => {
    const t = await two("pars", { cards: null });
    await prisma.account.updateMany({ where: { eventId: t.day.eventId }, data: { role: "assistant" } });
    session.current = { ...session.current!, role: "assistant", viewRole: "assistant" };
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, start: { playerIds: [t.ann, t.bea] } })).toMatchObject({
      ok: false,
      error: noNetSkins(t.day.courseName, "Ask an Organizer to add it in Event details → Courses, or play gross skins."),
    });
  });

  it("a player, for his own group's game, is sent to the organizer", async () => {
    const t = await two("pars", { cards: null });
    const teeSheet = JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [t.ann, t.bea] }] });
    await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheet, teeSheetPublished: true } });
    const email = await emailOf(t.ann);
    await prisma.account.create({ data: { eventId: t.day.eventId, email, name: `${TAG} Ann`, role: "player" } });
    session.current = { email, name: `${TAG} Ann`, eventId: t.day.eventId, role: "player", viewRole: "player" };
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, groupKey: "Group 1", start: { playerIds: [t.ann] } })).toMatchObject({
      ok: false,
      error: noNetSkins(t.day.courseName, "Ask the organizer to add it, or play gross skins."),
    });
    expect(await potsOn(t)).toEqual([]);
  });

  it("the round's own course is the one asked, not the tournament's", async () => {
    const away = await club.course("pars", MONEY_INDEX);
    const t = await two("whole", { cards: null, round: { courseId: away.id } });
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, start: { playerIds: [t.ann, t.bea] } })).toMatchObject({
      ok: false,
      error: noNetSkins(away.name, ORGANIZER),
    });
  });

  /** GREEN today, all of them, and to stay so: what is always taken. */
  it("CONTROL. gross skins, and a low-net pot, are started there", async () => {
    const t = await two("pars", { cards: null });
    const start = { start: { playerIds: [t.ann, t.bea] } };
    expect(await saveSkinsPot(t.stageId, { net: false, scope: "full", buyInCents: TEN, ...start })).toMatchObject({ ok: true });
    expect(await saveSideGame(t.stageId, "low-net", TEN, "", undefined, start)).toMatchObject({ ok: true });
  });

  it("CONTROL. who is in is still ticked, the stake is set to nothing, and the pot is taken off", async () => {
    const t = await two("pars", { cards: null });
    const pot = await skins(t, true, "back");
    expect(await setSkinsEntrants(t.stageId, true, "back", [t.ann])).toMatchObject({ ok: true });
    expect((await prisma.skinsEntry.findMany({ where: { potId: pot }, select: { playerId: true } })).map((e) => e.playerId)).toEqual([t.ann]);
    expect(await saveSkinsPot(t.stageId, { ...GAME, buyInCents: 0, saw: { buyInCents: TEN, stakeNote: "" } })).toMatchObject({ ok: true });
    expect(await removeSkinsPot(t.stageId, true, "back")).toMatchObject({ ok: true });
    expect(await potsOn(t)).toEqual([]);
  });

  it("CONTROL. a whole card, a round's own whole card, and a round with no course chosen yet: started", async () => {
    const own = await club.course("whole", MONEY_INDEX);
    const undecided = await club.day("pars", [GROSS_MEDAL], { index: MONEY_INDEX, event: { courseMode: "open" } });
    const [ann, bea] = [await club.golfer(undecided.day.eventId, "Ann", 0), await club.golfer(undecided.day.eventId, "Bea", 3)];
    const start = (t: Two) => saveSkinsPot(t.stageId, { ...GAME, buyInCents: TEN, start: { playerIds: [t.ann, t.bea] } });
    expect(await start(await two("whole", { cards: null }))).toMatchObject({ ok: true });
    expect(await start(await two("pars", { cards: null, round: { courseId: own.id } }))).toMatchObject({ ok: true });
    session.current = undecided.session;
    expect(await start({ day: undecided.day, stageId: undecided.day.rounds[0], ann, bea })).toMatchObject({ ok: true });
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * CLOSING A ROUND: THE YES CARRIES THE SENTENCE IT ANSWERS, AND NAMES WHO HAS NO CARD (the Principal Engineer's page of 28 Dec 2026,
 * A1 to A3; Golf's ruling 7 of 1 Jan 2027).
 *
 * THE FAULT ON MAIN: the server's question was answered with a bare `true`, so whatever there was to ask by the time of the yes was
 * closed over unsaid: a card returned or flagged while she read, and a contest whose winner had been taken back, whose stakes the
 * close then sent home. And a player with no card at all was never named.
 *
 * The no-card part is said only while Score entry's new room is shown; with every room off the question is the one it was, and a
 * bare `true` from the screens of today still closes.
 *
 * By hand: 24 players, 20 cards signed, P21 with 18 holes and no signature, P22 to P24 with nothing. 20 + 1 + 3 = 24.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-yes-closes-only-over-what-it-was-shown.audit.test.ts
 */
const TAG = "zz-yes-word";
const session = vi.hoisted(() => ({ email: "zz-yes-word.sec@example.invalid", name: "zz-yes-word secretary", eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" }));
const rooms = vi.hoisted(() => ({ on: new Set<string>() }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/services/screens-shown", async (original) => ({ ...(await original<object>()), screensShownForAction: async () => rooms.on }));

import { setRoundClosed } from "@/app/actions/tournament";
import { LEVEL, moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const SHOWN = new Set(["scoreEntry"]);
const signed = { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date() };
const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;
const named = (...who: string[]) => who.map((w) => `${TAG} ${w}`);
const asked = (error: string) => ({ ok: false, needsUnsignedConfirm: true, error });

async function live(e: MoneyEvent) {
  await prisma.account.create({ data: { eventId: e.eventId, email: session.email, name: session.name, role: "admin" } });
  session.eventId = e.eventId;
}

/** A medal where players sign: the four of the fixture and `more`, and the cards of those in `back` signed. */
async function medal(more: readonly string[], back: readonly string[], over: Parameters<typeof club.event>[0] = {}) {
  const e = await club.event({ launchedAt: new Date(), scoreApproval: "players", ...over });
  const stageId = await e.stage();
  const id: Record<string, string> = { ...e.id };
  for (const [i, w] of more.entries()) id[w] = await e.player(w, { seed: i + 5 });
  for (const w of back) await e.card(stageId, id[w], LEVEL, signed);
  await live(e);
  rooms.on = SHOWN;
  return { e, stageId, id };
}

const REST = Array.from({ length: 20 }, (_, i) => `P${String(i + 5).padStart(2, "0")}`);
const ANN_UNSIGNED = `${TAG} Ann’s card isn’t signed yet and will count as it stands. It can still be signed after Round 1 is closed.`;

describe("24 players with 20 in", () => {
  it("names the three with no card and what it costs, then the one not signed; the sentence closes it, and nothing else does", async () => {
    const { e, stageId, id } = await medal(REST, [...WHO, ...REST.slice(0, 16)]);
    await e.card(stageId, id.P21, LEVEL);
    const [p22, p23, p24] = named("P22", "P23", "P24");
    const question =
      `${p22}, ${p23} and ${p24} have no card for Round 1, so those players will have no place in it. ` +
      `${TAG} P21’s card isn’t signed yet and will count as it stands. It can still be signed after Round 1 is closed. Close Round 1 anyway?`;
    expect(await setRoundClosed(stageId, true)).toEqual(asked(question));
    // A public endpoint: words that are not the question, and things that are no words at all.
    for (const sent of ["", "true", `${question} `, question.replace("P24", "P23"), 1, {}, [question], null]) {
      expect(await setRoundClosed(stageId, true, sent as string), JSON.stringify(sent)).toEqual(asked(question));
    }
    expect(await closedAt(stageId), "asked, and closed all the same").toBeNull();
    expect((await setRoundClosed(stageId, true, question)).ok).toBe(true);
    expect(await closedAt(stageId)).not.toBeNull();
  }, 120_000);

  it("every room off: the question is the one it was, nobody with no card is in it, and a bare yes still closes", async () => {
    const { e, stageId } = await medal(["Eve", "Fay"], ["Bea", "Cat", "Dot", "Eve"]);
    await e.card(stageId, e.id.Ann, LEVEL);
    rooms.on = new Set();
    expect(await setRoundClosed(stageId, true)).toEqual(asked(`${ANN_UNSIGNED} Close Round 1 anyway?`));
    expect((await setRoundClosed(stageId, true, true)).ok).toBe(true);
    expect(await closedAt(stageId)).not.toBeNull();
  }, 120_000);
});

describe("something changed between the question and the yes", () => {
  it("a card was returned: the old yes is asked again with the new sentence, and that one closes it", async () => {
    const { e, stageId } = await medal([], ["Bea", "Cat"]);
    await e.card(stageId, e.id.Ann, LEVEL);
    const first = await setRoundClosed(stageId, true);
    expect(first.error).toBe(`${TAG} Dot has no card for Round 1, so that player will have no place in it. ${ANN_UNSIGNED} Close Round 1 anyway?`);
    await e.card(stageId, e.id.Dot, LEVEL, signed);
    const again = await setRoundClosed(stageId, true, first.error);
    expect(again).toEqual(asked(`${ANN_UNSIGNED} Close Round 1 anyway?`));
    expect(await closedAt(stageId), "closed over a sentence she never saw").toBeNull();
    expect((await setRoundClosed(stageId, true, again.error)).ok).toBe(true);
  }, 120_000);

  it("a contest's winner was taken back: its stakes are not sent home unsaid", async () => {
    const { e, stageId } = await medal([], ["Bea", "Cat", "Dot"]);
    await e.card(stageId, e.id.Ann, LEVEL);
    const pin = await prisma.contest.create({ data: { eventId: e.eventId, stageId, kind: "closest-pin", name: `${TAG} pin`, hole: 0, buyInCents: 500, createdBy: "zz" } });
    await prisma.contestEntry.createMany({ data: WHO.map((w) => ({ contestId: pin.id, playerId: e.id[w], confirmed: true, won: w === "Bea" })) });
    const first = await setRoundClosed(stageId, true);
    expect(first.error, "STAGING: the contest has its winner, so it is not asked about").toBe(`${ANN_UNSIGNED} Close Round 1 anyway?`);
    await prisma.contestEntry.updateMany({ where: { contestId: pin.id }, data: { won: false } });
    const again = await setRoundClosed(stageId, true, first.error);
    expect(again.needsUnsignedConfirm).toBe(true);
    expect(again.error).toContain(`${TAG} pin`);
    expect(await closedAt(stageId)).toBeNull();
  }, 120_000);

  it("nothing is left to ask: the old yes closes it, with no second question", async () => {
    const { e, stageId } = await medal([], ["Bea", "Cat", "Dot"]);
    const first = await setRoundClosed(stageId, true);
    await e.card(stageId, e.id.Ann, LEVEL, signed);
    expect((await setRoundClosed(stageId, true, first.error)).ok).toBe(true);
  }, 120_000);
});

describe("two desks, a closed round and an archived event", () => {
  it("two desks say yes to one question at once: both are answered closed, and the round is closed; closed again, it stays closed", async () => {
    const { stageId } = await medal([], ["Ann", "Bea", "Cat"]);
    const question = (await setRoundClosed(stageId, true)).error;
    const both = await Promise.all([setRoundClosed(stageId, true, question), setRoundClosed(stageId, true, question)]);
    expect(both.map((r) => [r.ok, r.error])).toEqual([[true, undefined], [true, undefined]]);
    expect(await closedAt(stageId)).not.toBeNull();
    // A third desk, whose screen is an hour old: the same question, and its yes is not an error.
    expect(await setRoundClosed(stageId, true)).toEqual(asked(question!));
    expect((await setRoundClosed(stageId, true, question)).ok).toBe(true);
    expect(await closedAt(stageId)).not.toBeNull();
  }, 120_000);

  it("an archived event is refused in words, even to the right sentence, and nothing is written", async () => {
    const { e, stageId } = await medal([], ["Ann", "Bea", "Cat"]);
    const question = (await setRoundClosed(stageId, true)).error;
    await prisma.event.update({ where: { id: e.eventId }, data: { archivedAt: new Date() } });
    const res = await setRoundClosed(stageId, true, question);
    expect(res.ok).toBe(false);
    expect(res.needsUnsignedConfirm).toBeUndefined();
    expect(res.error).toMatch(/^This club's subscription ended on /);
    expect(await closedAt(stageId)).toBeNull();
  }, 120_000);
});

describe("a round played in sides on cards (Golf's ruling 4, 1 Jan 2027)", () => {
  const FOURTEEN = [...LEVEL.slice(0, 14), null, null, null, null];
  /** Side 1 whole, side 2 as told, side 3 with nothing: three sides of two, one card each in a shared ball and one a partner otherwise. */
  async function pairs(format: string, second: (number | null)[], over: Parameters<MoneyEvent["stage"]>[0] = {}) {
    const e = await club.event({ launchedAt: new Date(), scoreApproval: "players" });
    const stageId = await e.stage({ format, ...over });
    const [eve, fay] = [await e.player("Eve", { seed: 5 }), await e.player("Fay", { seed: 6 })];
    const members = [[e.id.Ann, e.id.Bea], [e.id.Cat, e.id.Dot], [eve, fay]];
    const sides = await e.sides(stageId, members);
    const shared = format !== "Four-Ball";
    for (const owner of shared ? [""] : members[0]) await e.ball(stageId, sides[0], owner, LEVEL);
    if (second.some((s) => s !== null)) for (const owner of shared ? [""] : members[1].slice(0, 1)) await e.ball(stageId, sides[1], owner, second);
    await live(e);
    rooms.on = SHOWN;
    return { e, stageId, sides, eve, fay };
  }
  const NONE = (what = "") => `${TAG} side 3 has no card for Round 1${what}.`;
  const NO_PLACE = ", so that side will have no place in it";

  for (const format of ["Four-Ball", "Foursomes", "Scramble"]) {
    it(`${format}, strokes: the side with no card once, never its players, and the side four holes short; the sentence closes it`, async () => {
      const { stageId } = await pairs(format, FOURTEEN);
      const question = `${NONE(NO_PLACE)} ${TAG} side 2 has 14 holes in, so that side has no total for Round 1. Close Round 1 anyway?`;
      expect(await setRoundClosed(stageId, true)).toEqual(asked(question));
      expect(await closedAt(stageId), "asked, and closed all the same").toBeNull();
      expect((await setRoundClosed(stageId, true, question)).ok).toBe(true);
      expect(await closedAt(stageId)).not.toBeNull();
    }, 120_000);
  }

  it("Stableford points of a season: no cost is said of the missing side, and a short side's blanks count 0", async () => {
    const { stageId } = await pairs("Four-Ball", FOURTEEN, { scoringBasis: "stableford" });
    expect((await setRoundClosed(stageId, true)).error).toBe(`${NONE()} ${TAG} side 2 has 14 holes in, so each hole without a score counts 0 points. Close Round 1 anyway?`);
  }, 120_000);

  it("a side nobody is left on owes nothing, and with every side whole nothing is asked", async () => {
    const { stageId, eve, fay } = await pairs("Foursomes", LEVEL);
    expect((await setRoundClosed(stageId, true)).error, "CONTROL: the missing side is not asked about").toBe(`${NONE(NO_PLACE)} Close Round 1 anyway?`);
    await prisma.player.updateMany({ where: { id: { in: [eve, fay] } }, data: { status: "withdrawn" } });
    expect((await setRoundClosed(stageId, true)).ok).toBe(true);
  }, 120_000);

  it("every room off: no side is in the question", async () => {
    const { stageId } = await pairs("Scramble", FOURTEEN);
    rooms.on = new Set();
    expect((await setRoundClosed(stageId, true)).ok).toBe(true);
  }, 120_000);
});

describe("who owes a card, and what its absence costs", () => {
  it("not somebody marked out for the week, nor one who has withdrawn; four or more are counted", async () => {
    const { e, stageId, id } = await medal(["Eve", "Fay", "Gus", "Hal"], ["Ann", "Bea"], { attendanceMode: "opt-out" });
    await prisma.roundAttendance.create({ data: { eventId: e.eventId, stageId, playerId: id.Hal, status: "out", decidedBy: "zz committee" } });
    await prisma.player.update({ where: { id: id.Gus }, data: { status: "withdrawn" } });
    const counted = (await setRoundClosed(stageId, true)).error;
    // Cat, Dot, Eve and Fay.
    // Marked out week by week, so the round is called a week, here as on every screen.
    expect(counted).toBe("4 players have no card for Week 1, so those players will have no place in it. Close Week 1 anyway?");
  }, 120_000);

  it("where the next round is cut out of this one, it costs the cut", async () => {
    const { e, stageId } = await medal([], ["Ann", "Bea", "Cat"]);
    await e.stage({ cutEnabled: true, cutMode: "count", cutCount: 2 });
    expect((await setRoundClosed(stageId, true)).error).toBe(`${TAG} Dot has no card for Round 1, so that player will miss the cut. Close Round 1 anyway?`);
  }, 120_000);

  it("on a season's points round it costs no place, so none is said", async () => {
    const { e } = await medal([], []);
    const points = await e.stage({ format: "Stableford", scoringBasis: "net" });
    for (const w of ["Ann", "Bea", "Cat"] as const) await e.card(points, e.id[w], LEVEL, signed);
    expect((await setRoundClosed(points, true)).error).toBe(`${TAG} Dot has no card for Round 2. Close Round 2 anyway?`);
  }, 120_000);

  it("a round nobody has played keeps its one sentence", async () => {
    const { stageId } = await medal([], []);
    expect((await setRoundClosed(stageId, true)).error).toMatch(/^Nobody has played a hole in Round 1 yet\. Close it anyway\?/);
  }, 120_000);
});

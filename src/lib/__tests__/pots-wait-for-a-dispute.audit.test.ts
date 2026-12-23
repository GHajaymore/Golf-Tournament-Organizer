import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
// Every press of the two money doors says what it is (piece D): a stake typed having seen nothing there, or what was there.
import { NOTHING_SEEN } from "@/lib/domain/game-press";
/** What a stake box showed when the typing began: the stake and the note beside it (one fact). */
const seenAt = (buyInCents: number, stakeNote = "") => ({ saw: { buyInCents, stakeNote } });

/**
 * "FINAL ONLY, NEVER LIVE" WHILE A SCORE IS IN DISPUTE (11 Dec 2026), and the
 * three beside it from train 39's second read: T3, T4 and T7.
 *
 * A pot reads final and says who pays whom only when its amount can no longer
 * change (`docs/claude/money.md`). A disputed card is one whose strokes can.
 *
 * FOUR INVENTED PLAYERS, $10 EACH, worked by hand here and not by the code.
 * Par 72, stroke index 1 to 18 in hole order, slope 125, course rating 70.8.
 * Course handicap = index x 125/113 + (70.8 - 72), rounded once; allowance 100%:
 *
 *   Ann  8.4  ->  9.292 - 1.2 =  8.092  ->  8
 *   Bea  2.3  ->  2.544 - 1.2 =  1.344  ->  1
 *   Cat 12.6  -> 13.938 - 1.2 = 12.738  -> 13
 *   Dot 17.9  -> 19.801 - 1.2 = 18.601  -> 19
 *
 * NET SKINS. Everybody plays every hole in net par, and Ann the 3rd in one
 * better. The 1st and 2nd are halved and carry, so she wins the 3rd for three
 * skins; the rest are halved and nobody's. She is the only winner: $40, +$30,
 * the others -$10. Were Bea's card to say a net birdie at the 3rd too, no hole
 * is won by anybody and every stake goes back: the dispute moves $30.
 *
 * THE CARD POTS. Level par for everybody except Ann, who has a 3 on the par-5
 * 2nd (an eagle) and a 2 on the par-3 3rd (a birdie and a two): gross 69 to 72.
 * Net: Ann 69 - 8 = 61, Bea 72 - 1 = 71, Cat 72 - 13 = 59, Dot 72 - 19 = 53.
 * So low gross, birdies, eagles and twos are Ann's, +$30; low net is Dot's.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/pots-wait-for-a-dispute.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-pots-wait";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const NAMES = ["Ann", "Bea", "Cat", "Dot"] as const;
type Who = (typeof NAMES)[number];
const INDEX: Record<Who, number> = { Ann: 8.4, Bea: 2.3, Cat: 12.6, Dot: 17.9 };
/** By hand, above. */
const PLAYS_OFF: Record<Who, number> = { Ann: 8, Bea: 1, Cat: 13, Dot: 19 };

let session: { eventId: string; email: string; viewRole: string; name: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { skinsPotFor, skinsSeasonFor } = await import("@/lib/services/skins-pot");
const { moneyFor, roundMoneyFor, sidePotStates } = await import("@/lib/services/expenses");
const { casualMoney, moneyWaitsFor } = await import("@/lib/services/casual-round");
const { loadEventState } = await import("@/lib/services/tournament");
const { saveSideGame } = await import("@/app/actions/side-games");
const { saveSkinsPot } = await import("@/app/actions/skins");

let organizationId = "";
let courseId = "";
let teeId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  courseId = (
    await prisma.course.create({
      data: {
        organizationId, name: `${TAG} course`, city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(400)),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
      select: { id: true },
    })
  ).id;
  teeId = (await prisma.tee.create({ data: { courseId, name: `${TAG} white`, slopeRating: 125, courseRating: 70.8, par: 72 }, select: { id: true } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const email = (w: Who, n: number) => `${TAG}.${n}.${w}@example.invalid`.toLowerCase();
let made = 0;

/** How the round's cards are kept, which is which table they are in. */
type Shape = "stroke" | "four-ball match" | "singles matches" | "four-ball, one card a side" | "scored by hand";
const STAGE: Record<Shape, { type: string; format: string; scoreInput?: string; scoringBasis?: string }> = {
  stroke: { type: "Stroke Play Round", format: "Stroke Play" },
  "four-ball match": { type: "Round Robin", format: "Four-Ball" },
  "singles matches": { type: "Round Robin", format: "Match Play", scoreInput: "gross-cards" },
  "four-ball, one card a side": { type: "Stroke Play Round", format: "Four-Ball", scoreInput: "side-only", scoringBasis: "gross" },
  "scored by hand": { type: "Stroke Play Round", format: "Other (scored by hand)" },
};
const H = (s: string) => JSON.stringify([...s].map((c) => (c === "-" ? null : c)));
/** Two up after nine, the back nine halved: the match 2 up. */
const PLAYED_OUT = H("AAHHHHHHHHHHHHHHHH");

async function aRound(shape: Shape, o: { attendanceMode?: string } = {}) {
  const n = ++made;
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${n}`, status: "live", shape: "single", moneyMode: "split",
      attendanceMode: o.attendanceMode ?? "everyone",
      dates: "", course: `${TAG} course`, city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${n}`, courseId, defaultTeeId: teeId,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId, courseId } });
  const { id: stageId } = await prisma.stage.create({
    data: { eventId, position: 0, holes: 18, scoringBasis: "net", handicapAllowance: 100, ...STAGE[shape] },
    select: { id: true },
  });
  const { id: groupId } = await prisma.group.create({ data: { eventId, name: "A", position: 0 }, select: { id: true } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of NAMES.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId, groupId, name: `${TAG} ${w}`, email: email(w, n), seed: i + 1, status: "confirmed", handicap: INDEX[w] },
        select: { id: true },
      })
    ).id;
  }
  const teams: string[] = [];
  if (shape.startsWith("four-ball")) {
    for (const [t, pair] of [[id.Ann, id.Bea], [id.Cat, id.Dot]].entries()) {
      const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} side ${t + 1}`, seed: t + 1 } });
      await prisma.teamMember.createMany({ data: pair.map((playerId, position) => ({ teamId: team.id, playerId, position })) });
      teams.push(team.id);
    }
  }
  const match = async (a: Partial<Record<"playerAId" | "playerBId" | "teamAId" | "teamBId", string>>) =>
    (await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: "", playerBId: "", holes: PLAYED_OUT, ...a }, select: { id: true } })).id;
  const matches =
    shape === "four-ball match"
      ? [await match({ teamAId: teams[0], teamBId: teams[1] })]
      : shape === "singles matches"
        ? [await match({ playerAId: id.Ann, playerBId: id.Bea }), await match({ playerAId: id.Cat, playerBId: id.Dot })]
        : [];
  return { n, shape, eventId, stageId, id, teams, matches };
}
type Round = Awaited<ReturnType<typeof aRound>>;

/** Net par on every hole, off the handicaps worked by hand; `better` is the hole played in one less. */
const netPar = (w: Who, better?: number) =>
  PARS.map((par, i) => par + (i + 1 <= PLAYS_OFF[w] ? 1 : 0) + (i + 1 <= PLAYS_OFF[w] - 18 ? 1 : 0) - (i + 1 === better ? 1 : 0));
const SKINS: Record<Who, number[]> = { Ann: netPar("Ann", 3), Bea: netPar("Bea"), Cat: netPar("Cat"), Dot: netPar("Dot") };
const POTS: Record<Who, number[]> = { Ann: PARS.map((p, i) => (i === 1 ? 3 : i === 2 ? 2 : p)), Bea: PARS, Cat: PARS, Dot: PARS };

/** Files these players' cards where a round of this shape keeps them. */
async function cards(r: Round, from: Record<Who, number[]>, who: readonly Who[] = NAMES) {
  const at = { eventId: r.eventId };
  for (const w of who) {
    const strokes = JSON.stringify(from[w]);
    const side = NAMES.indexOf(w) < 2 ? 0 : 1;
    if (r.shape === "four-ball match") {
      await prisma.teamScorecard.create({ data: { ...at, stageId: r.stageId, teamId: r.teams[side], playerId: r.id[w], strokes } });
    } else if (r.shape === "singles matches") {
      await prisma.matchScorecard.create({ data: { ...at, matchId: r.matches[side], slot: NAMES.indexOf(w) % 2 ? "B" : "A", strokes } });
    } else {
      // Signed (D19-MONEY-RETURNED): only the dispute is asked here, and a card only entered would hold the pot anyway.
      await prisma.scorecard.create({ data: { ...at, stageId: r.stageId, playerId: r.id[w], strokes, status: "certified" } });
    }
  }
}
/** Bea says her card is wrong; or, on a round of matches, a side says the last match's result is. */
const scoreStatus = (r: Round, disputed: boolean) =>
  r.matches.length
    ? prisma.match.update({ where: { id: r.matches[r.matches.length - 1] }, data: { scoreStatus: disputed ? "disputed" : "confirmed" } })
    : prisma.scorecard.updateMany({ where: { stageId: r.stageId, playerId: r.id.Bea }, data: { status: disputed ? "disputed" : "certified" } });
const close = (r: Round, closed = true) => prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: closed ? new Date() : null } });

async function skins(r: Round, who: readonly Who[] = NAMES) {
  const pot = await prisma.skinsPot.create({ data: { eventId: r.eventId, stageId: r.stageId, buyInCents: 1000, net: true } });
  await prisma.skinsEntry.createMany({ data: who.map((w) => ({ potId: pot.id, playerId: r.id[w], confirmed: true })) });
}
const game = async (r: Round, kind: string) =>
  (await prisma.sideGame.create({ data: { eventId: r.eventId, stageId: r.stageId, kind, buyInCents: 1000, entryMode: "opt-out" }, select: { id: true } })).id;
const pot = async (r: Round) => (await skinsPotFor(r.eventId, r.stageId, true, "full", ""))!;

async function ledger(r: Round): Promise<Record<Who, number>> {
  const out = {} as Record<Who, number>;
  for (const w of NAMES) out[w] = (await moneyFor(r.eventId, email(w, r.n))).gamesCents;
  return out;
}
const transfers = async (r: Round) => (await moneyFor(r.eventId, email("Ann", r.n))).transfers;
const card = async (r: Round, w: Who) => {
  const view = await roundMoneyFor(r.eventId, email(w, r.n));
  return { ...view.rounds.find((x) => x.stageId === r.stageId)!, stake: view.stake };
};
const NOTHING = { Ann: 0, Bea: 0, Cat: 0, Dot: 0 };
const takesIt = (winner: Who) => ({ Ann: -1000, Bea: -1000, Cat: -1000, Dot: -1000, [winner]: 3000 });

const KEPT_ON_CARDS: Shape[] = ["stroke", "four-ball match", "singles matches"];

describe.each(KEPT_ON_CARDS)("a skins pot on a round kept as: %s", (shape) => {
  it("an entrant's card in dispute: provisional, says why, and nobody is told to pay", async () => {
    const r = await aRound(shape);
    await skins(r);
    await cards(r, SKINS);
    await scoreStatus(r, true);
    const view = await pot(r);
    expect(view.result!.provisional, "final over a card somebody says is wrong").toBe(true);
    expect(view.inDispute).toBe(true);
    expect(view.transfers).toEqual([]);
    expect(await ledger(r)).toEqual(NOTHING);
    expect(await transfers(r)).toEqual([]);
    expect(await skinsSeasonFor(r.eventId), "the season counts settled pots only").toEqual([]);
    const round = await card(r, "Ann");
    expect(round).toMatchObject({ final: false, inDispute: true, yourCents: 0, standing: [] });
  });

  it("settled as it stood, it pays: Ann +$30, and the ledger sums to nought", async () => {
    const r = await aRound(shape);
    await skins(r);
    await cards(r, SKINS);
    await scoreStatus(r, false);
    const view = await pot(r);
    expect(view.result!.provisional).toBe(false);
    expect(view.inDispute).toBe(false);
    // All four stakes are ticked as paid in, so the organizer pays Ann the $40 and nobody else pays (M3).
    expect(view.transfers.map((t) => t.cents)).toEqual([4000]);
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });

  it("the committee closing the round over the dispute releases it", async () => {
    const r = await aRound(shape);
    await skins(r);
    await cards(r, SKINS);
    await scoreStatus(r, true);
    await close(r);
    expect((await pot(r)).result!.provisional).toBe(false);
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });
});

describe("whose dispute holds a skins pot", () => {
  it("settled the other way, the same pot gives every stake back: the $30 really could move", async () => {
    const r = await aRound("stroke");
    await skins(r);
    await cards(r, { ...SKINS, Bea: netPar("Bea", 3) });
    expect((await pot(r)).result!.claimedSkins).toBe(0);
    expect(await ledger(r)).toEqual(NOTHING);
  });

  it("not somebody who is not in it: Ann, Cat and Dot's own pot pays over Bea's dispute", async () => {
    const r = await aRound("stroke");
    await skins(r, ["Ann", "Cat", "Dot"]);
    await cards(r, SKINS);
    await scoreStatus(r, true);
    expect(await ledger(r)).toEqual({ Ann: 2000, Bea: 0, Cat: -1000, Dot: -1000 });
  });

  it("an entrant who withdrew with a card in: their stake and their score are still in it", async () => {
    const r = await aRound("stroke");
    await skins(r);
    await cards(r, SKINS);
    await prisma.player.update({ where: { id: r.id.Bea }, data: { status: "withdrawn" } });
    await scoreStatus(r, true);
    expect(await ledger(r)).toEqual(NOTHING);
    expect((await card(r, "Ann")).final, "the round's card reads final over a held pot").toBe(false);
    await scoreStatus(r, false);
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });
});

/** Every other pot the cards settle. A contest is not one: a person names its winner. */
const CARD_POTS: Array<{ kind: string; winner: Who }> = [
  { kind: "low-gross", winner: "Ann" },
  { kind: "low-net", winner: "Dot" },
  { kind: "birdies", winner: "Ann" },
  { kind: "eagles", winner: "Ann" },
  { kind: "twos", winner: "Ann" },
];

describe.each(KEPT_ON_CARDS)("the other card pots on a round kept as: %s", (shape) => {
  it.each(CARD_POTS)("$kind waits for the dispute, then pays $winner", async ({ kind, winner }) => {
    const r = await aRound(shape);
    const id = await game(r, kind);
    await cards(r, POTS);
    await scoreStatus(r, true);
    expect(await ledger(r), "paid on a card somebody says is wrong").toEqual(NOTHING);
    expect((await sidePotStates(r.eventId, r.stageId)).inDispute.has(id), "the Prizes screen is not told why").toBe(true);
    expect(await card(r, "Ann")).toMatchObject({ final: false, inDispute: true, yourCents: 0 });

    await scoreStatus(r, false);
    expect(await ledger(r)).toEqual(takesIt(winner));
    expect((await sidePotStates(r.eventId, r.stageId)).inDispute.size).toBe(0);
    expect((await card(r, "Ann")).final).toBe(true);

    await scoreStatus(r, true);
    await close(r);
    expect(await ledger(r), "the close is the committee's answer").toEqual(takesIt(winner));
  });
});

describe("a card pot with somebody who withdrew", () => {
  it("their stake is in and their card disputed: the pot waits", async () => {
    const r = await aRound("stroke");
    const id = await game(r, "birdies");
    await prisma.sideGameEntry.create({ data: { sideGameId: id, playerId: r.id.Bea, confirmed: true } });
    await cards(r, POTS);
    await prisma.player.update({ where: { id: r.id.Bea }, data: { status: "withdrawn" } });
    await scoreStatus(r, true);
    expect(await ledger(r)).toEqual(NOTHING);
    await scoreStatus(r, false);
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });
});

/**
 * THE TWO BETS ON THE MATCH pay as each bet is decided, and a match in dispute
 * has decided nothing. Ann is 2 up after nine and the back is halved: the match
 * is hers, and of the Nassau's three the front and the overall.
 */
describe("a bet on a match in dispute", () => {
  it.each([
    { kind: "match", cents: 1000 },
    { kind: "nassau", cents: 2000 },
  ])("$kind: nothing until it is settled, then $cents", async ({ kind, cents }) => {
    const r = await aRound("singles matches");
    await prisma.match.delete({ where: { id: r.matches.pop()! } });
    await game(r, kind);
    await scoreStatus(r, true);
    expect(await ledger(r), "paid on a result one side says is wrong").toEqual(NOTHING);
    expect(await card(r, "Ann")).toMatchObject({ final: false, inDispute: true, settledSoFarCents: 0 });
    await scoreStatus(r, false);
    expect(await ledger(r)).toEqual({ ...NOTHING, Ann: cents, Bea: -cents });
    await scoreStatus(r, true);
    await close(r);
    expect(await ledger(r)).toEqual({ ...NOTHING, Ann: cents, Bea: -cents });
  });

  it("the casual round's line says what it is waiting for", async () => {
    const r = await aRound("singles matches");
    await game(r, "match");
    await scoreStatus(r, true);
    const cash = await casualMoney(r.eventId, email("Ann", r.n));
    expect(moneyWaitsFor((await loadEventState(r.eventId))!, cash)).toBe("Who pays whom shows here when the disputed score is settled.");
  });
});

/**
 * T3: WHO A SKINS POT IS STILL WAITING FOR is `roundFieldFor`'s answer, the one
 * every other pot asks. All four are in; only three or two hand in a card.
 */
describe("who a skins pot waits for", () => {
  it("not a player marked out that week, whose stake stays in: Ann takes the $40", async () => {
    const r = await aRound("stroke", { attendanceMode: "opt-out" });
    await skins(r);
    await cards(r, SKINS, ["Ann", "Bea", "Cat"]);
    expect(await ledger(r), "Dot has not said she is out: she may still play").toEqual(NOTHING);
    await prisma.roundAttendance.create({ data: { eventId: r.eventId, stageId: r.stageId, playerId: r.id.Dot, status: "out" } });
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });

  it("not the two in a conceded match nobody started; before it was conceded, yes", async () => {
    const r = await aRound("singles matches");
    await skins(r);
    await cards(r, SKINS, ["Ann", "Bea"]);
    await prisma.match.update({ where: { id: r.matches[1] }, data: { holes: "[]" } });
    expect(await ledger(r), "the second match has not teed off").toEqual(NOTHING);
    await prisma.match.update({ where: { id: r.matches[1] }, data: { forfeitedBy: r.id.Dot } });
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });

  it("the other player in a match one of them kept a card in: their card can still halve the skin", async () => {
    const r = await aRound("singles matches");
    await skins(r);
    await cards(r, SKINS, ["Ann", "Bea", "Cat"]);
    expect(await ledger(r)).toEqual(NOTHING);
    await cards(r, SKINS, ["Dot"]);
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });

  it("only over the holes it is played on: a back-nine pot waits for a player who has turned and not gone on", async () => {
    const r = await aRound("stroke");
    const back = await prisma.skinsPot.create({ data: { eventId: r.eventId, stageId: r.stageId, buyInCents: 1000, net: true, scope: "back" } });
    await prisma.skinsEntry.createMany({ data: NAMES.map((w) => ({ potId: back.id, playerId: r.id[w], confirmed: true })) });
    const turned = netPar("Dot").map((s, i) => (i < 9 ? s : null)) as number[];
    await cards(r, { ...SKINS, Ann: netPar("Ann", 12), Dot: turned });
    expect((await skinsPotFor(r.eventId, r.stageId, true, "back", ""))!.result!.provisional).toBe(true);
  });
});

/**
 * T4: A POT THAT NEEDS EACH PLAYER'S OWN SCORE, on a gross four-ball kept on one
 * card for the side. The first case is the fault: Ann and Bea's side makes the
 * only birdie and no card says whose, so the pot waits for ever and the close
 * gives the stakes back. The rest is the refusal that stops it being staked.
 */
describe("a card pot on a round with one card for the side", () => {
  const sideCards = (r: Round) =>
    prisma.teamScorecard.createMany({
      data: r.teams.map((teamId, t) => ({ eventId: r.eventId, stageId: r.stageId, teamId, playerId: "", strokes: JSON.stringify(t === 0 ? POTS.Ann : PARS) })),
    });

  it("could never be worked out: nothing while open, every stake back when closed", async () => {
    const r = await aRound("four-ball, one card a side");
    await game(r, "birdies");
    await sideCards(r);
    expect((await card(r, "Ann")).final).toBe(false);
    await close(r);
    expect(await ledger(r)).toEqual(NOTHING);
  });

  it("is refused where the stake is typed, and one already staked can be taken off", async () => {
    const r = await aRound("four-ball, one card a side");
    session = { eventId: r.eventId, email: "zz-pots-wait@example.invalid", viewRole: "admin", name: "organizer" };
    const no = { ok: false, error: expect.stringContaining("This Four-Ball round keeps one card for the side") };
    for (const { kind } of CARD_POTS) {
      expect(await saveSideGame(r.stageId, kind, 1000, "", undefined, NOTHING_SEEN), kind).toMatchObject(no);
      expect(await saveSideGame(r.stageId, kind, 0, "", "a pint", NOTHING_SEEN), `${kind} for a pint`).toMatchObject(no);
    }
    expect(await saveSkinsPot(r.stageId, { buyInCents: 1000, net: false, scope: "full", ...NOTHING_SEEN })).toMatchObject(no);
    expect(await prisma.sideGame.count({ where: { stageId: r.stageId } })).toBe(0);
    expect(await prisma.skinsPot.count({ where: { stageId: r.stageId } })).toBe(0);

    // Staked while each player kept a card, and the round set to one card a side afterwards.
    const id = await game(r, "birdies");
    expect((await saveSideGame(r.stageId, "birdies", 0, "", undefined, seenAt(1000))).ok).toBe(true);
    expect((await prisma.sideGame.findUniqueOrThrow({ where: { id } })).buyInCents).toBe(0);

    await prisma.stage.update({ where: { id: r.stageId }, data: { scoreInput: "per-player" } });
    expect((await saveSideGame(r.stageId, "birdies", 1000, "", undefined, seenAt(0))).ok, "CONTROL: each player's own card takes the pot").toBe(true);
    session = null;
  });

  it("a round scored by hand takes one: its players keep their own cards, and the pot waits for all of them", async () => {
    const r = await aRound("scored by hand");
    await skins(r);
    await game(r, "birdies");
    await cards(r, SKINS, ["Ann", "Bea", "Cat"]);
    expect(await ledger(r), "Dot is still to come").toEqual(NOTHING);
    await cards(r, SKINS, ["Dot"]);
    // Gross birdies on the net-par cards: Ann's 3rd is par + 1 - 1, no birdie; nobody has one, so that pot goes back.
    expect(await ledger(r)).toEqual(takesIt("Ann"));
  });
});

/**
 * T7: A DECIDED MATCH IS MONEY WON, whatever pot is still waiting. Ann and Bea
 * have won the four-ball 2 up; low net waits for Bea's and Dot's cards.
 * $10 on each game: Ann is up $10 and has $10 riding, not $20.
 * All in, low net is Dot's: Ann and Bea 10 - 10 = 0, Cat -10 - 10, Dot -10 + 30.
 */
describe("a decided bet on a round held for a card", () => {
  it("the match shows as settled so far, and is no longer counted as a stake", async () => {
    const r = await aRound("four-ball match");
    await game(r, "match");
    await game(r, "low-net");
    await cards(r, POTS, ["Ann", "Cat"]);
    expect(await card(r, "Ann")).toMatchObject({ final: false, inDispute: false, settledSoFarCents: 1000, settledSoFarFrom: ["match"], yourCents: 0, stake: { games: 1, cents: 1000 } });
    expect(await card(r, "Dot")).toMatchObject({ settledSoFarCents: -1000, stake: { games: 1, cents: 1000 } });
    expect(await ledger(r)).toEqual({ Ann: 1000, Bea: 1000, Cat: -1000, Dot: -1000 });

    await cards(r, POTS, ["Bea", "Dot"]);
    expect(await ledger(r)).toEqual({ Ann: 0, Bea: 0, Cat: -2000, Dot: 2000 });
    expect(await card(r, "Dot")).toMatchObject({ final: true, yourCents: 2000, settledSoFarCents: 0, settledSoFarFrom: [], stake: { games: 0, cents: 0 } });
  });

  it("while the match is still out it is a stake and not a result", async () => {
    const r = await aRound("four-ball match");
    await game(r, "match");
    await game(r, "low-net");
    await prisma.match.update({ where: { id: r.matches[0] }, data: { holes: H("AA----------------") } });
    expect(await card(r, "Ann")).toMatchObject({ final: false, settledSoFarCents: 0, stake: { games: 2, cents: 2000 } });
  });

  it("a Nassau on the same held round already showed, and still does: front and overall, $20", async () => {
    const r = await aRound("four-ball match");
    await game(r, "nassau");
    await game(r, "low-net");
    await cards(r, POTS, ["Ann", "Cat"]);
    expect(await card(r, "Ann")).toMatchObject({ final: false, settledSoFarCents: 2000, settledSoFarFrom: ["nassau"], stake: { games: 1, cents: 1000 } });
  });
});

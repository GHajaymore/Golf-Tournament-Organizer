import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * QS4b: A FOUR-BALL'S SIDE GAMES WAIT FOR THE SECOND WAVE (final only, never live).
 *
 * The sister of QS4 (the skins pot). Every other card-settled pot (birdies, low
 * net and the rest) and the round's own card on Money ask `roundFieldFor` who
 * is still to come, and it answered "nobody" for every format with SIDES. In a
 * two-wave four-ball the birdie pot then paid as soon as the morning was in,
 * with the afternoon four still in the clubhouse.
 *
 * Eight invented players, a $10 pot everybody is in unless they say otherwise,
 * par 71, the allowance set to 100% so a handicap is the strokes received.
 * Worked by hand from the rules, not from the code:
 *
 *   cards       Ann birdies the 1st (70). Everybody else is level (71).
 *   handicaps   Dot 4, Eve 10, the rest 0.
 *   net         Ann 70, Dot 67, Eve 61, the rest 71.
 *
 *   BIRDIES     All in: one birdie, the $80 pot is Ann's. Ann +$70, seven at -$10.
 *   LOW NET     Morning only, Dot leads on 67. All in, Eve wins on 61: Eve +$70
 *               and Dot is DOWN $10, so paying the morning names the wrong winner.
 *   CLOSED with the afternoon blank: nobody who did not play owes a stake, so the
 *               pot is the morning's $40. Birdies Ann +$30; low net Dot +$30.
 *
 * THE CLOSE (Golf Product Lead, 24 Dec 2026). A side's stroke-play card is returned when the round is closed, so with
 * nobody left to wait for the money still waits for that, and pays then. "Nobody is waited for" is read off the round's own
 * card: it says it waits for the close only once every card it is owed is in (`waitsForTheClose`). A four-ball MATCH
 * (Team Session, Round Robin) pays as it is decided, open, as it always did.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/side-games-wait-for-the-second-wave-of-a-fourball.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-qs4b-second-wave";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const NAMES = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal"] as const;
type Who = (typeof NAMES)[number];
const HANDICAP: Partial<Record<Who, number>> = { Dot: 4, Eve: 10 };
const LEVEL = JSON.stringify(PARS);
const ANN_CARD = JSON.stringify(PARS.map((p, i) => (i === 0 ? p - 1 : p)));

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { moneyFor, roundMoneyFor } = await import("@/lib/services/expenses");
const { casualMoney, moneyWaitsFor } = await import("@/lib/services/casual-round");
const { loadEventState } = await import("@/lib/services/tournament");

let organizationId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const email = (name: Who, n: number) => `${TAG}.${n}.${name}@example.invalid`.toLowerCase();

let made = 0;

interface Shape {
  format: string;
  kind: "birdies" | "low-net" | "match";
  /** Players a side: the morning is always Ann, Bea, Cat and Dot. */
  size?: number;
  /** Sides drawn for the whole tournament rather than for this round. */
  eventWide?: boolean;
  type?: string;
  scoringBasis?: string;
  scoreInput?: string;
  attendanceMode?: string;
  entryMode?: string;
  /** The event's shape: "match" is a casual round, whose cards nobody signs. */
  shape?: string;
}

async function aRound(o: Shape) {
  const n = ++made;
  const size = o.size ?? 2;
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${n}`,
      status: "live",
      shape: o.shape ?? "single",
      moneyMode: "split",
      attendanceMode: o.attendanceMode ?? "everyone",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: o.type ?? "Stroke Play Round",
      format: o.format,
      holes: 18,
      scoringBasis: o.scoringBasis ?? "net",
      scoreInput: o.scoreInput ?? "",
      handicapAllowance: 100,
    },
  });
  const stageId = stage.id;
  const id = {} as Record<Who, string>;
  for (const [i, name] of NAMES.entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${name}`, email: email(name, n), seed: i + 1, status: "confirmed", handicap: HANDICAP[name] ?? 0 },
    });
    id[name] = p.id;
  }
  const teams: string[] = [];
  for (let t = 0; t * size < NAMES.length; t += 1) {
    const team = await prisma.team.create({
      data: { eventId, stageId: o.eventWide ? null : stageId, name: `${TAG} side ${t + 1}`, seed: t + 1 },
    });
    await prisma.teamMember.createMany({
      data: NAMES.slice(t * size, (t + 1) * size).map((name, position) => ({ teamId: team.id, playerId: id[name], position })),
    });
    teams.push(team.id);
  }
  const game = await prisma.sideGame.create({
    data: { eventId, stageId, kind: o.kind, buyInCents: 1000, entryMode: o.entryMode ?? "opt-out" },
  });
  return { n, eventId, stageId, id, teams, size, gameId: game.id };
}
type Round = Awaited<ReturnType<typeof aRound>>;

const MORNING: Who[] = ["Ann", "Bea", "Cat", "Dot"];
const AFTERNOON: Who[] = ["Eve", "Fay", "Gus", "Hal"];

/** One card PER PLAYER, as the entry screen files a four-ball, a best ball and a shamble. */
async function cardsFor(r: Round, who: Who[]) {
  await prisma.teamScorecard.createMany({
    data: who.map((name) => ({
      eventId: r.eventId,
      stageId: r.stageId,
      teamId: r.teams[Math.floor(NAMES.indexOf(name) / r.size)],
      playerId: r.id[name],
      strokes: name === "Ann" ? ANN_CARD : LEVEL,
    })),
  });
}
const close = (r: Round) => prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: new Date() } });

/** What the ledger says each of the eight is up or down in side games, in cents. */
async function ledger(r: Round): Promise<Record<Who, number>> {
  const out = {} as Record<Who, number>;
  for (const name of NAMES) out[name] = (await moneyFor(r.eventId, email(name, r.n))).gamesCents;
  return out;
}
const sum = (l: Record<Who, number>) => Object.values(l).reduce((a, n) => a + n, 0);
const NOTHING: Record<Who, number> = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0, Hal: 0 };
/** `winner` takes the lot off everybody in `pot`, at $10 each; nobody else is touched. */
const takesIt = (winner: Who, pot: readonly Who[]): Record<Who, number> => {
  const out = { ...NOTHING };
  for (const w of pot) out[w] = w === winner ? 1000 * (pot.length - 1) : -1000;
  return out;
};

/** The round's own card on a player's Money screen. */
const roundCardOf = async (r: Round, name: Who) =>
  (await roundMoneyFor(r.eventId, email(name, r.n))).rounds.find((x) => x.stageId === r.stageId)!;

/** Open, nobody left to wait for: the round waits for the close alone, and nobody is shown an amount. Then it is closed. */
async function onlyTheCloseIsWaitedFor(r: Round) {
  expect(await ledger(r), "paid on cards a partner can still correct").toEqual(NOTHING);
  expect(await roundCardOf(r, "Ann"), "the round waits for somebody, not for the close").toMatchObject({ final: false, waitsForTheClose: true, standing: [] });
  await close(r);
}
/** Open, and a card the round is owed is still to come: it is not the close the round waits for. */
const somebodyIsWaitedFor = async (r: Round) => expect((await roundCardOf(r, "Ann")).waitsForTheClose, "a card is still to come").toBe(false);

const FORMATS: { label: string; shape: Pick<Shape, "format" | "size" | "eventWide"> }[] = [
  { label: "Four-Ball", shape: { format: "Four-Ball" } },
  { label: "Best Ball in fours", shape: { format: "Best Ball", size: 4 } },
  { label: "Shamble, sides drawn once for the tournament", shape: { format: "Shamble", eventWide: true } },
];
const GAMES = [
  { kind: "birdies" as const, allIn: "Ann" as Who, morningOnly: "Ann" as Who },
  { kind: "low-net" as const, allIn: "Eve" as Who, morningOnly: "Dot" as Who },
];

describe.each(FORMATS)("$label in two waves", ({ shape }) => {
  describe.each(GAMES)("the field's $kind pot", ({ kind, allIn, morningOnly }) => {
    it("(a) morning in, afternoon not started: pays nobody, and the round's card is not final", async () => {
      const r = await aRound({ ...shape, kind });
      await cardsFor(r, MORNING);
      expect(await ledger(r), "four players can still change who wins").toEqual(NOTHING);
      expect((await moneyFor(r.eventId, email("Ann", r.n))).transfers).toEqual([]);
      const card = await roundCardOf(r, "Ann");
      expect(card.final, "the round's card reads final with half the field in the clubhouse").toBe(false);
      expect(card.standing).toEqual([]);
      expect(card.yourCents).toBe(0);
    });

    it("(b) every card in: waits for the close, then pays the winner, and the ledger sums to nought", async () => {
      const r = await aRound({ ...shape, kind });
      await cardsFor(r, MORNING);
      await somebodyIsWaitedFor(r);
      await cardsFor(r, AFTERNOON);
      await onlyTheCloseIsWaitedFor(r);
      const l = await ledger(r);
      expect(l).toEqual(takesIt(allIn, NAMES));
      expect(sum(l)).toBe(0);
      const card = await roundCardOf(r, allIn);
      expect(card.final).toBe(true);
      expect(card.yourCents).toBe(7000);
      expect(card.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
    });

    it("(d) the round closed with the afternoon blank: pays among those who played", async () => {
      const r = await aRound({ ...shape, kind });
      await cardsFor(r, MORNING);
      await close(r);
      const l = await ledger(r);
      expect(l).toEqual(takesIt(morningOnly, MORNING));
      expect(sum(l)).toBe(0);
      expect((await roundCardOf(r, morningOnly)).final).toBe(true);
    });
  });
});

describe("(c) one card for the side: the partners never hold a card, so only the close is waited for", () => {
  // Filed under the side's first name, which is not how the app stores it (the
  // control after this one is). It is the shape that reaches the hold: four
  // complete cards, and four partners who will never have one.
  it.each([
    { label: "Foursomes", shape: { format: "Foursomes" } },
    { label: "a gross Four-Ball the committee set to one card for the side", shape: { format: "Four-Ball", scoringBasis: "gross", scoreInput: "side-only" } },
  ])("$label, four cards filed under a player (a shape the app never stores): the pot pays once the round is closed", async ({ shape }) => {
    const r = await aRound({ ...shape, kind: "birdies" });
    await cardsFor(r, ["Ann", "Cat", "Eve", "Gus"]);
    await onlyTheCloseIsWaitedFor(r);
    expect(await ledger(r)).toEqual(takesIt("Ann", ["Ann", "Cat", "Eve", "Gus"]));
    expect((await roundCardOf(r, "Ann")).final).toBe(true);
  });

  it("Foursomes as the app files it, no player's name on the card: nobody's birdie, so nobody pays", async () => {
    const r = await aRound({ format: "Foursomes", kind: "birdies" });
    await prisma.teamScorecard.createMany({
      data: r.teams.map((teamId, t) => ({ eventId: r.eventId, stageId: r.stageId, teamId, playerId: "", strokes: t === 0 ? ANN_CARD : LEVEL })),
    });
    expect(await ledger(r)).toEqual(NOTHING);
    await close(r);
    expect(await ledger(r)).toEqual(NOTHING);
  });
});

/** Ann's birdie wins the 1st, the rest are halved: 1 up, and over, whoever's two cards are in. */
const WON_ON_THE_FIRST = ["A", ...Array(17).fill("H")];

describe("who is not waited for", () => {
  it("a player outside the pot: on a casual round, the morning's own opt-in pot settles on the morning", async () => {
    // Casual, so the only question is who the pot waits for: on a signed round it waits for the close too.
    const r = await aRound({ format: "Four-Ball", kind: "birdies", entryMode: "opt-in", shape: "match" });
    await prisma.sideGameEntry.createMany({ data: MORNING.map((w) => ({ sideGameId: r.gameId, playerId: r.id[w], confirmed: true })) });
    await cardsFor(r, MORNING);
    // Nobody in the afternoon is in it, so nobody there can change it.
    expect(await ledger(r)).toEqual(takesIt("Ann", MORNING));
  });

  it("a partner who has withdrawn", async () => {
    const r = await aRound({ format: "Four-Ball", kind: "birdies" });
    await cardsFor(r, NAMES.filter((w) => w !== "Hal"));
    expect(await ledger(r), "Hal is still to come").toEqual(NOTHING);
    await somebodyIsWaitedFor(r);
    await prisma.player.update({ where: { id: r.id.Hal }, data: { status: "withdrawn" } });
    await onlyTheCloseIsWaitedFor(r);
    expect(await ledger(r)).toEqual(takesIt("Ann", NAMES.filter((w) => w !== "Hal")));
    expect((await roundCardOf(r, "Ann")).final).toBe(true);
  });

  it("a confirmed player on no side of the round", async () => {
    const r = await aRound({ format: "Four-Ball", kind: "birdies" });
    await prisma.teamMember.deleteMany({ where: { playerId: r.id.Hal } });
    await cardsFor(r, NAMES.filter((w) => w !== "Hal"));
    await onlyTheCloseIsWaitedFor(r);
    expect(await ledger(r)).toEqual(takesIt("Ann", NAMES.filter((w) => w !== "Hal")));
  });

  it("a partner marked out that week, but a drawn player who has said nothing IS waited for", async () => {
    // Captains send the pairs in: nobody answers in the app, and silence reads as out.
    const r = await aRound({ format: "Four-Ball", kind: "birdies", attendanceMode: "captains" });
    await cardsFor(r, NAMES.filter((w) => w !== "Hal"));
    expect(await ledger(r), "Hal's captain put him on a side and he has not teed off").toEqual(NOTHING);
    await somebodyIsWaitedFor(r);
    await prisma.roundAttendance.create({ data: { eventId: r.eventId, stageId: r.stageId, playerId: r.id.Hal, status: "out" } });
    await onlyTheCloseIsWaitedFor(r);
    expect(await ledger(r)).toEqual(takesIt("Ann", NAMES.filter((w) => w !== "Hal")));
  });

  it("a conceded four-ball match nobody started: the pot pays the morning", async () => {
    const r = await aRound({ format: "Four-Ball", kind: "birdies", type: "Team Session" });
    await aMatch(r, 0, 1, WON_ON_THE_FIRST);
    const second = await aMatch(r, 2, 3);
    await cardsFor(r, MORNING);
    expect(await ledger(r), "the second match is not over").toEqual(NOTHING);
    await prisma.match.update({ where: { id: second.id }, data: { forfeitedBy: r.teams[3] } });
    expect(await ledger(r)).toEqual(takesIt("Ann", MORNING));
  });

  it("a match conceded after Eve has a card and Gus has none: nobody in it owes one", async () => {
    const r = await aRound({ format: "Four-Ball", kind: "birdies", type: "Team Session" });
    await aMatch(r, 0, 1, WON_ON_THE_FIRST);
    const second = await aMatch(r, 2, 3);
    await cardsFor(r, [...MORNING, "Eve"]);
    expect(await ledger(r), "the second match is not over").toEqual(NOTHING);
    await prisma.match.update({ where: { id: second.id }, data: { forfeitedBy: r.teams[3] } });
    // Five cards, so a $50 pot. Fay, Gus and Hal did not play and owe nothing.
    const l = await ledger(r);
    expect(l).toEqual(takesIt("Ann", [...MORNING, "Eve"]));
    expect(sum(l)).toBe(0);
    expect((await roundCardOf(r, "Ann")).final).toBe(true);
  });
});

async function aMatch(r: Round, a: number, b: number, holes: string[] = []) {
  const group = await prisma.group.create({ data: { eventId: r.eventId, name: `${TAG} flight`, position: 0 } });
  return prisma.match.create({
    data: {
      eventId: r.eventId, stageId: r.stageId, groupId: group.id, round: 1,
      playerAId: "", playerBId: "", teamAId: r.teams[a], teamBId: r.teams[b], holes: JSON.stringify(holes),
    },
  });
}

/** The casual round's money, and the line it shows while nobody is told who pays whom. */
async function casualMoneyOf(r: Round, name: Who) {
  const cash = await casualMoney(r.eventId, email(name, r.n));
  const state = (await loadEventState(r.eventId))!;
  return { ...cash, waits: moneyWaitsFor(state, cash) };
}
const WAITS_FOR_CARDS = "Who pays whom shows here when every card is in.";

/**
 * A CASUAL FOUR-BALL: one match, four in the field, each with a card of their own.
 * One ball from each side ends the match, so with Ann's and Cat's cards in it is
 * over while Bea and Dot can still change the pot (PE review of #1749).
 * Net: Ann 70, Cat 71, Dot 67, Bea 71. Right: nothing yet, then Dot +$30.
 */
describe("a four-ball match, one card a side in", () => {
  const casual = async (kind: Shape["kind"]) => {
    const r = await aRound({ format: "Four-Ball", kind, type: "Round Robin" });
    await prisma.player.deleteMany({ where: { id: { in: AFTERNOON.map((w) => r.id[w]) } } });
    await prisma.team.deleteMany({ where: { id: { in: r.teams.slice(2) } } });
    await aMatch(r, 0, 1, WON_ON_THE_FIRST);
    return r;
  };

  it("the match is over and the low-net pot still waits for the partners", async () => {
    const r = await casual("low-net");
    await cardsFor(r, ["Ann", "Cat"]);
    expect(await ledger(r), "Dot's card takes it off Ann").toEqual(NOTHING);
    expect((await moneyFor(r.eventId, email("Ann", r.n))).transfers).toEqual([]);
    const held = await roundCardOf(r, "Ann");
    expect(held.final, "the round's card reads final over a held pot").toBe(false);
    expect(held.standing).toEqual([]);
    // Under a match that is over, the line says what the pot waits for: the cards.
    const waiting = await casualMoneyOf(r, "Ann");
    expect(waiting.final).toBe(false);
    expect(waiting.cardsOwed).toBe(true);
    expect(waiting.waits).toBe(WAITS_FOR_CARDS);

    await cardsFor(r, ["Bea", "Dot"]);
    const done = await casualMoneyOf(r, "Ann");
    expect(done.final).toBe(true);
    expect(done.cardsOwed).toBe(false);
    const l = await ledger(r);
    expect(l).toEqual(takesIt("Dot", MORNING));
    expect(sum(l)).toBe(0);
    const paid = await roundCardOf(r, "Dot");
    expect(paid.final).toBe(true);
    expect(paid.yourCents).toBe(3000);
  });

  it("closing the round releases it, among the two who returned a card", async () => {
    const r = await casual("low-net");
    await cardsFor(r, ["Ann", "Cat"]);
    await close(r);
    expect(await ledger(r)).toEqual(takesIt("Ann", ["Ann", "Cat"]));
    expect((await roundCardOf(r, "Ann")).final).toBe(true);
  });

  it("a match kept with no cards at all owes none: the round's card is still final", async () => {
    const r = await casual("low-net");
    expect((await roundCardOf(r, "Ann")).final).toBe(true);
  });

  it("with only the match itself to play for, the partners' cards change nothing: final", async () => {
    const r = await casual("match");
    await cardsFor(r, ["Ann", "Cat"]);
    // Ann and Bea win the match: a stake each from Cat and Dot.
    expect(await ledger(r)).toEqual({ ...NOTHING, Ann: 1000, Bea: 1000, Cat: -1000, Dot: -1000 });
    const card = await roundCardOf(r, "Ann");
    expect(card.final, "a settled match is withheld for a card that cannot change it").toBe(true);
    expect(card.yourCents).toBe(1000);
    expect((await casualMoneyOf(r, "Ann")).cardsOwed, "no pot waits for a card").toBe(false);
  });

  it("every Nassau bet decided and a low-net pot still waiting: the line asks for the cards, not the bets", async () => {
    const r = await casual("low-net");
    await prisma.sideGame.create({ data: { eventId: r.eventId, stageId: r.stageId, kind: "nassau", buyInCents: 1000 } });
    await cardsFor(r, ["Ann", "Cat"]);
    const waiting = await casualMoneyOf(r, "Ann");
    expect(waiting.nassau).toBe(true);
    expect(waiting.final).toBe(false);
    expect(waiting.waits).toBe(WAITS_FOR_CARDS);
  });

  it("while the match is still being played it waits for the match, not the cards", async () => {
    const r = await casual("low-net");
    await prisma.match.updateMany({ where: { stageId: r.stageId }, data: { holes: JSON.stringify(["A", ...Array(17).fill(null)]) } });
    const live = await casualMoneyOf(r, "Ann");
    expect(live.final).toBe(false);
    expect(live.cardsOwed).toBe(false);
    expect(live.waits).not.toBe(WAITS_FOR_CARDS);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A SKINS POT THAT READS FINAL IS THE POT THE CLOSE PAYS (11 Dec 2026).
 *
 * A pot is final when nothing can still change it: the committee closed the round, or every entrant has recorded every
 * hole and every counting card is returned (22 Dec, D19-MONEY-RETURNED; casual rounds need no return). A Stableford
 * pick-up is recorded, so a round full of returned cards is final before anybody closes it; but a pick-up is
 * no score for a skin, and the open round read a hole with ONE player who holed out as "still being played" and skipped
 * it. The pot was shown final without that skin, and closing the round moved the money.
 *
 * The rule (Golf Pro, 6 Dec 2026): the skin goes to the low score among the players who HOLE OUT, a lone one included,
 * with the carry; a tie carries; a hole nobody holed out carries.
 *
 * `skinsPotFor` itself, on a stand-in database (it runs without A063 in a real one). Every figure is worked by hand
 * beside its cell, and every final cell is asked twice, open and closed. Real rows: `a-skins-pick-up-settles.audit.test.ts`.
 */

const WHO = ["ann", "bea", "cat", "dot"] as const;
type Who = (typeof WHO)[number];
type Card = (number | null)[];
/** Par 71; stroke index in order, so hole 1 is stroke index 1. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = PARS.map((_, i) => i + 1);

const fake = vi.hoisted(() => {
  const db = {
    stage: {} as Record<string, unknown>,
    event: {} as Record<string, unknown>,
    pot: {} as Record<string, unknown>,
    players: [] as { id: string; status: string }[],
    cards: [] as Record<string, unknown>[],
    teamCards: [] as Record<string, unknown>[],
  };
  const none = async () => [];
  const prisma = {
    stage: { findUnique: async () => db.stage, findFirst: async () => db.stage },
    event: { findUnique: async () => db.event },
    skinsPot: { findUnique: async () => db.pot, findFirst: async () => db.pot },
    player: {
      findMany: async (a: { where: { status?: string } }) => db.players.filter((p) => !a.where.status || p.status === a.where.status),
    },
    scorecard: { findMany: async () => db.cards },
    teamScorecard: { findMany: async () => db.teamCards },
    matchScorecard: { findMany: none },
    match: { findMany: none },
    team: { findMany: none },
    tee: { findMany: none },
    group: { findMany: none },
    roundHandicap: { findMany: none },
    course: { findUnique: async () => null },
  };
  return { db, prisma };
});
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
// What `roundFieldFor` reads of the loaded event, for a round that is nobody's matches and no cut's: it is counted in its
// confirmed players, unless one card is kept for the side. Who it waits for on real rows: `pots-wait-for-a-dispute.audit.test.ts`.
vi.mock("@/lib/services/tournament", async (real) => ({
  ...(await real<object>()),
  loadEventState: async () => {
    const confirmed = fake.db.players.filter((p) => p.status === "confirmed");
    return {
      event: fake.db.event, stages: [fake.db.stage], matches: [], confirmed, cutMade: () => false, cutField: () => null,
      roundFieldSize: () => (fake.db.stage.format === "Foursomes" ? null : confirmed.length),
    };
  },
}));

const { skinsPotFor } = await import("@/lib/services/skins-pot");

/** Par on every hole, then the given holes (by number) changed. `over` is a player's usual score over par. */
const round = (change: Record<number, number | null> = {}, over = 0): Card => PARS.map((p, i) => (i + 1 in change ? change[i + 1] : p + over));

beforeEach(() => {
  fake.db.stage = {
    id: "s", eventId: "e", holes: 18, teeSheet: "", courseId: null, teeId: null, nine: "full", format: "Stableford", type: "Stroke Play Round",
    scoreInput: "", handicapAllowance: 100, scoringBasis: "net", closedAt: null, countBest: null, bestBallAtChange: null,
  };
  fake.db.event = { id: "e", status: "live", courseId: null, defaultTeeId: null, teePolicy: "own", course: "Home", customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI) };
  fake.db.teamCards = [];
  field({});
});

/** Who is in the pot, off what handicap, and who has withdrawn since paying. */
function field(more: { handicaps?: Partial<Record<Who, number>>; withdrawn?: Who[]; who?: readonly Who[]; stakeCents?: number; net?: boolean; scope?: string }) {
  const who = more.who ?? WHO;
  fake.db.players = who.map((w, i) => ({
    id: w, name: `zz ${w}`, status: more.withdrawn?.includes(w) ? "withdrawn" : "confirmed", handicap: more.handicaps?.[w] ?? 0, handicapType: "18",
    teeId: null, gender: "", groupId: null, seed: i + 1,
  }));
  fake.db.pot = {
    id: "pot", stageId: "s", buyInCents: more.stakeCents ?? 1000, stakeNote: "", net: more.net ?? false, scope: more.scope ?? "full", groupKey: "",
    entrants: who.map((w) => ({ playerId: w, confirmed: true })),
  };
}
/**
 * The cards are RETURNED (signed) unless a cell says "entered": since 22 Dec an open round's pot also waits for every
 * counting card to be returned (`cardHoldsTheMoney`, Golf Product Lead, D19-MONEY-RETURNED), and "open pays what the
 * close pays" is kept once they are. So a cell here asks about the holes, and the returned rule has its own cell below.
 */
function cards(by: Partial<Record<Who, Card>>, marks: Partial<Record<Who, (boolean | null)[]>> = {}, status: "certified" | "entered" = "certified") {
  fake.db.cards = Object.entries(by).map(([playerId, strokes]) => ({
    playerId, stageId: "s", strokes: JSON.stringify(strokes), status, pickUpMarks: marks[playerId as Who] ? JSON.stringify(marks[playerId as Who]) : null,
  }));
}

async function pot(closed: boolean) {
  fake.db.stage.closedAt = closed ? new Date("2026-06-06T18:00:00Z") : null;
  const p = fake.db.pot as { net: boolean; scope: "full" | "front" | "back" };
  const view = (await skinsPotFor("e", "s", p.net, p.scope, ""))!;
  const result = view.result!;
  return {
    provisional: result.provisional,
    cents: result.shares.map((s) => s.netCents),
    paying: view.transfers.length > 0,
    winner: (hole: number) => view.holes.find((h) => h.hole === hole)?.playerId ?? null,
  };
}
/** The pot open with every hole answered, and the same pot once the round is closed: both final, both this money. */
async function finalAndTheClose(cents: number[]) {
  for (const closed of [false, true]) {
    const p = await pot(closed);
    expect([p.provisional, p.cents], closed ? "closed" : "open, every card full").toEqual([false, cents]);
  }
}

describe("every card full on an open Stableford round", () => {
  it("a hole one player holed out is hers now, not at the close", async () => {
    // $10 each, gross. Hole 1, par 4: Ann holes 7, the others pick up (6): Ann. Hole 2, par 5: Bea 4, the rest 5: Bea.
    // Two skins won, $40 / 2 = $20 each. It used to read Bea +$30 until the close, then Bea +$10.
    cards({ ann: round({ 1: 7 }), bea: round({ 1: 6, 2: 4 }), cat: round({ 1: 6 }), dot: round({ 1: 6 }) });
    await finalAndTheClose([1000, 1000, -1000, -1000]);
    expect((await pot(false)).winner(1)).toBe("ann");
  });

  it("a hole nobody holed out carries to the lone finisher of the next", async () => {
    // $15 each, $60. Hole 1: all four pick up (6), so it carries. Hole 2, par 5: Bea holes 8, the others pick up (7): Bea, two
    // skins. Hole 3, par 3: Cat 2, one skin. $60 / 3 = $20 a skin: Bea $40, Cat $20. It used to read Cat the lot, +$45.
    field({ stakeCents: 1500 });
    cards({ ann: round({ 1: 6, 2: 7 }), bea: round({ 1: 6, 2: 8 }), cat: round({ 1: 6, 2: 7, 3: 2 }), dot: round({ 1: 6, 2: 7 }) });
    await finalAndTheClose([-1500, 2500, 500, -1500]);
  });

  it("net: the strokes received move the pick-up figure, and the lone finisher still wins", async () => {
    // Bea and Cat off 18, a stroke a hole. Hole 1: Bea holes 8 (net 7); Cat picks up (4 + 2 + 1 = 7), Ann and Dot too (6).
    // Hole 2: Ann 4, the rest net 5. Elsewhere all level net par. One skin each: +$10, +$10.
    field({ net: true, handicaps: { bea: 18, cat: 18 } });
    cards({ ann: round({ 1: 6, 2: 4 }), bea: round({ 1: 8 }, 1), cat: round({ 1: 7 }, 1), dot: round({ 1: 6 }) });
    await finalAndTheClose([1000, 1000, -1000, -1000]);
  });

  it("a 6 that was HOLED beats three sixes that were picked up (A063)", async () => {
    // Hole 1 reads 6 on all four cards; Ann said she holed hers. Hole 2 is Bea's 4. One skin each.
    const said = (m: boolean) => [m, ...new Array(17).fill(false)];
    cards(
      { ann: round({ 1: 6 }), bea: round({ 1: 6, 2: 4 }), cat: round({ 1: 6 }), dot: round({ 1: 6 }) },
      { ann: said(false), bea: said(true), cat: said(true), dot: said(true) },
    );
    await finalAndTheClose([1000, 1000, -1000, -1000]);
  });

  it("a front-nine pot is answered when its nine is, with the back nine still to play; the pot on all eighteen is not", async () => {
    const back = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 10, null]));
    cards({ ann: round({ 1: 7, ...back }), bea: round({ 1: 6, 2: 4, ...back }), cat: round({ 1: 6, ...back }), dot: round({ 1: 6, ...back }) });
    expect(await pot(false)).toMatchObject({ provisional: true, paying: false });
    field({ scope: "front" });
    await finalAndTheClose([1000, 1000, -1000, -1000]);
  });

  it("somebody who paid and withdrew before playing has nothing to answer: the one who played wins now, as at the close", async () => {
    // Two in, $20. Ann's is the only card, so every hole is hers and she takes it: +$10. It used to read stakes back until the close.
    field({ who: ["ann", "bea"], withdrawn: ["bea"] });
    cards({ ann: round() });
    await finalAndTheClose([1000, -1000]);
  });
});

describe("a round still missing something keeps the answer it had", () => {
  it("one blank hole on one card: provisional, nobody asked to pay, and the lone finisher's hole not yet hers", async () => {
    cards({ ann: round({ 1: 7 }), bea: round({ 1: 6, 2: 4 }), cat: round({ 1: 6 }), dot: round({ 1: 6, 18: null }) });
    const open = await pot(false);
    expect(open).toMatchObject({ provisional: true, paying: false });
    expect([open.winner(1), open.winner(2)]).toEqual([null, "bea"]);
  });

  it("three full cards and one player not started: the same", async () => {
    cards({ ann: round({ 1: 7 }), bea: round({ 1: 6, 2: 4 }), cat: round({ 1: 6 }) });
    const open = await pot(false);
    expect(open).toMatchObject({ provisional: true, paying: false });
    expect([open.winner(1), open.winner(2)]).toEqual([null, "bea"]);
  });

  it("every card full but only written down, not returned: provisional and nobody paid until they are, or the round is closed", async () => {
    // The first Stableford cell's cards, left `entered`. Closed, the pot pays what those cards pay open once returned.
    cards({ ann: round({ 1: 7 }), bea: round({ 1: 6, 2: 4 }), cat: round({ 1: 6 }), dot: round({ 1: 6 }) }, {}, "entered");
    expect(await pot(false)).toMatchObject({ provisional: true, paying: false });
    const closed = await pot(true);
    expect([closed.provisional, closed.cents]).toEqual([false, [1000, 1000, -1000, -1000]]);
  });

  it("a shared ball with one side's card in: the others have answered nothing, so no hole is won yet", async () => {
    // Foursomes keeps one card a side and waits for no partner's, so this pot reads final with one card in (as it did):
    // every hole must stay nobody's, each stake back, or the first side in would be shown the whole pot. A CASUAL round:
    // on a signed one a side's card also waits for the close (24 Dec 2026, its own cells below), which would hide this.
    fake.db.event.shape = "match";
    fake.db.stage.format = "Foursomes";
    fake.db.stage.scoringBasis = "gross";
    cards({});
    fake.db.teamCards = [{ playerId: "ann", stageId: "s", strokes: JSON.stringify(round()) }];
    const open = await pot(false);
    expect([open.cents, open.paying]).toEqual([[0, 0, 0, 0], false]);
  });
});

/**
 * A SIDE'S STROKE-PLAY CARD IS RETURNED BY THE CLOSE (Golf Product Lead, 24 Dec 2026). Four-ball, best ball and shamble keep
 * a card a player and the app stores no signature for one, so a pot on them is final when the round is closed, and never
 * because every hole is in. $10 each, $40, gross: hole 1 is Ann's 3 and the rest are ties, so the one skin is hers, +$30.
 */
describe("a pot on a side's stroke-play cards", () => {
  const sides = (by: Partial<Record<Who, Card>>) => {
    cards({});
    fake.db.stage.scoringBasis = "gross";
    fake.db.teamCards = Object.entries(by).map(([playerId, strokes]) => ({
      playerId, stageId: "s", teamId: playerId === "ann" || playerId === "bea" ? "one" : "two", matchId: "", strokes: JSON.stringify(strokes),
    }));
  };
  const flags = async (closed: boolean) => {
    fake.db.stage.closedAt = closed ? new Date("2026-06-06T18:00:00Z") : null;
    const view = (await skinsPotFor("e", "s", false, "full", ""))!;
    return { cardsNotReturned: view.cardsNotReturned, finalAtTheClose: view.finalAtTheClose };
  };

  for (const format of ["Four-Ball", "Best Ball", "Shamble"]) {
    it(`${format}, every hole in and the round open: provisional, nobody's amount, final at the close; closed, it pays`, async () => {
      fake.db.stage.format = format;
      sides({ ann: round({ 1: 3 }), bea: round(), cat: round(), dot: round() });
      expect(await pot(false)).toMatchObject({ provisional: true, cents: [], paying: false });
      expect(await flags(false)).toEqual({ cardsNotReturned: false, finalAtTheClose: true });
      const closed = await pot(true);
      expect([closed.provisional, closed.cents, closed.paying]).toEqual([false, [3000, -1000, -1000, -1000], true]);
      expect(await flags(true)).toEqual({ cardsNotReturned: false, finalAtTheClose: false });
    });
  }

  it("a hole really blank keeps its own words: it is not waiting for the close alone", async () => {
    fake.db.stage.format = "Four-Ball";
    sides({ ann: round({ 1: 3 }), bea: round({ 5: null }), cat: round(), dot: round() });
    expect(await pot(false)).toMatchObject({ provisional: true, paying: false });
    expect(await flags(false)).toEqual({ cardsNotReturned: false, finalAtTheClose: false });
  });

  it("the tournament completed with the round never closed: it pays", async () => {
    fake.db.stage.format = "Four-Ball";
    fake.db.event.status = "completed";
    sides({ ann: round({ 1: 3 }), bea: round(), cat: round(), dot: round() });
    expect(await pot(false)).toMatchObject({ provisional: false, cents: [3000, -1000, -1000, -1000] });
  });

  it("a casual round: nobody signs a card there, so every hole in pays now", async () => {
    fake.db.stage.format = "Four-Ball";
    fake.db.event.shape = "match";
    sides({ ann: round({ 1: 3 }), bea: round(), cat: round(), dot: round() });
    expect(await pot(false)).toMatchObject({ provisional: false, cents: [3000, -1000, -1000, -1000] });
    expect(await flags(false)).toEqual({ cardsNotReturned: false, finalAtTheClose: false });
  });

  it("a single player's written card on the same round of golf keeps ITS words, never the close's", async () => {
    fake.db.stage.format = "Individual Stroke Play";
    fake.db.stage.scoringBasis = "gross";
    cards({ ann: round({ 1: 3 }), bea: round(), cat: round(), dot: round() }, {}, "entered");
    expect(await flags(false)).toEqual({ cardsNotReturned: true, finalAtTheClose: false });
  });
});

describe("a medal, where nobody picks up", () => {
  it("every card full settles open exactly as closed: Ann's 3 on the first, the low score of two on the second", async () => {
    // Hole 1: Ann 3. Hole 2: Bea 4. A 6 on hole 5 is a score here, so hole 5 (level but for Dot's 6) is three tied at par and carries.
    fake.db.stage.format = "Individual Stroke Play";
    fake.db.stage.scoringBasis = "gross";
    cards({ ann: round({ 1: 3 }), bea: round({ 2: 4 }), cat: round(), dot: round({ 5: 6 }) });
    await finalAndTheClose([1000, 1000, -1000, -1000]);
  });
});

describe("every way four players can each make par, pick up or hole a 7 on the first", () => {
  it("open with every card full, and closed, the skins are the ones worked from who holed out", async () => {
    // $15 each, $60, three skins always won, so $20 a skin. Hole 2 is Bea's (4 on a par 5), hole 3 Cat's (2 on a par 3).
    // Hole 1 goes to the one lowest score holed out; with none, or a tie, it carries to Bea.
    field({ stakeCents: 1500 });
    const first = { par: 4, "picked up": 6, seven: 7 } as const;
    const kinds = Object.keys(first) as (keyof typeof first)[];
    let walked = 0;
    for (const a of kinds) for (const b of kinds) for (const c of kinds) for (const d of kinds) {
      const did: Record<Who, keyof typeof first> = { ann: a, bea: b, cat: c, dot: d };
      const low = WHO.filter((w) => did[w] === "par");
      const best = low.length > 0 ? low : WHO.filter((w) => did[w] === "seven");
      const skins: Record<Who, number> = { ann: 0, bea: 1, cat: 1, dot: 0 };
      skins[best.length === 1 ? best[0] : "bea"] += 1;
      cards({ ann: round({ 1: first[a] }), bea: round({ 1: first[b], 2: 4 }), cat: round({ 1: first[c], 3: 2 }), dot: round({ 1: first[d] }) });
      for (const closed of [false, true]) {
        const p = await pot(closed);
        expect([p.provisional, p.cents], `${WHO.map((w) => did[w]).join(", ")}; closed ${closed}`).toEqual([false, WHO.map((w) => skins[w] * 2000 - 1500)]);
      }
      walked += 1;
    }
    expect(walked).toBe(81);
  });
});

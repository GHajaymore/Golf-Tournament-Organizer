import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { loadEventState, matchSettled, standingRows } from "@/lib/services/tournament";
import { roundMoneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";

/**
 * "Complete" means two different things, and merging them costs a club money.
 *
 * A match won 5&4 is a FINISHED MATCH — it settles the bracket, the standings,
 * the round and the payouts. Its CARD is incomplete: the match ended on the 14th
 * (Rule 3.2a(3)) and four holes were never played, and that decides one thing only, whether
 * the player is ranked on a stroke board.
 *
 * The concrete hazard `docs/scoring-input-model.md` was written to prevent:
 * once match play carries gross cards it becomes natural for something to ask
 * "does this card have eighteen holes?" before treating a round as done. A 5&4
 * match would then never complete, the round would never close, and its pots
 * would never pay out. This drives the real loader and the real money service
 * against real rows, because that is the only place the two questions can be
 * observed answering differently about the same match.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-MATCH-CARDS";

let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Par 72, stroke index 1..18, so a card can be priced at all. */
const newEvent = (name: string) => ({
  organizationId: orgId,
  name: `${TAG} ${name}`,
  dates: "",
  course: "Home",
  city: "",
  address: "",
  regDeadline: "",
  shareToken: `${TAG}-${name}-${Date.now()}`,
  // Match play, which is the whole point: this board used to be a column of
  // zeros because nothing joined MatchScorecard to a player.
  format: "match",
  customPars: JSON.stringify(new Array(18).fill(4)),
  customYards: JSON.stringify(new Array(18).fill(400)),
  customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
});

/**
 * Halved over the full eighteen — a finished match with a complete card.
 * Both players round in fours.
 */
const HALVED = {
  holes: JSON.stringify(new Array(18).fill("H")),
  a: JSON.stringify(new Array(18).fill(4)),
  b: JSON.stringify(new Array(18).fill(4)),
};

/**
 * A wins the first five, the next nine are halved, and the match ends on the
 * 14th: five up with four to play (Rule 3.2a(3)). The last four holes have no
 * score because they were never played, and nothing may invent one for them.
 */
const FIVE_AND_FOUR = {
  holes: JSON.stringify([
    ...new Array(5).fill("A"),
    ...new Array(9).fill("H"),
    ...new Array(4).fill(null),
  ]),
  a: JSON.stringify([...new Array(14).fill(4), null, null, null, null]),
  b: JSON.stringify([...new Array(5).fill(5), ...new Array(9).fill(4), null, null, null, null]),
};

/**
 * A four-player flight, every match played, one of them closed out early.
 *
 * A Round Robin stage holds the WHOLE round robin, so each player has three
 * matches inside this one round — the case that makes several cards land on one
 * `(playerId, stageId)`, and the reason the aggregation had to be taught to
 * cope with it.
 */
async function flightOfFour(name: string, opts: { leaveOneLive?: boolean } = {}) {
  const event = await prisma.event.create({ data: newEvent(name) });
  const group = await prisma.group.create({
    data: { eventId: event.id, name: `${TAG} Flight 1`, position: 0 },
  });
  const players = [];
  for (const [i, who] of ["Ainsley", "Brody", "Cassidy", "Devon"].entries()) {
    players.push(
      await prisma.player.create({
        data: {
          eventId: event.id,
          groupId: group.id,
          name: `${TAG} ${who}`,
          email: `${TAG}.${who}.${name}@example.invalid`.toLowerCase(),
          seed: i + 1,
          status: "confirmed",
          // Scratch throughout, so gross and net are the same number and a
          // failure here is never an allowance question in disguise.
          handicap: 0,
        },
      }),
    );
  }
  const [p1, p2, p3, p4] = players;

  const round = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Round Robin",
      format: "Match Play",
      scoringBasis: "gross",
      holes: 18,
    },
  });
  // A knockout to advance into, so "the bracket advances" is observable.
  await prisma.stage.create({
    data: { eventId: event.id, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 },
  });

  const pairs: Array<[typeof p1, typeof p1, typeof HALVED | null]> = [
    [p1, p2, FIVE_AND_FOUR],
    [p1, p3, HALVED],
    [p1, p4, HALVED],
    [p2, p3, HALVED],
    [p2, p4, HALVED],
    // The negative control: left with no result at all, so the round is
    // genuinely unfinished and `final` above cannot be passing vacuously.
    [p3, p4, opts.leaveOneLive ? null : HALVED],
  ];

  for (const [a, b, card] of pairs) {
    const match = await prisma.match.create({
      data: {
        eventId: event.id,
        stageId: round.id,
        groupId: group.id,
        round: 1,
        playerAId: a.id,
        playerBId: b.id,
        holes: card ? card.holes : JSON.stringify(new Array(18).fill(null)),
      },
    });
    if (!card) continue;
    await prisma.matchScorecard.createMany({
      data: [
        { eventId: event.id, matchId: match.id, slot: "A", strokes: card.a },
        { eventId: event.id, matchId: match.id, slot: "B", strokes: card.b },
      ],
    });
  }

  // A pot on the round, so the money service actually runs its arithmetic
  // rather than short-circuiting on there being nothing to pay.
  const pot = await prisma.skinsPot.create({
    data: { eventId: event.id, stageId: round.id, buyInCents: 500, net: false },
  });
  await prisma.skinsEntry.createMany({
    data: players.map((p) => ({ potId: pot.id, playerId: p.id })),
  });

  return { event, round, players: { p1, p2, p3, p4 } };
}

describe("a match-play round with a card that stopped short", () => {
  it("completes the round, settles the money and advances the bracket", async () => {
    const { event, round, players } = await flightOfFour("settled");

    const state = await loadEventState(event.id);
    expect(state).not.toBeNull();
    if (!state) return;

    // ── The MATCH question ────────────────────────────────────────────────
    // Every match is decided, including the one that ended on the 14th. This
    // is the reading `matchSettled` gives, and it is what closes the round.
    //
    // Asked of `matchSettled` directly. This went through `matchProgress`
    // until that was deleted on 2026-09-20 for having no reader in the app —
    // and the rule under test was always the domain one rather than the
    // wrapper's percentage, so reading it here is what the assertion meant all
    // along. A dead function is a poor instrument: nothing else exercises it,
    // so it can drift from the rule it reports on and this test would follow.
    const settled = state.rrMatches.filter((m) => matchSettled(m));
    expect(state.rrMatches).toHaveLength(6);
    expect(settled, "a 5&4 match is a decided match").toHaveLength(6);

    // The money follows, but is NOT asserted here. A Round Robin gives each player
    // three cards in this one round, and which of them a skins pot reads is the
    // order the database returns them in (`roundStrokes` takes the first per
    // player and has no orderBy). The open/closed money rule is pinned below on
    // a round where each entrant has exactly ONE card, so it cannot depend on
    // row order. `roundMoneyFor` still has to answer for this round:
    const money = await roundMoneyFor(event.id, players.p1.email!);
    expect(
      money.rounds.find((r) => r.stageId === round.id),
      "the round is in the money view",
    ).toBeTruthy();

    // The bracket is drawn from the standings, so the winner of the 5&4 is in
    // it — the match having produced a result, not a partial card.
    const seeded = new Set(state.qualifiers.map((p) => p.id));
    expect(seeded.size).toBeGreaterThan(0);
    expect(
      state.brackets.winners.rounds[0].matches.some(
        (m) => m.a.playerId === players.p1.id || m.b.playerId === players.p1.id,
      ),
      "the winner of the match that ended early is in the draw",
    ).toBe(true);

    // ── The CARD question, which has the opposite answer ──────────────────
    const by = (id: string) => state.strokeStandings.find((s) => s.player.id === id)!;

    // The join itself: this board was a column of zeros before, because the
    // strokes lived in MatchScorecard and nothing resolved them to a player.
    expect(by(players.p3.id).gross, "three halved rounds in fours").toBe(54 * 4);
    expect(by(players.p3.id).thru).toBe(54);
    expect(by(players.p3.id).holesOwed).toBe(54);
    expect(by(players.p3.id).ranked).toBe(true);
    expect(by(players.p3.id).rank).toBeGreaterThanOrEqual(1);

    // And the two who were in the match that ended on the 14th: shown with the
    // holes they actually played, and holding no position. Fifty holes against
    // somebody else's fifty-four is not a comparison, and net double bogey —
    // right for a handicap record — would put a score on the results sheet
    // that the player never made.
    for (const p of [players.p1, players.p2]) {
      const row = by(p.id);
      expect(row.thru, "fourteen of the first match, then two full rounds").toBe(50);
      expect(row.holesOwed).toBe(54);
      expect(row.ranked, "a card that stopped short holds no position").toBe(false);
      expect(row.rank, "and no rank is invented for it").toBe(0);
      // Shown, not hidden: the strokes actually taken are still on the board.
      expect(row.gross).toBeGreaterThan(0);
    }

    // The standings row still ranks them — on MATCH POINTS, which is what a
    // match-play event is decided on. Their place in the tournament is
    // untouched by the state of their card.
    const rows = standingRows(state);
    const p1Row = rows.find((r) => r.id === players.p1.id)!;
    expect(p1Row.ranked, "a match-play row is ranked on points").toBe(true);
    expect(p1Row.rank).toBeGreaterThanOrEqual(1);
    // ...and it carries the strokes now, where it used to carry a zero.
    expect(p1Row.gross).toBeGreaterThan(0);
    expect(p1Row.thru).toBe(50);
  });

  it("does not report a round final while a match is genuinely still out", async () => {
    // The control for the test above. Without it, "final" could be true for a
    // reason that has nothing to do with the 5&4 card.
    const { event, round } = await flightOfFour("live", { leaveOneLive: true });

    const state = await loadEventState(event.id);
    expect(state).not.toBeNull();
    if (!state) return;
    expect(state.rrMatches.filter((m) => matchSettled(m)), "one match is still out").toHaveLength(5);
    expect(state.rrMatches).toHaveLength(6);

    const money = await roundMoneyFor(event.id, "");
    const roundMoney = money.rounds.find((r) => r.stageId === round.id);
    expect(roundMoney!.final, "one match still out holds the pot open").toBe(false);
  });
});

/**
 * Two players, ONE match between them, ONE card each: the match ended 5&4 on the
 * 14th, and a skins pot is entered by exactly those two. With one card per
 * entrant the pot has only one card to read, so nothing below depends on the
 * order the database hands rows back (a Round Robin does: three cards a player).
 * `slotsFirst` says which slot's row is inserted first, so the same answer is
 * asked under both heap orders.
 */
async function oneMatchRound(name: string, slotsFirst: "A" | "B") {
  const event = await prisma.event.create({ data: newEvent(name) });
  const made = [];
  for (const [i, who] of ["Ainsley", "Brody"].entries()) {
    made.push(
      await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who}`,
          email: `zz-${who.toLowerCase()}-${name}@example.invalid`,
          seed: i + 1,
          status: "confirmed",
          handicap: 0,
        },
      }),
    );
  }
  const [a, b] = made;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} Flight 1`, position: 0 } });
  const round = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  const match = await prisma.match.create({
    data: {
      eventId: event.id,
      stageId: round.id,
      groupId: group.id,
      round: 1,
      playerAId: a.id,
      playerBId: b.id,
      holes: FIVE_AND_FOUR.holes,
    },
  });
  const rows = [
    { eventId: event.id, matchId: match.id, slot: "A", strokes: FIVE_AND_FOUR.a },
    { eventId: event.id, matchId: match.id, slot: "B", strokes: FIVE_AND_FOUR.b },
  ];
  if (slotsFirst === "B") rows.reverse();
  for (const row of rows) await prisma.matchScorecard.create({ data: row });
  const pot = await prisma.skinsPot.create({
    data: { eventId: event.id, stageId: round.id, buyInCents: 500, net: false },
  });
  await prisma.skinsEntry.createMany({ data: made.map((p) => ({ potId: pot.id, playerId: p.id })) });
  return { event, round, a };
}

describe("a match round's skins pot while the round is open and once it closes", () => {
  it.each(["A", "B"] as const)(
    "is provisional and at stake while open, settled and sums to nothing once closed (slot %s first)",
    async (slotsFirst) => {
      const { event, round, a } = await oneMatchRound(`pot-${slotsFirst}`, slotsFirst);

      // A match decided 5&4 ends the MATCH, not the skins game: holes 15-18 may
      // still be played out or corrected, and on close the blanks become pick-ups
      // that can pay skins. So while the round is OPEN its skins pot is
      // provisional, the round is not final and the $5 shows as at stake; closing
      // the round settles the pot (QA, 7 Dec 2026).
      const open = await roundMoneyFor(event.id, a.email!);
      const openRound = open.rounds.find((r) => r.stageId === round.id);
      expect(openRound, "the round is in the money view").toBeTruthy();
      expect(openRound!.final, "an open match round's skins pot is not settled").toBe(false);
      expect(open.stake.cents, "the stake at risk is shown").toBe(500);

      await prisma.stage.update({ where: { id: round.id }, data: { closedAt: new Date() } });
      const closed = await roundMoneyFor(event.id, a.email!);
      expect(closed.rounds.find((r) => r.stageId === round.id)!.final, "a closed match round pays out").toBe(true);
      const pot = await skinsPotFor(event.id, round.id, false, "full", "");
      expect(pot?.result?.provisional, "closing the round settles the pot").toBe(false);
      expect(
        (pot?.result?.shares ?? []).reduce((x, s) => x + s.netCents, 0),
        "the shares sum to nothing",
      ).toBe(0);
    },
  );
});

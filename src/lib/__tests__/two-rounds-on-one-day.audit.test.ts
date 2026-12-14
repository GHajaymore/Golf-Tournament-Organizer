import "dotenv/config";
import { describe, it, expect, afterAll, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { clubToday } from "@/lib/domain/club-clock";

/**
 * TWO ROUNDS ON ONE DAY, ON REAL ROWS (F-SAMEDAY-36, 13 Dec 2026).
 *
 * Both rounds of a 36-hole day open, nothing scored, and My card, Today, the console and Score entry all opened on Round
 * 2, so Round 1's scores went on Round 2's card. `domain/__tests__/current-round.test.ts` works the rule; this holds the
 * answers the screens read to it: `boardStage` (the sidebar, dashboard, boards), `activeStage` (Score entry),
 * `meFor` (My card, Today), `cupSessionsFor` (Score entry in a cup) and the casual-round warning. One case for each way a
 * round is kept: cards, matches tapped hole by hole, sides, a knockout.
 *
 * The club's day is asked of the club's own zone, as the app asks it, so no case depends on the machine's.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TWOROUNDS";
const ZONE = "Pacific/Auckland";
const PARS = new Array(18).fill(4);
const mail = (i: number) => `${TAG}.p${i}@example.invalid`.toLowerCase();

const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { cupSessionsFor } = await import("@/lib/services/cup");
const { tournamentClashFor } = await import("@/lib/services/tournament-clash");

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
afterEach(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

type Round = { playedOn?: string; type?: string; format?: string; cutEnabled?: boolean; teeSheetPublished?: boolean; lineupPublished?: boolean };

/** A live event with these rounds, all today at the club, and four players in one flight. */
async function day(rounds: Round[], event: Record<string, unknown> = {}) {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } });
  const e = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, status: "live", launchedAt: new Date(), shape: "single", format: "stroke", scoreEntryBy: "players",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...event,
    },
  });
  const flight = await prisma.group.create({ data: { eventId: e.id, name: "Flight A", position: 0 } });
  const ids: string[] = [];
  for (const [position, r] of rounds.entries()) {
    const s = await prisma.stage.create({
      data: { eventId: e.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubToday(ZONE), ...r },
    });
    ids.push(s.id);
  }
  const players: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    players.push((await prisma.player.create({ data: { eventId: e.id, name: `${TAG} P${i}`, email: mail(i), seed: i + 1, status: "confirmed", groupId: flight.id } })).id);
  }
  const card = (round: number, player: number, status = "certified", holes = 18) =>
    prisma.scorecard.create({
      data: { eventId: e.id, stageId: ids[round - 1], playerId: players[player], strokes: JSON.stringify(PARS.map((p, i) => (i < holes ? p : null))), status },
    });
  const match = (round: number, a: number, b: number, holes: (string | null)[] = []) =>
    prisma.match.create({
      data: { eventId: e.id, stageId: ids[round - 1], groupId: flight.id, round: 1, playerAId: players[a], playerBId: players[b], holes: JSON.stringify([...holes, ...new Array(18 - holes.length).fill(null)]) },
    });
  const won = (...matches: string[]) => prisma.match.updateMany({ where: { id: { in: matches } }, data: { holes: JSON.stringify(new Array(18).fill("A")) } });
  const close = (round: number) => prisma.stage.update({ where: { id: ids[round - 1] }, data: { closedAt: new Date() } });
  /** What each reader says the round is: 1 for the first. */
  const says = async () => {
    const state = (await loadEventState(e.id))!;
    const number = (id: string | undefined) => (id ? ids.indexOf(id) + 1 : 0);
    return { state, board: number(state.boardStage?.id), entry: number(state.activeStage?.id) };
  };
  const mine = async (player: number) => ids.indexOf((await meFor((await loadEventState(e.id))!, mail(player))).round!.stageId) + 1;
  return { eventId: e.id, ids, players, card, match, won, close, says, mine };
}

const on = (n: number) => ({ board: n, entry: n });
const READY: Round = { teeSheetPublished: true };

describe("two medals", () => {
  it("nothing scored: Round 1, on every reader", async () => {
    const d = await day([READY, READY]);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(1);
    expect((await tournamentClashFor(mail(0)))?.roundLabel).toBe("Round 1");
  });

  it("the first round never dated on its own, its day the event's: Round 1", async () => {
    const d = await day([{ ...READY, playedOn: "" }, READY], { startOn: clubToday(ZONE), endOn: clubToday(ZONE) });
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(1);
    await d.close(1);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("half the field in: the club is on Round 1, and a player whose card is in may go on", async () => {
    const d = await day([READY, READY]);
    await d.card(1, 0);
    await d.card(1, 1);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0), "a signed card, and Round 2 ready").toBe(2);
    expect(await d.mine(2), "no card yet").toBe(1);
  });

  it("a stray score on Round 2 moves nobody", async () => {
    const d = await day([READY, READY]);
    await d.card(2, 3, "entered", 1);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(3)).toBe(1);
  });

  it("every card written and one not signed: still Round 1; signed: Round 2", async () => {
    const d = await day([READY, READY]);
    for (const p of [0, 1, 2]) await d.card(1, p);
    const last = await d.card(1, 3, "entered");
    expect(await d.says()).toMatchObject(on(1));
    await prisma.scorecard.update({ where: { id: last.id }, data: { status: "certified" } });
    expect(await d.says()).toMatchObject(on(2));
  });

  it("closed with a card missing: Round 2, on every reader", async () => {
    const d = await day([READY, {}]);
    await d.card(1, 0);
    await d.close(1);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(3)).toBe(2);
    expect((await tournamentClashFor(mail(0)))?.roundLabel).toBe("Round 2");
  });

  it("the tournament completed with a card never returned: the last round", async () => {
    const d = await day([{}, {}]);
    await d.card(1, 0);
    await d.card(2, 0);
    await prisma.event.update({ where: { id: d.eventId }, data: { status: "completed", completedAt: new Date() } });
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a cut between them: Round 1 until it is made, though every card is in", async () => {
    const d = await day([{}, { cutEnabled: true }]);
    for (const p of [0, 1, 2, 3]) await d.card(1, p, "approved");
    expect(await d.says()).toMatchObject(on(1));
    await d.close(1);
    await prisma.stage.update({ where: { id: d.ids[1] }, data: { cutMadeAt: new Date() } });
    await d.card(2, 0, "entered", 0);
    expect(await d.says()).toMatchObject(on(2));
  });
});

describe("rounds of matches", () => {
  const RR: Round = { type: "Round Robin", format: "Match Play" };

  it("two round robins: a hole in every match of Round 1 is not Round 1 finished, and the table is Round 1's", async () => {
    const d = await day([RR, RR], { format: "match" });
    const one = [await d.match(1, 0, 1, ["A"]), await d.match(1, 2, 3, ["A"])].map((m) => m.id);
    await d.match(2, 0, 2);
    await d.match(2, 1, 3);
    const early = await d.says();
    expect(early).toMatchObject(on(1));
    expect(early.state.rrMatches.map((m) => m.id).sort(), "the table is not of Round 1's matches").toEqual([...one].sort());
    expect(early.state.domainMatches.map((m) => m.id).sort()).toEqual([...one].sort());
    await d.won(...one);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a medal in the morning, its round robin already drawn for the afternoon: Round 1", async () => {
    const d = await day([{}, RR]);
    await d.match(2, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    for (const p of [0, 1, 2, 3]) await d.card(1, p);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a round robin, then a medal: the medal once every match is over", async () => {
    const d = await day([RR, {}], { format: "match" });
    const m = await d.match(1, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a round robin that feeds a knockout: the knockout once every match is over", async () => {
    const d = await day([RR, { type: "Bracket Stage", format: "Match Play" }], { format: "match" });
    const m = await d.match(1, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a cup's two sessions: the second once the first's matches are over, tapped and with no card kept", async () => {
    const d = await day(
      [{ type: "Team Session", format: "Four-Ball", lineupPublished: true }, { type: "Team Session", format: "Match Play", lineupPublished: true }],
      { format: "match" },
    );
    const opens = async () => {
      const { state } = await d.says();
      return d.ids.indexOf((await cupSessionsFor(state, "", true)).defaultStage!.id) + 1;
    };
    const m = await d.match(1, 0, 1);
    await d.match(2, 2, 3);
    expect(await d.says()).toMatchObject(on(1));
    expect(await opens()).toBe(1);
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
    expect(await opens()).toBe(2);
  });

  it("a medal before a cup session: Score entry opens on the medal, and still lists the session", async () => {
    const d = await day([{}, { type: "Team Session", format: "Match Play", lineupPublished: true }]);
    await d.match(2, 0, 1);
    const { state } = await d.says();
    for (const staff of [true, false]) {
      const cup = await cupSessionsFor(state, mail(0), staff);
      expect(cup.defaultStage, staff ? "staff" : "a player").toBeNull();
      expect(cup.sessions.map((s) => s.id)).toEqual([d.ids[1]]);
    }
    expect(await d.says()).toMatchObject(on(1));
  });
});

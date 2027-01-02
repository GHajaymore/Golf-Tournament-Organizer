import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, holesAre, type Ball, type Who, type Won } from "./cup-on-cards";
import { leagueAt, matchesOf, nominateAll } from "./held-for-later-fixture";

/**
 * A LEAVING PRESS WORKS AGAIN ONLY WHAT THE CARDS DECIDE (#1603 step 2; the Principal Engineer's rows 5, 6 and 9, 2 Jan 2027).
 * Written before the build. Every row but the last is a CONTROL: green today, and green after the cure.
 *
 * The cup is `cup-on-cards.ts`: Ann and Bea (Aces) v Cal and Dee (Blues), gross, scratch, par 4 throughout. The cards of the
 * four-ball are the ones of `a-desk-that-concedes-as-it-is-told.audit.test.ts`: Ann 3 on the 1st and 2nd, 4 elsewhere and
 * PICKED UP on the 12th; Bea 5 everywhere and nothing on the 12th; Cal 4; Dee 5. On the cards, with Bea in the field: the
 * Aces 2 up (3 v 4 on the first two, 4 v 4 on fifteen), the 12th waiting for Bea.
 *
 * ROW 5, WHAT SOMEBODY DECIDED STAYS DECIDED. A side concedes a match, not the Committee (Rule 3.2b), and a concession cannot
 * be taken back. A result the Committee typed or tapped over the cards is its ruling (Rule 20.2). Bea leaving is neither.
 *   conceded by the Blues      the Aces hold the point, and still do
 *   the desk types 2 and 1     the Aces 2 and 1, and still so
 *   the desk taps the 12th     as halved: the Aces 2 up after eighteen, and still so
 *
 * ROW 6, FOURSOMES (Rule 22: one ball a side, so one card a side). Aces 3 on the 1st and 2nd, 4 elsewhere, nothing on the
 * 12th; Blues 4 everywhere. Aces 2 up, the 12th open. A side short of a partner cannot play its one ball on, so the match
 * is the desk's to record as conceded (golf's Q3); no stored hole moves.
 *
 * ROW 9, SINGLES. Bea 3 on the 1st and 2nd, 4 elsewhere, nothing on the 12th; Cal 4 everywhere. Bea 2 up, the 12th open.
 * Nobody else can play her ball: the desk records the concession, and no stored hole moves.
 *
 * ROW 9, A LEAGUE WEEK, which is NOT a control: the table is worked from the cards each time it is read, so it already
 * answers for Bea gone; the stored match must say the same. The four-ball's cards above, two clubs, one week:
 *   Bea gone: the 12th is the Blues'. Aces two holes, Blues one, fifteen halved: ACES WIN 1 UP.
 *   The table: Aces played 1, won 1, holes 2 to 1. Blues played 1, won 0, holes 1 to 2. Nothing unsettled.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-leaving-press-works-only-what-the-cards-decide.audit.test.ts
 */
const TAG = "zz-cup-leaves-alone";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { applyMatchResult, forfeitMatch, removeSignup, saveMatchHoles, saveMatchScorecard, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { drawLeagueWeek, nominatePair } = await import("@/app/actions/league");
const { cupBoard } = await import("@/lib/services/cup");
const { leagueTable } = await import("@/lib/services/league");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const doors = deskDoors({ removeSignup, disqualifyPlayer });

const CARDS: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4), Dee: ball(5) };
const TWO_UP_TWELFTH_OPEN = holesAre("H", { 1: "A", 2: "A", 12: null });
const TWELFTH_HALVED = holesAre("H", { 1: "A", 2: "A" });
/** The better ball of the Aces on every hole, as one card: what a foursomes side, or Bea alone, returns here. */
const ONE_BALL = ball(4, { 1: 3, 2: 3, 12: null }).strokes;
const FOURS = ball(4).strokes;

/** The match's row as stored: its holes, who conceded, and whether it is a typed result. */
const stored = (matchId: string) => prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, forfeitedBy: true, resultOnly: true, scoreStatus: true } });

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("row 5: what somebody decided stays decided", () => {
  it.each(doors)("CONTROL: conceded by the Blues, then Bea is $gone: the Aces still hold the point", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    const { m } = await club.asItStands(c);
    expect(await forfeitMatch(m.id, m.bSideId, m.sides), "STAGING: Team cup records the Blues conceding").toMatchObject({ ok: true });
    const before = await club.asItStands(c);
    expect(before.point, "STAGING: the point is the Aces', by concession").toMatchObject({ aces: 1, blues: 0, status: "final", result: "Conceded" });
    const row = await stored(c.match.id);

    await leave(c.p.Bea);

    expect(await stored(c.match.id)).toEqual(row);
    expect((await club.asItStands(c)).point).toEqual(before.point);
  }, 120_000);

  it.each(doors)("CONTROL: the desk types 2 and 1 over the cards, then Bea is $gone: 2 and 1 it stays", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    expect(await applyMatchResult(c.match.id, "A", "2&1", null, [TWO_UP_TWELFTH_OPEN]), "STAGING: the desk's Final result").toMatchObject({ ok: true });
    const before = await club.asItStands(c);
    expect(before.point, "STAGING: the Aces, 2 and 1").toEqual({ aces: 1, blues: 0, result: "2&1", status: "final", concededBy: null });
    const row = await stored(c.match.id);

    await leave(c.p.Bea);

    expect(await stored(c.match.id)).toEqual(row);
    expect((await club.asItStands(c)).point).toEqual(before.point);
  }, 120_000);

  it.each(doors)("CONTROL: the desk taps the 12th as halved over the cards, then Bea is $gone: 2 and 1 it stays", async ({ leave }) => {
    // Nobody has said how this session's matches are kept, so it takes cards and taps both.
    const c = await club.makeCup({ keptBy: "" });
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    const under = (await club.asItStands(c)).holes;
    expect(await saveMatchHoles(c.match.id, TWELFTH_HALVED, [under]), "STAGING: the desk's taps").toMatchObject({ ok: true });
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: the taps are what is stored").toEqual(TWELFTH_HALVED);
    // BY HAND: 2 up after the 2nd and every hole from there halved: still 2 up with only the 18th to play, so it was won on the 17th.
    expect(before.point, "STAGING: the Aces, 2 and 1").toEqual({ aces: 1, blues: 0, result: "2&1", status: "final", concededBy: null });
    const row = await stored(c.match.id);

    await leave(c.p.Bea);

    expect(await stored(c.match.id)).toEqual(row);
    expect((await club.asItStands(c)).point).toEqual(before.point);
  }, 120_000);
});

describe("row 6: foursomes, one card a side", () => {
  it.each(doors)("CONTROL: the Aces 2 up with the 12th open, then Bea is $gone: no stored hole moves", async ({ leave }) => {
    const c = await club.makeCup({ format: "Foursomes" });
    await club.sideCardIn(c, "Aces", ONE_BALL);
    await club.sideCardIn(c, "Blues", FOURS);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: 3 v 4 on the first two, the 12th not returned").toEqual(TWO_UP_TWELFTH_OPEN);
    const row = await stored(c.match.id);
    const cards = await club.cardsStored(c);

    await leave(c.p.Bea);

    expect(await stored(c.match.id)).toEqual(row);
    expect(await club.cardsStored(c)).toEqual(cards);
    expect((await club.asItStands(c)).point).toEqual(before.point);
  }, 120_000);
});

describe("row 9: a singles match", () => {
  it.each(doors)("CONTROL: Bea 2 up on Cal with the 12th open, then Bea is $gone: no stored hole moves, here or in the four-ball not begun", async ({ leave }) => {
    const c = await club.makeCup();
    const singles = await prisma.stage.create({
      data: { eventId: c.eventId, position: 1, type: "Team Session", format: "Match Play", description: "singles", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards" },
    });
    expect(await addCupMatch(singles.id, [c.p.Bea], [c.p.Cal]), "STAGING: Team cup adds the singles").toEqual({ ok: true });
    expect(await publishCupLineup(singles.id), "STAGING: Team cup announces it").toEqual({ ok: true });
    const match = await prisma.match.findFirstOrThrow({ where: { eventId: c.eventId, stageId: singles.id }, select: { id: true, playerAId: true } });
    const hers: "A" | "B" = match.playerAId === c.p.Bea ? "A" : "B";
    expect(await saveMatchScorecard(match.id, hers, ONE_BALL), "STAGING: Bea's card").toMatchObject({ ok: true });
    expect(await saveMatchScorecard(match.id, hers === "A" ? "B" : "A", FOURS), "STAGING: Cal's card").toMatchObject({ ok: true });
    const row = await stored(match.id);
    expect(JSON.parse(row.holes) as Won[], "STAGING: Bea 2 up, the 12th not returned").toEqual(holesAre("H", { 1: hers, 2: hers, 12: null }));
    const fourBall = await stored(c.match.id);
    const cards = await prisma.matchScorecard.findMany({ where: { matchId: match.id }, orderBy: { slot: "asc" }, select: { slot: true, strokes: true } });

    await leave(c.p.Bea);

    expect(await stored(match.id)).toEqual(row);
    expect(await stored(c.match.id), "the four-ball nobody has a card in").toEqual(fourBall);
    expect(await prisma.matchScorecard.findMany({ where: { matchId: match.id }, orderBy: { slot: "asc" }, select: { slot: true, strokes: true } })).toEqual(cards);
  }, 120_000);
});

describe("row 9: a league week", () => {
  it("every card, then Bea is disqualified: the table and the stored match both say the Aces won 1 up", async () => {
    const l = await leagueAt(prisma, TAG, "league", ["Aces", "Blues"], 1);
    session.eventId = l.eventId;
    await nominateAll({ nominatePair, drawLeagueWeek, saveTeamScorecard }, l, 0);
    expect(await drawLeagueWeek(l.weeks[0]), "STAGING: the week is drawn").toMatchObject({ ok: true });
    const [m] = await matchesOf(prisma, l, 0);
    const aces = m.sides.find((s) => s.club === 0)!;
    const blues = m.sides.find((s) => s.club === 1)!;
    const [ann, bea] = aces.players;
    const [cal, dee] = blues.players;
    for (const [teamId, playerId, who] of [[aces.teamId, ann, "Ann"], [aces.teamId, bea, "Bea"], [blues.teamId, cal, "Cal"], [blues.teamId, dee, "Dee"]] as [string, string, Who][]) {
      expect(await saveTeamScorecard(teamId, playerId, m.id, CARDS[who].strokes, CARDS[who].pickedUp), `STAGING: ${who}'s card`).toMatchObject({ ok: true });
    }
    // The match is stored with its first side as A; the Aces may be either.
    const [theAces, theBlues]: Won[] = m.sides[0].club === 0 ? ["A", "B"] : ["B", "A"];
    expect(JSON.parse((await stored(m.id)).holes) as Won[], "STAGING: the Aces 2 up, the 12th waiting for Bea").toEqual(holesAre("H", { 1: theAces, 2: theAces, 12: null }));

    expect(await disqualifyPlayer(bea, "zz did not come back after the turn"), "STAGING: the disqualification").toMatchObject({ ok: true });

    const table = await leagueTable(l.eventId, "match");
    const line = (clubId: string) => {
      const r = table.rows.find((row) => row.clubId === clubId)!;
      return { played: r.played, won: r.won, holesWon: r.holesWon, holesLost: r.holesLost };
    };
    expect({ aces: line(l.clubs[0]), blues: line(l.clubs[1]), unsettled: table.unsettled }, "the table, worked from the cards with Bea gone").toEqual({
      aces: { played: 1, won: 1, holesWon: 2, holesLost: 1 },
      blues: { played: 1, won: 0, holesWon: 1, holesLost: 2 },
      unsettled: 0,
    });
    expect(JSON.parse((await stored(m.id)).holes) as Won[], "the stored match says what the table says").toEqual(holesAre("H", { 1: theAces, 2: theAces, 12: theBlues }));
  }, 120_000);
});

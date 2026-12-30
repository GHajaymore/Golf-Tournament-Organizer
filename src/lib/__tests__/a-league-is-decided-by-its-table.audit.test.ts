import "dotenv/config";
import { absentPairNow } from "@/lib/domain/absent-pair";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { dropTag, eventAt, HELD_DRAWN, HELD_OTHER_SIZE, HELD_PLAYOFF, leagueAt, matchesOf, nominateAll, playWeek, roundAt, typeWeek, type League } from "./held-for-later-fixture";

/**
 * A CLUB LEAGUE IS DECIDED BY ITS TABLE (29 Dec 2026, `held-for-later`): while league play-offs are held, no league that has none is given a
 * size, whether at the start, late in the season, or in a copy. So every week is a season week, a card put right late moves the table and
 * nothing else, and clubs level on points share the place whatever they are called.
 *
 * A LEAGUE THAT ALREADY HOLDS A SIZE KEEPS IT: its other settings save, its bracket and champion stay, another size is refused, and "No
 * play-offs" is taken until a play-off week is drawn and refused from then on, whichever of the two presses gets there first.
 *
 * Four clubs of one pair, everybody off scratch on gross, club 0 on 4s, club 1 on 5s, club 2 on 6s, club 3 on 7s: the lower card wins the
 * match and the point. The rotation meets 0-3 and 1-2 in week 1, 0-2 and 1-3 in week 2, 0-1 and 2-3 in week 3.
 *
 *   npx vitest run --config vitest.audit.config.ts a-league-is-decided-by-its-table
 */
const prisma = new PrismaClient();
const TAG = "zz-by-its-table";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", guest: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { cloneEvent, saveTeamScorecard } = await import("@/app/actions/tournament");
const { drawLeagueWeek, nominatePair, setLeagueSettings } = await import("@/app/actions/league");
const { leaguePlayoffs, leagueSeason, leagueTable } = await import("@/lib/services/league");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");
const { LeagueTable } = await import("@/components/LeagueTable");
const { prisma: appPrisma } = await import("@/lib/db");
const doors = { drawLeagueWeek, nominatePair, saveTeamScorecard };

const CLUBS = ["Alder", "Birch", "Cedar", "Damson"];
const byStrength = (club: number) => 4 + club;

beforeAll(() => dropTag(prisma, TAG));
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  try {
    await dropTag(prisma, TAG);
  } finally {
    await prisma.$disconnect();
  }
});

let made = 0;
/** A league of four clubs, signed in to, holding the size given. */
async function league(weeks: number, size = 0): Promise<League> {
  const l = await leagueAt(prisma, TAG, `league ${(made += 1)}`, CLUBS, weeks, size);
  session.eventId = l.eventId;
  return l;
}
const stored = (id: string) =>
  prisma.event.findUniqueOrThrow({ where: { id }, select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, leaguePlayoffClubs: true } });
const sizeOf = async (id: string) => (await stored(id)).leaguePlayoffClubs;
/** Points by club, in the order the clubs were made. */
const points = async (l: League) => {
  const { rows } = await leagueTable(l.eventId, "match");
  return l.clubs.map((c) => rows.find((r) => r.clubId === c)!.points);
};
/** The places the table prints, top to bottom. */
const places = async (l: League) => {
  const table = await leagueTable(l.eventId, "match");
  const html = renderToStaticMarkup(createElement(LeagueTable, { rows: table.rows, pointsLabel: "Points", orderNote: table.orderNote, corrected: table.corrected, walkover: table.walkover }));
  return [...html.matchAll(/<tr><td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
};

describe("a league with no play-offs", () => {
  it.each([2, 4, 8])("is not given play-offs for %i clubs: refused in words, nothing stored and nothing in the record of changes", async (size) => {
    const l = await league(3);
    const before = await stored(l.eventId);
    const said = await setLeagueSettings({ playoffs: size });
    expect(await stored(l.eventId)).toEqual(before);
    expect(said).toMatchObject({ ok: false, error: HELD_PLAYOFF });
    expect(await prisma.auditLog.count({ where: { eventId: l.eventId, action: "league-settings" } })).toBe(0);
  });

  it("the size refuses the whole press: the bonus and the pairs sent with it are not saved either", async () => {
    const l = await league(3);
    const before = await stored(l.eventId);
    const said = await setLeagueSettings({ points: "holes-and-match", matchBonus: 3, pairs: 2, playoffs: 4 });
    expect(await stored(l.eventId), "half of a refused press was saved").toEqual(before);
    expect(said).toMatchObject({ ok: false, error: HELD_PLAYOFF });
  });

  it("CONTROL: its other settings save, with no size sent and with none sent as none", async () => {
    const l = await league(3);
    expect(await setLeagueSettings({ points: "holes-and-match", matchBonus: 3 })).toEqual({ ok: true });
    expect(await setLeagueSettings({ pairs: 2, playoffs: 0 })).toEqual({ ok: true });
    expect(await stored(l.eventId)).toEqual({ leaguePoints: "holes-and-match", leagueMatchBonus: 3, leaguePairs: 2, leaguePlayoffClubs: 0 });
  });

  it("the late change to Top 2, with two weeks played and the third drawn: refused, and the table counts all three weeks as before", async () => {
    const l = await league(3);
    await playWeek(prisma, doors, l, 0, byStrength);
    await playWeek(prisma, doors, l, 1, byStrength);
    await playWeek(prisma, doors, l, 2, byStrength);
    // By hand: 0 won three, 1 two (over 2 and 3), 2 one (over 3), 3 none.
    expect(await points(l), "CONTROL").toEqual([3, 2, 1, 0]);
    const said = await setLeagueSettings({ playoffs: 2 });
    expect(await points(l), "a week already played no longer counts").toEqual([3, 2, 1, 0]);
    expect(await leagueSeason(l.eventId)).toEqual({ season: l.weeks, playoffs: [], size: 0 });
    expect(said).toMatchObject({ ok: false, error: HELD_PLAYOFF });
  });

  it("a card put right after the last week was drawn moves the table and nothing else", async () => {
    const l = await league(3);
    await setLeagueSettings({ playoffs: 2 });
    await playWeek(prisma, doors, l, 0, byStrength);
    await playWeek(prisma, doors, l, 1, byStrength);
    expect(await points(l), "CONTROL: 0 and 1 won both").toEqual([2, 2, 0, 0]);
    await nominateAll(doors, l, 2);
    expect(await drawLeagueWeek(l.weeks[2]), "the last week is not an ordinary week of two meetings").toMatchObject({ ok: true, matches: 2, playoff: null });
    const drawn = await matchesOf(prisma, l, 2);

    // Week 1 again: club 3's cards were 3s all along, so 3 beat 0.
    await typeWeek(prisma, doors, l, 0, (c) => (c === 3 ? 3 : byStrength(c)));
    expect(await points(l)).toEqual([1, 2, 0, 1]);
    expect(await matchesOf(prisma, l, 2), "the week already drawn changed").toEqual(drawn);
    expect(await leaguePlayoffs(l.eventId, "match")).toBeNull();
  });

  it("four clubs level on points are all joint first, and stay so when one of them is renamed", async () => {
    const l = await league(3);
    await setLeagueSettings({ playoffs: 2 });
    await playWeek(prisma, doors, l, 0, () => 4);
    await playWeek(prisma, doors, l, 1, () => 4);
    expect(await points(l), "CONTROL: a half a week each").toEqual([1, 1, 1, 1]);
    expect(await places(l)).toEqual(["T1", "T1", "T1", "T1"]);
    expect(await leaguePlayoffs(l.eventId, "match"), "two of four level clubs are in a final").toBeNull();
    await prisma.group.update({ where: { id: l.clubs[0] }, data: { name: `${TAG} Zelkova` } });
    expect(await places(l)).toEqual(["T1", "T1", "T1", "T1"]);
    expect(await leaguePlayoffs(l.eventId, "match")).toBeNull();
  });
});

describe("a copy", () => {
  const copyOf = async (sourceId: string, name: string) => {
    const { organizationId } = await prisma.event.findUniqueOrThrow({ where: { id: sourceId }, select: { organizationId: true } });
    await prisma.account.create({ data: { eventId: sourceId, email: session.email, name: session.name, role: "admin" } });
    session.eventId = sourceId;
    expect(await cloneEvent(sourceId, `${TAG} ${name}`)).toMatchObject({ ok: true });
    return prisma.event.findFirstOrThrow({
      where: { organizationId, id: { not: sourceId } },
      select: { name: true, status: true, leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, leaguePlayoffClubs: true, stages: { orderBy: { position: "asc" }, select: { type: true, format: true, holes: true, scoringBasis: true } } },
    });
  };

  it("of a Top 4 league brings its weeks, scoring and pairs, and no play-offs; the league it was made from keeps its own", async () => {
    const l = await league(4, 4);
    await prisma.event.update({ where: { id: l.eventId }, data: { leaguePoints: "holes-and-match", leagueMatchBonus: 5, leaguePairs: 3 } });
    const copy = await copyOf(l.eventId, "next season");
    expect(copy).toMatchObject({ leaguePoints: "holes-and-match", leagueMatchBonus: 5, leaguePairs: 3, leaguePlayoffClubs: 0 });
    expect(copy.stages).toHaveLength(4);
    expect(await sizeOf(l.eventId)).toBe(4);
  });

  it("CONTROL: of an ordinary event brings its rounds as they were", async () => {
    const id = await eventAt(prisma, TAG, "medal", { shape: "single" });
    await roundAt(prisma, id, 0, "Stroke Play Round", "Stableford", { scoringBasis: "net" });
    await roundAt(prisma, id, 1, "Stroke Play Round", "Stroke Play", { holes: 9 });
    expect(await copyOf(id, "medal again")).toEqual({
      name: `${TAG} medal again`, status: "draft", leaguePoints: "", leagueMatchBonus: 2, leaguePairs: 0, leaguePlayoffClubs: 0,
      stages: [
        { type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "net" },
        { type: "Stroke Play Round", format: "Stroke Play", holes: 9, scoringBasis: "gross" },
      ],
    });
  });
});

describe("a league that already holds play-offs for 4", () => {
  /** One season week, the semi-finals and the final, played as far as `played`. */
  const heldAtFour = async (played: number) => {
    const l = await league(3, 4);
    for (let w = 0; w < played; w += 1) await playWeek(prisma, doors, l, w, byStrength);
    return l;
  };

  it("CONTROL: its bonus still saves and it keeps the 4, sent as the stored 4 or not sent", async () => {
    const l = await heldAtFour(0);
    expect(await setLeagueSettings({ points: "holes-and-match", matchBonus: 3 })).toEqual({ ok: true });
    expect(await setLeagueSettings({ points: "holes-and-match", matchBonus: 4, pairs: 1, playoffs: 4 })).toEqual({ ok: true });
    expect(await stored(l.eventId)).toEqual({ leaguePoints: "holes-and-match", leagueMatchBonus: 4, leaguePairs: 1, leaguePlayoffClubs: 4 });
  });

  it("CONTROL: scoring switched off and on again leaves the 4 as it was", async () => {
    const l = await heldAtFour(0);
    expect(await setLeagueSettings({ points: "" })).toEqual({ ok: true });
    expect(await setLeagueSettings({ points: "match" })).toEqual({ ok: true });
    expect(await sizeOf(l.eventId)).toBe(4);
  });

  it.each([2, 8])("another size (%i) is refused, and it keeps the 4 and the bonus it had", async (size) => {
    const l = await heldAtFour(0);
    const before = await stored(l.eventId);
    const said = await setLeagueSettings({ matchBonus: 7, playoffs: size });
    expect(await stored(l.eventId)).toEqual(before);
    expect(said).toMatchObject({ ok: false, error: HELD_OTHER_SIZE });
  });

  it("No play-offs is taken with the season drawn and played and no play-off week drawn; and a size is not given back", async () => {
    const l = await heldAtFour(1);
    expect(await setLeagueSettings({ playoffs: 0 })).toEqual({ ok: true });
    expect(await leagueSeason(l.eventId)).toEqual({ season: l.weeks, playoffs: [], size: 0 });
    const said = await setLeagueSettings({ playoffs: 4 });
    expect(await sizeOf(l.eventId)).toBe(0);
    expect(said).toMatchObject({ ok: false, error: HELD_PLAYOFF });
  });

  it("No play-offs is refused once the semi-finals are drawn, with no score in them", async () => {
    const l = await heldAtFour(1);
    await nominateAll(doors, l, 1);
    expect(await drawLeagueWeek(l.weeks[1])).toMatchObject({ ok: true, matches: 2, playoff: "Semi-finals" });
    const said = await setLeagueSettings({ playoffs: 0 });
    expect(await sizeOf(l.eventId), "the play-offs were taken off a league that has drawn them").toBe(4);
    expect(said).toMatchObject({ ok: false, error: HELD_DRAWN });
    expect((await leaguePlayoffs(l.eventId, "match"))?.rounds.map((r) => r.name)).toEqual(["Semi-finals", "Final"]);
  });

  it("No play-offs sent with a new answer for a pair that does not turn up, once drawn: refused in the same words, and neither is saved", async () => {
    const l = await heldAtFour(1);
    await nominateAll(doors, l, 1);
    expect(await drawLeagueWeek(l.weeks[1])).toMatchObject({ ok: true, playoff: "Semi-finals" });
    const answer = async () => absentPairNow((await prisma.event.findUniqueOrThrow({ where: { id: l.eventId }, select: { leagueAbsentPair: true } })).leagueAbsentPair);
    expect(await answer(), "CONTROL: the Rules' answer").toBe("loses");
    const said = await setLeagueSettings({ playoffs: 0, absentPair: "halve" });
    expect([await sizeOf(l.eventId), await answer()], "half of a refused press was saved").toEqual([4, "loses"]);
    expect(said).toMatchObject({ ok: false, error: HELD_DRAWN });
    expect(await setLeagueSettings({ absentPair: "halve" }), "CONTROL: the answer alone is taken").toEqual({ ok: true });
    expect(await answer()).toBe("halve");
  });

  it("the champion is the same before and after every press: Alder, on the lowest cards", async () => {
    const l = await heldAtFour(3);
    const champion = async () => (await leaguePlayoffs(l.eventId, "match"))?.champion ?? null;
    expect(await champion(), "CONTROL").toBe(l.clubs[0]);
    expect(await setLeagueSettings({ pairs: 1, playoffs: 4 })).toEqual({ ok: true });
    for (const size of [2, 0, 8]) {
      await setLeagueSettings({ playoffs: size });
      expect(await champion(), `after play-offs ${size}`).toBe(l.clubs[0]);
    }
  });
});

describe("No play-offs and the draw of the final, pressed together", () => {
  /** Two season weeks played, the final's pairs named, play-offs for 2 held. */
  const ready = async () => {
    const l = await league(3, 2);
    await playWeek(prisma, doors, l, 0, byStrength);
    await playWeek(prisma, doors, l, 1, byStrength);
    await nominateAll(doors, l, 2);
    return l;
  };
  type Tx = { match: { createMany: (a: unknown) => Promise<unknown> } };
  type AnyFn = (...a: unknown[]) => unknown;

  it("No play-offs is saved after the draw read the size: the draw is told to try again and draws nothing", async () => {
    const l = await ready();
    const real = appPrisma.$transaction.bind(appPrisma) as unknown as AnyFn;
    let none: Awaited<ReturnType<typeof setLeagueSettings>> | null = null;
    let fired = false;
    // The draw has read who is in the final and opens its transaction: in that gap the other press runs to its end.
    vi.spyOn(appPrisma, "$transaction").mockImplementation((async (...args: unknown[]) => {
      if (!fired) {
        fired = true;
        none = await setLeagueSettings({ playoffs: 0 });
      }
      return real(...args);
    }) as never);
    const drew = await drawLeagueWeek(l.weeks[2]);
    vi.restoreAllMocks();
    expect(none, "CONTROL: nothing was drawn, so No play-offs is taken").toEqual({ ok: true });
    expect(await matchesOf(prisma, l, 2), "a final was drawn in a league with no play-offs").toEqual([]);
    expect(drew).toMatchObject({ ok: false, error: EVENT_BUSY_REFUSAL });
    // Pressed again it is an ordinary week: every club has a meeting.
    expect(await drawLeagueWeek(l.weeks[2])).toMatchObject({ ok: true, matches: 2, playoff: null });
  });

  it("the draw has the tournament first: No play-offs waits for it, and is refused", async () => {
    const l = await ready();
    const real = appPrisma.$transaction.bind(appPrisma) as unknown as AnyFn;
    let none: Promise<Awaited<ReturnType<typeof setLeagueSettings>>> | null = null;
    vi.spyOn(appPrisma, "$transaction").mockImplementation(((fn: unknown, ...rest: unknown[]) => {
      if (typeof fn !== "function" || none) return real(fn, ...rest);
      return real(async (tx: Tx) => {
        const create = tx.match.createMany.bind(tx.match);
        tx.match.createMany = async (args: unknown) => {
          // Under the draw's lock, its match not yet written: the other press starts, and has a second to get as far as it can.
          none = setLeagueSettings({ playoffs: 0 });
          await new Promise((done) => setTimeout(done, 1_000));
          return create(args);
        };
        return (fn as AnyFn)(tx);
      }, ...rest);
    }) as never);
    const drew = await drawLeagueWeek(l.weeks[2]);
    const said = await none!;
    vi.restoreAllMocks();
    expect(drew).toMatchObject({ ok: true, matches: 1, playoff: "Final" });
    expect(await sizeOf(l.eventId), "the play-offs were taken off a league whose final was just drawn").toBe(2);
    expect(said).toMatchObject({ ok: false, error: HELD_DRAWN });
  });
});

describe("CONTROL: an ordinary league night", () => {
  it("two weeks named, drawn and typed: a point a match, by hand", async () => {
    const l = await league(2);
    await playWeek(prisma, doors, l, 0, byStrength);
    await playWeek(prisma, doors, l, 1, byStrength);
    expect(await points(l)).toEqual([2, 2, 0, 0]);
    expect(await places(l)).toEqual(["T1", "T1", "T3", "T3"]);
  });
});

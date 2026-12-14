import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE DESK SAYS A PAIR DID NOT TURN UP, and a club is a pair short (rulings 7 and 10, 14 Dec 2026), pressed through the real
 * actions and read off the real tables.
 *
 * By hand, in week three of `league-season-fixture.ts`: A v D, nine holes. A's second pair won 1 up, one hole to none and
 * eight halved, so it was worth 1-0, or 5-4 in holes, or 7-4 with two for the match. After three weeks A had 5.5 and D 2
 * (holes 41.5 and 22; holes and the match 52.5 and 26). Take that match out and put the absence in its place:
 *
 *   A's pair loses          match 4.5 / 3       holes 36.5 / 27       holes and match 45.5 / 33
 *   halved                  match 5 / 2.5       holes 41 / 22.5       holes and match 51 / 27.5
 *   later, or both absent   match 4.5 / 2       holes 36.5 / 18       holes and match 45.5 / 22
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setUpLeague, WEEKS, CLUBS, holesOf, BLANK } = await import("./league-season-fixture");
const { leagueTable, leagueMeetings, leagueRestingClub } = await import("@/lib/services/league");
const { drawLeagueWeek, markAbsentPair, setLeagueSettings, withdrawPair } = await import("@/app/actions/league");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { tournamentFactsFor } = await import("@/lib/services/tournament-facts");
const { leagueWeekMeetings } = await import("@/lib/domain/league-draw");
const { LeagueMeetings } = await import("@/components/LeagueMeetings");

type Row = Record<string, unknown>;
type System = "match" | "holes" | "holes-and-match" | "nassau";
const MATCH = "m2-0-1"; // A's second pair v D's, week three
const matchRow = (id = MATCH) => fake.db.Match.find((m: Row) => m.id === id)!;
const points = async (system: System, ...clubs: string[]) => {
  const { rows } = await leagueTable("e", system, 2);
  return clubs.map((c) => rows.find((r) => r.clubId === c)!.points);
};
const club = async (id: string) => (await leagueTable("e", "match", 2)).rows.find((r) => r.clubId === id)!;
const meeting = async (stageId: string, clubA: string) => (await leagueMeetings("e", stageId, "match", 2)).find((m) => m.clubAId === clubA || m.clubBId === clubA)!;
const card = async (stageId: string, clubA: string) =>
  renderToStaticMarkup(createElement(LeagueMeetings, { meetings: [await meeting(stageId, clubA)], system: "match", desk: null }));
const settings = { points: "match", matchBonus: 2, pairs: 3, playoffs: 0 };

beforeEach(() => {
  setUpLeague(fake, WEEKS.slice(0, 3));
  Object.assign(matchRow(), { holes: BLANK, scoreStatus: "pending", scoredAt: null });
});

describe("the pair that does not come to the tee", () => {
  it("loses, worth a match conceded before play over the WEEK's nine holes", async () => {
    expect(await markAbsentPair(MATCH, "s2A1")).toEqual({ ok: true });
    expect(await points("match", "A", "D")).toEqual([4.5, 3]);
    expect(await points("holes", "A", "D")).toEqual([36.5, 27]);
    expect(await points("holes-and-match", "A", "D")).toEqual([45.5, 33]);
    expect(await points("nassau", "A", "D")).toEqual([4.5, 3]);
    expect(await club("A"), "the meeting is over, 1½ each").toMatchObject({ played: 3, won: 1 });
    const row = (await teamMatchBoard("e", "s2", "Four-Ball", 100, 9)).filter((r) => ["s2A1", "s2D1"].includes(r.teamId));
    expect(row.map((r) => [r.teamId, r.played, r.wins, r.losses]).sort()).toEqual([["s2A1", 1, 0, 1], ["s2D1", 1, 1, 0]]);
  });
  it("is said on the meeting: who was missing, and who wins", async () => {
    await markAbsentPair(MATCH, "s2A1");
    const html = await card("s2", "A");
    expect(html).toContain("zz A pair 2 did not turn up. zz D pair 2 win.");
    expect(html).toContain("Didn&#x27;t turn up");
    expect(html).not.toContain("onceded");
  });
  it("halved, or nothing until it is played, where the league has chosen so", async () => {
    expect(await setLeagueSettings({ ...settings, absentPair: "halve" })).toEqual({ ok: true });
    await markAbsentPair(MATCH, "s2A1");
    expect(await points("match", "A", "D")).toEqual([5, 2.5]);
    expect(await points("holes", "A", "D")).toEqual([41, 22.5]);
    expect(await points("holes-and-match", "A", "D")).toEqual([51, 27.5]);
    expect(await card("s2", "A")).toContain("zz A pair 2 did not turn up. The match is halved.");

    expect(await markAbsentPair(MATCH, "")).toEqual({ ok: true });
    expect(await setLeagueSettings({ ...settings, absentPair: "later" })).toEqual({ ok: true });
    await markAbsentPair(MATCH, "s2A1");
    expect(await points("match", "A", "D")).toEqual([4.5, 2]);
    expect(await points("holes", "A", "D")).toEqual([36.5, 18]);
    expect(await club("A"), "still to be played").toMatchObject({ played: 2 });
    expect((await leagueTable("e", "match", 2)).unsettled).toBe(1);
  });
  it("neither pair: no points to either, Not played, and nobody waits for it", async () => {
    expect(await markAbsentPair(MATCH, "both")).toEqual({ ok: true });
    expect(await points("match", "A", "D")).toEqual([4.5, 2]);
    expect(await points("holes-and-match", "A", "D")).toEqual([45.5, 22]);
    expect(await card("s2", "A")).toContain("Not played");
    const board = (await teamMatchBoard("e", "s2", "Four-Ball", 100, 9)).filter((r) => ["s2A1", "s2D1"].includes(r.teamId));
    expect(board.map((r) => r.played)).toEqual([0, 0]);
    const round = (await tournamentFactsFor("e"))!.rounds.find((r) => r.id === "s2")!;
    expect(round.matchesOver).toBe(round.matches);
  });
  it("put back, the match is as it was before anybody was marked", async () => {
    const before = { ...matchRow() };
    await markAbsentPair(MATCH, "s2A1");
    expect(await markAbsentPair(MATCH, "")).toEqual({ ok: true });
    expect(matchRow()).toEqual(before);
    expect(await withdrawPair("s2A1"), "and the pair may still be taken out").toEqual({ ok: true });
  });
  it("while marked, neither pair can be taken out from under it", async () => {
    await markAbsentPair(MATCH, "both");
    expect(await withdrawPair("s2D1")).toMatchObject({ ok: false, error: expect.stringContaining("Put the match back") });
  });
});

describe("what is refused, in words, with nothing written", () => {
  it.each([
    ["a match with a result", "m2-0-0", "s2A0", "already has a result"],
    ["a pair from another match", MATCH, "s2C0", "not in this match"],
    ["a match that is not there", "nope", "s2A0", "not in this league"],
  ])("%s", async (_, matchId, absent, why) => {
    const before = JSON.stringify(fake.db.Match);
    expect(await markAbsentPair(matchId, absent)).toMatchObject({ ok: false, error: expect.stringContaining(why) });
    expect(JSON.stringify(fake.db.Match)).toBe(before);
  });
  it("a match with one score on a card: both pairs turned up", async () => {
    fake.add("TeamScorecard", { eventId: "e", stageId: "s2", teamId: "s2D1", playerId: "D2", strokes: JSON.stringify([5, null, null, null, null, null, null, null, null]) });
    expect(await markAbsentPair(MATCH, "s2A1")).toMatchObject({ ok: false, error: expect.stringContaining("both pairs turned up") });
  });
  it("a completed tournament", async () => {
    Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date() });
    expect(await markAbsentPair(MATCH, "s2A1")).toMatchObject({ ok: false });
    expect(matchRow().absentSide).toBe("");
  });
});

describe("the setting changed in the middle of the season", () => {
  it("judges a pair already marked in the week still going by the new answer, and a week that is over by the old", async () => {
    // Week one is over with A's first pair absent; week three has a match still to play, so it is not.
    Object.assign(matchRow("m0-0-0"), { holes: BLANK });
    await markAbsentPair("m0-0-0", "s0A0");
    await markAbsentPair(MATCH, "s2A1");
    Object.assign(matchRow("m2-0-2"), { holes: BLANK });
    expect(await setLeagueSettings({ ...settings, absentPair: "halve" })).toEqual({ ok: true });
    expect(matchRow("m0-0-0"), "week one").toMatchObject({ forfeitedBy: "s0A0", holes: BLANK });
    expect(matchRow(), "week three").toMatchObject({ forfeitedBy: "", absentSide: "s2A1", holes: JSON.stringify(Array(9).fill("H")) });
    // And put back and marked again in week one, it is still week one's answer.
    await markAbsentPair("m0-0-0", "");
    await markAbsentPair("m0-0-0", "s0A0");
    expect(matchRow("m0-0-0").forfeitedBy).toBe("s0A0");
  });
  it("an answer that is not one of the three is refused, and one left out changes nothing", async () => {
    expect(await setLeagueSettings({ ...settings, absentPair: "wins" })).toMatchObject({ ok: false });
    await setLeagueSettings({ ...settings, absentPair: "later" });
    expect(await setLeagueSettings(settings)).toEqual({ ok: true });
    expect(String(fake.db.Event[0].leagueAbsentPair)).toContain("later");
  });
});

describe("a club that put up too few pairs", () => {
  // The first meeting of the rotation, whoever it is between: X puts up three pairs and Y two.
  const [X, Y] = leagueWeekMeetings(CLUBS, 0).meetings[0];
  const shortWeek = (ev: Row = {}) => {
    setUpLeague(fake, [[`${X}${Y} ...`]], ev, false);
    fake.db.Team = fake.db.Team.filter((t: Row) => t.id !== `s0${Y}2`);
  };
  const scoreAll = () => {
    for (const m of fake.db.Match) m.holes = holesOf("E");
  };
  const SAID = `zz ${Y} have no third pair, so zz ${X} win that match.`;

  it("the draw says who wins for want of opponents, and the points wait for the week's first score", async () => {
    shortWeek();
    expect(await drawLeagueWeek("s0")).toEqual({ ok: true, matches: 2, byeClub: expect.any(String), playoff: null, unmatched: 1, short: { said: [SAID], wins: 1 } });
    expect((await club(X)).points).toBe(0);
    const html = await card("s0", X);
    expect(html).toContain(SAID);
    expect(html).toContain("No pair");
    expect(html).toContain("Unopposed");
    expect(html).not.toContain("pairs nominated");
  });
  it("then the pair has a win, in the club's table and the pairs' own", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    scoreAll(); // two halved matches: one point each, and the third pair's win
    expect([await club(X), await club(Y)]).toMatchObject([{ points: 2, played: 1, won: 1 }, { points: 1, played: 1, won: 0 }]);
    const pair = (await teamMatchBoard("e", "s0", "Four-Ball", 100, 9)).find((r) => r.teamId === `s0${X}2`);
    expect(pair).toMatchObject({ played: 1, wins: 1, points: 1 });
    expect((await leagueTable("e", "holes", 2)).rows.find((r) => r.clubId === X)!.points, "4½ and 4½, and nine").toBe(18);
  });
  it("nothing where the league has not said how many pairs a club puts up: the draw says who has no opponent", async () => {
    shortWeek({ leaguePairs: 0 });
    expect(await drawLeagueWeek("s0")).toEqual({ ok: true, matches: 2, byeClub: expect.any(String), playoff: null, unmatched: 1 });
    scoreAll();
    expect((await club(X)).points).toBe(1);
  });
  it("the resting club is named before the draw and after it, and gets nothing", async () => {
    shortWeek();
    const bye = leagueWeekMeetings(CLUBS, 0).bye!;
    expect(await leagueRestingClub("e", "s0")).toBe(`zz ${bye}`);
    await drawLeagueWeek("s0");
    scoreAll();
    expect(await leagueRestingClub("e", "s0")).toBe(`zz ${bye}`);
    expect(await club(bye)).toMatchObject({ points: 0, played: 0 });
  });
});

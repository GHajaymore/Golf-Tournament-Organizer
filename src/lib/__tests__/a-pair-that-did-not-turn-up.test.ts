import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";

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
const { drawLeagueWeek, markAbsentPair, nominatePair, setLeagueSettings, withdrawPair } = await import("@/app/actions/league");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { tournamentFactsFor } = await import("@/lib/services/tournament-facts");
const { loadEventState } = await import("@/lib/services/tournament");
const { weekViewFor } = await import("@/lib/services/week-view");
const { clearsConcession } = await import("@/lib/services/match-from-cards");
const { roundMoneyFinality } = await import("@/lib/services/expenses");
const { roundFieldFor } = await import("@/lib/services/round-field");
const { leagueWeekMeetings } = await import("@/lib/domain/league-draw");
const { LeagueMeetings } = await import("@/components/LeagueMeetings");
const { GUIDE_STEPS } = await import("@/lib/guide-steps");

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
const CLOSED = new Date("2026-12-12T21:00:00Z");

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
  it("pays its opponents the week's nine holes in the pairs' own table too", async () => {
    Object.assign(fake.db.Event[0], { leaguePoints: "holes" });
    await markAbsentPair(MATCH, "s2A1");
    expect((await teamMatchBoard("e", "s2", "Four-Ball", 100, 9)).find((r) => r.teamId === "s2D1")?.points).toBe(9);
  });
  it("the table says a walkover is in its points, its holes not counted: only where one is (ruling 7)", async () => {
    const walkover = async (system: System = "match") => (await leagueTable("e", system, 2)).walkover;
    expect(await walkover(), "CONTROL: the match still to be played").toBe(false);
    await markAbsentPair(MATCH, "s2A1");
    expect([await walkover(), await walkover("holes")]).toEqual([true, true]);
    const row = await club("D");
    await markAbsentPair(MATCH, "");
    const without = await club("D");
    expect([row.holesWon, row.holesLost], "as the line says").toEqual([without.holesWon, without.holesLost]);
    await markAbsentPair(MATCH, "both");
    expect(await walkover(), "neither pair came, so nobody walked over").toBe(false);
    await markAbsentPair(MATCH, "");
    Object.assign(matchRow(), { holes: JSON.stringify(["A", ...Array(8).fill("H")]), scoreStatus: "approved" });
    expect(await walkover(), "CONTROL: played and won").toBe(false);
    Object.assign(matchRow(), { holes: JSON.stringify(["B", ...Array(8).fill(null)]), forfeitedBy: "s2A1" });
    expect(await walkover(), "CONTROL: conceded after a hole was played, whose hole is counted").toBe(false);
  });
  it("played after all, the score takes the absence off with the result it had", async () => {
    await markAbsentPair(MATCH, "both");
    expect(await clearsConcession(MATCH)).toEqual({ forfeitedBy: "", absentSide: "" });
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
    const round = (await tournamentFactsFor("e", "2026-12-12"))!.rounds.find((r) => r.id === "s2")!;
    expect(round.matchesOver).toBe(round.matches);
  });
  it("neither pair: Home, the week's sheet, the player's own round and the round's money all say the week is done", async () => {
    // Six matches, twelve sides. Five are finished; the sixth is the one neither pair came to.
    const said = async () => {
      const state = (await loadEventState("e"))!;
      const home = state.progressOf(state.stages.find((s) => s.id === "s2")!);
      const sheet = (await weekViewFor("e", "s2"))!.sides.map((s) => s.matches!.in);
      const money = roundMoneyFinality({ cardsSigned: true, stageId: "s2", holeCount: 9, cards: [], matches: state.matches, eventCompleted: false });
      return {
        home: [home.certified, home.total],
        sheet: [sheet.filter((x) => x === true).length, sheet.filter((x) => x !== null).length],
        player: state.partOf("s2", "A2").done,
        money: [money.matchesOver, money.matchesTotal, money.final],
        owedACard: (await roundFieldFor(state, "e", "s2", []))?.size ?? 0,
      };
    };
    expect(await said(), "CONTROL: still to be played").toEqual({ home: [10, 12], sheet: [10, 12], player: false, money: [5, 6, false], owedACard: 4 });
    await markAbsentPair(MATCH, "both");
    expect(await said()).toEqual({ home: [12, 12], sheet: [12, 12], player: true, money: [6, 6, true], owedACard: 0 });
    // Score entry is a page, so its count is read in its source: the same one answer.
    expect(readSource("src/app/(app)/entry/page.tsx")).toContain("finished: own.filter((m) => matchIsDone(m, m.startHole)).length");
  });
  it("put back, the match is as it was before anybody was marked", async () => {
    const before = { ...matchRow() };
    await markAbsentPair(MATCH, "s2A1");
    expect(await markAbsentPair(MATCH, "")).toEqual({ ok: true });
    // Every column but `writeNo`, which every write moves on, so an old page cannot be taken for this one.
    expect({ ...matchRow(), writeNo: before.writeNo }).toEqual(before);
    expect(matchRow().writeNo).toBeGreaterThan(before.writeNo as number);
    expect(await withdrawPair("s2A1"), "and the pair may still be taken out").toEqual({ ok: true });
  });
  it("is not taken out of a week marked finished: its opponents would win a match nobody played", async () => {
    Object.assign(fake.db.Stage.find((s: Row) => s.id === "s2")!, { closedAt: CLOSED });
    expect(await withdrawPair("s2A1")).toEqual({ ok: false, error: "This week is finished, so no pair can be taken out. Untick “This round is finished” first, then withdraw the pair." });
    expect(fake.db.Team.some((t: Row) => t.id === "s2A1")).toBe(true);
    expect(await points("match", "A", "D")).toEqual([4.5, 2]);
    // CONTROL: unticked, it goes as it did.
    Object.assign(fake.db.Stage.find((s: Row) => s.id === "s2")!, { closedAt: null });
    expect(await withdrawPair("s2A1")).toEqual({ ok: true });
  });
  it("while marked, neither pair can be taken out from under it", async () => {
    await markAbsentPair(MATCH, "both");
    expect(await withdrawPair("s2D1")).toMatchObject({ ok: false, error: expect.stringContaining("Put the match back") });
  });
  it.each([
    ["its own", "s2A1", "A2"],
    ["its opponents'", "s2D1", "D2"],
  ])("a stroke saved on %s card while the pair is being taken out keeps the pair and its match", async (_, teamId, playerId) => {
    // The press has looked, and waits for its turn; the phone's stroke lands first. The match itself does not change.
    fake.hooks.onLock = () => {
      fake.hooks.onLock = null;
      fake.add("TeamScorecard", { eventId: "e", stageId: "s2", teamId, playerId, strokes: JSON.stringify([4, null, null, null, null, null, null, null, null]) });
    };
    try {
      expect(await withdrawPair("s2A1")).toMatchObject({ ok: false, error: expect.stringContaining("just been given a score") });
    } finally {
      fake.hooks.onLock = null;
    }
    expect(fake.db.Team.some((t: Row) => t.id === "s2A1")).toBe(true);
    expect(matchRow()).toBeDefined();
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

  it("the draw says who wins for want of opponents, and the points wait for the meeting's first score", async () => {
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
    expect((await leagueTable("e", "match", 2)).walkover, "and the table says so").toBe(true);
  });
  it("the win is worth the same in both tables, over the week's nine holes", async () => {
    shortWeek({ leaguePoints: "holes" });
    await drawLeagueWeek("s0");
    scoreAll();
    const pair = (await teamMatchBoard("e", "s0", "Four-Ball", 100, 9)).find((r) => r.teamId === `s0${X}2`);
    expect(pair?.points).toBe(9);
    expect((await leagueMeetings("e", "s0", "holes", 2))[0].unopposed.map((u) => u.points)).toEqual([9]);
  });
  it("the pair that won unopposed is not taken out once its win is in the table, and may be before", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    scoreAll();
    expect(await withdrawPair(`s0${X}2`)).toEqual({ ok: false, error: `zz ${X} pair 3 won unopposed this week, and its points are in the table.` });
    expect(await club(X), "the win stands").toMatchObject({ points: 2, won: 1 });
    expect(fake.db.Team.some((t: Row) => t.id === `s0${X}2`)).toBe(true);

    // CONTROL: the same press before anybody has scored.
    shortWeek();
    await drawLeagueWeek("s0");
    expect((await leagueTable("e", "match", 2)).walkover, "nothing scored, so nobody has won unopposed").toBe(false);
    expect(await withdrawPair(`s0${X}2`)).toEqual({ ok: true });
    expect(fake.db.Team.some((t: Row) => t.id === `s0${X}2`)).toBe(false);
  });
  it("a week marked finished with nothing played pays nobody, and its first score still does", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    Object.assign(fake.db.Stage[0], { closedAt: CLOSED });
    expect((await club(X)).points).toBe(0);
    scoreAll();
    expect((await club(X)).points).toBe(2);
  });
  it("a season completed before the rule keeps the table it published", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    scoreAll();
    Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-11T00:00:00Z") });
    expect((await club(X)).points).toBe(1);
  });

  describe("a pair named after the draw", () => {
    const teams = () => fake.db.Team.filter((t: Row) => t.stageId === "s0").length;
    /** Both clubs put up two, so nobody is waiting; X has two players spare. */
    const twoEach = async () => {
      shortWeek();
      fake.db.Team = fake.db.Team.filter((t: Row) => t.id !== `s0${X}2`);
      fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => ![`s0${X}2`, `s0${Y}2`].includes(t.teamId as string));
      await drawLeagueWeek("s0");
    };
    const add = (c: string) => nominatePair("s0", c, [`${c}4`, `${c}5`]);

    it("is refused once its meeting has a score and nobody is waiting: it would win a match nobody played", async () => {
      await twoEach();
      scoreAll();
      expect(await add(X)).toEqual({ ok: false, error: `This meeting already has a score and nobody is waiting for an opponent, so zz ${X} cannot add a pair to it.` });
      expect(teams()).toBe(4);
      expect(fake.db.TeamMember.some((t: Row) => t.playerId === `${X}4`), "nor half of it").toBe(false);
      expect((await club(X)).points).toBe(1);

      // CONTROL: the same press before anybody has scored.
      await twoEach();
      expect(await add(X)).toEqual({ ok: true });
      expect(teams()).toBe(5);
    });
    it("is refused in a week marked finished, and takes the match that is waiting once it is unticked", async () => {
      shortWeek();
      fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => t.teamId !== `s0${Y}2`);
      await drawLeagueWeek("s0");
      scoreAll();
      Object.assign(fake.db.Stage[0], { closedAt: CLOSED });
      expect(await add(Y)).toEqual({ ok: false, error: "This week is finished, so no pair can be added. Untick “This round is finished” first, then nominate the pair." });
      expect(teams()).toBe(5);
      expect((await club(X)).points, "the win stands").toBe(2);

      Object.assign(fake.db.Stage[0], { closedAt: null });
      expect(await add(Y)).toEqual({ ok: true });
      expect(fake.db.Match.filter((m: Row) => [m.teamAId, m.teamBId].includes(`s0${X}2`))).toHaveLength(1);
      expect((await club(X)).points, "it is to be played now").toBe(1);
    });
    it("the match it takes is as long as the week is now, when the holes were changed while the press waited", async () => {
      const taken = async (other: () => void) => {
        shortWeek();
        fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => t.teamId !== `s0${Y}2`);
        await drawLeagueWeek("s0");
        scoreAll();
        fake.hooks.onLock = () => {
          fake.hooks.onLock = null;
          other();
        };
        try {
          expect(await add(Y)).toEqual({ ok: true });
        } finally {
          fake.hooks.onLock = null;
        }
        return JSON.parse(fake.db.Match.find((m: Row) => [m.teamAId, m.teamBId].includes(`s0${X}2`))!.holes as string).length;
      };
      expect(await taken(() => undefined), "CONTROL: a week of nine").toBe(9);
      expect(await taken(() => void Object.assign(fake.db.Stage.find((s: Row) => s.id === "s0")!, { holes: 18 }))).toBe(18);
    });
    it("takes the match that is waiting when the first score lands while the press waits for its turn", async () => {
      const shortOfOne = async () => {
        shortWeek();
        fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => t.teamId !== `s0${Y}2`);
        await drawLeagueWeek("s0");
      };
      const waiting = () => fake.db.Match.filter((m: Row) => [m.teamAId, m.teamBId].includes(`s0${X}2`)).length;
      await shortOfOne();
      fake.hooks.onLock = () => {
        fake.hooks.onLock = null;
        scoreAll();
      };
      try {
        expect(await add(Y)).toEqual({ ok: true });
      } finally {
        fake.hooks.onLock = null;
      }
      expect(waiting()).toBe(1);

      // CONTROL: no score has landed, so the week is drawn again instead and nothing is handed out.
      await shortOfOne();
      expect(await add(Y)).toEqual({ ok: true });
      expect(waiting()).toBe(0);
    });
    it.each([0, 2])("with %i pairs asked for, one more wins nothing, so it waits and the other club's next pair plays it; and the guide says so", async (leaguePairs) => {
      await twoEach();
      Object.assign(fake.db.Event[0], { leaguePairs });
      scoreAll();
      expect(await add(X)).toEqual({ ok: true });
      expect(teams()).toBe(5);
      const late = fake.db.TeamMember.find((t: Row) => t.playerId === `${X}4`)!.teamId;
      const its = () => fake.db.Match.filter((m: Row) => [m.teamAId, m.teamBId].includes(late));
      expect(its()).toHaveLength(0);
      expect([(await club(X)).points, (await club(Y)).points], "it scores nothing").toEqual([1, 1]);
      expect(await add(Y)).toEqual({ ok: true });
      expect(its()).toHaveLength(1);
      expect([(await club(X)).points, (await club(Y)).points], "nor does being drawn").toEqual([1, 1]);

      const guide = JSON.stringify(GUIDE_STEPS);
      expect(guide).toContain("Once a meeting has a score, a pair that would win with nobody to play is refused. Any other pair waits for an opponent.");
      expect(guide).not.toContain("a pair can be added only where one is waiting");
    });
  });
  it("taking a pair out leaves one idle in each club: neither wins, and the one named again takes the match", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    for (const m of fake.db.Match) if (![m.teamAId, m.teamBId].includes(`s0${X}0`)) m.holes = holesOf("E");
    expect([(await club(X)).points, (await club(Y)).points], "a half each, and the third pair's win").toEqual([1.5, 0.5]);
    expect(await withdrawPair(`s0${X}0`)).toEqual({ ok: true });
    expect([(await club(X)).points, (await club(Y)).points]).toEqual([0.5, 0.5]);
    expect(await withdrawPair(`s0${X}2`)).toEqual({ ok: true });
    expect(await nominatePair("s0", X, [`${X}4`, `${X}5`])).toEqual({ ok: true });
    expect(fake.db.Match.filter((m: Row) => [m.teamAId, m.teamBId].includes(`s0${Y}0`))).toHaveLength(1);
  });
  it("a pair with nobody to play is not one of the sides the week waits for", async () => {
    shortWeek();
    await drawLeagueWeek("s0");
    scoreAll();
    const sides = (await weekViewFor("e", "s0"))!.sides;
    expect(sides.map((s) => [s.teamId, s.matches!.in]).sort()).toEqual(
      [[`s0${X}0`, true], [`s0${X}1`, true], [`s0${X}2`, null], [`s0${Y}0`, true], [`s0${Y}1`, true]].sort(),
    );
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

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FIVE CLUBS OVER A SEASON, AGAINST THE HAND (hunt H8, 13 Dec 2026). The points and the holes were right; six things
 * around them were not, and each has its case here: a pair taken down after it played (F1), a round of matches counted in
 * cards (F2), a report that named thirty players (F3), two clubs separated by their last meeting only (F4), the week's
 * sides placed on the cards (F5), and a conceded four-ball that said nothing (F6).
 *
 * The figures were worked on paper from the results in `league-season-fixture.ts`: a point a match and half for one level,
 * a hole a point and half for one halved, two more for the match under holes-and-match, and one point a nine-hole Nassau.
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

const { setUpLeague, WEEKS, onCards, holesOf, BLANK } = await import("./league-season-fixture");
const { leagueTable, leagueMeetings, leaguePlayoffs } = await import("@/lib/services/league");
const { withdrawPair, nominatePair } = await import("@/app/actions/league");
const { weekViewFor } = await import("@/lib/services/week-view");
const { eventReport } = await import("@/lib/services/event-report");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { tournamentFactsFor } = await import("@/lib/services/tournament-facts");
const { loadEventState } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { LeagueMeetings } = await import("@/components/LeagueMeetings");
const { MATCH_ENDINGS_FROM, RULES_CORRECTED_ON } = await import("@/lib/domain/rule-dates");
const { resultOnlyColumn, NO_NINES } = await import("@/lib/domain/result-only");

type Row = Record<string, unknown>;
type System = "match" | "holes" | "holes-and-match" | "nassau";
const SYSTEMS: System[] = ["match", "holes", "holes-and-match", "nassau"];
const matchRow = (id: string) => fake.db.Match.find((m: Row) => m.id === id)!;
const table = async (system: System = "match") => (await leagueTable("e", system, 2)).rows;
const clubIn = async (club: string) => (await table()).find((r) => r.clubId === club)!;
const line = async (system: System) => (await table(system)).map((r) => `${r.clubId} ${r.points}`).join(" ");
const COMPLETED_BEFORE = { status: "completed", completedAt: new Date(new Date(RULES_CORRECTED_ON).getTime() - 86_400_000) };

beforeEach(() => setUpLeague(fake, WEEKS));

describe("the points, against the hand", () => {
  const AFTER_THREE: Record<System, string> = {
    match: "C 5.5 A 5.5 B 2.5 E 2.5 D 2",
    holes: "C 41.5 A 41.5 E 22.5 D 22 B 18.5",
    "holes-and-match": "C 52.5 A 52.5 E 27.5 D 26 B 23.5",
    nassau: "C 5.5 A 5.5 B 2.5 E 2.5 D 2",
  };
  it.each(SYSTEMS)("after three weeks, %s: nobody absent, no two clubs met twice", async (system) => {
    setUpLeague(fake, WEEKS.slice(0, 3));
    expect(await line(system)).toBe(AFTER_THREE[system]);
  });
  it.each(SYSTEMS)("and %s gives exactly what it gave before the rules were corrected", async (system) => {
    setUpLeague(fake, WEEKS.slice(0, 3));
    const now = await table(system);
    setUpLeague(fake, WEEKS.slice(0, 3), COMPLETED_BEFORE);
    expect(now).toEqual(await table(system));
  });
  it.each([
    ["match", "A 13 B 12 C 13 D 9 E 13"],
    ["nassau", "A 13 B 12 C 13 D 9 E 13"],
    ["holes", "A 109 B 100 C 109 D 93 E 101"],
    ["holes-and-match", "A 135 B 124 C 135 D 111 E 127"],
  ] as const)("over the whole season, %s", async (system, want) => {
    const rows = await table(system);
    expect([...rows].sort((a, b) => a.clubId.localeCompare(b.clubId)).map((r) => `${r.clubId} ${r.points}`).join(" ")).toBe(want);
    expect(rows.map((r) => r.played)).toEqual([8, 8, 8, 8, 8]);
  });
});

describe("clubs that met twice are separated on both meetings (F4)", () => {
  it("three level on 13: E beat A twice, A and C won one each, C and E halved twice, so E, C, A", async () => {
    expect((await table()).slice(0, 3).map((r) => r.clubId)).toEqual(["E", "C", "A"]);
  });
  it("a season completed before the correction keeps the order it published: E, A, C on the last meetings", async () => {
    setUpLeague(fake, WEEKS, COMPLETED_BEFORE);
    expect((await table()).slice(0, 3).map((r) => r.clubId)).toEqual(["E", "A", "C"]);
  });
  it("one win each is level, so the next step decides, whichever was played last", async () => {
    // A won three matches 5&4 (15 holes), B three by a hole: 3 points each, one meeting each, and the holes are A's.
    const weeks = [["AB TTT"], ["BA WWW"]];
    const orders: string[][] = [];
    for (const played of [weeks, [...weeks].reverse()]) {
      setUpLeague(fake, played);
      orders.push((await table()).slice(0, 2).map((r) => r.clubId));
    }
    expect(orders).toEqual([["A", "B"], ["A", "B"]]);
  });
  it("and the play-off is seeded in that order", async () => {
    setUpLeague(fake, [["AB TTT"], ["BA WWW"], []], { leaguePlayoffClubs: 2 });
    expect((await leaguePlayoffs("e", "match", 2))!.rounds[0].meetings[0]).toMatchObject({ seedA: 1, clubA: "A", seedB: 2, clubB: "B" });
  });
});

describe("a pair taken down (F1)", () => {
  beforeEach(() => setUpLeague(fake, WEEKS.slice(0, 3)));
  it.each([
    ["kept by tapping", () => {}],
    ["conceded", () => Object.assign(matchRow("m0-0-0"), { holes: BLANK, forfeitedBy: "s0B0" })],
    ["given as a Final result", () => Object.assign(matchRow("m0-0-0"), { resultOnly: resultOnlyColumn(JSON.parse(holesOf("W")), NO_NINES) })],
  ])("is refused after its match was %s, and the points stand", async (_, played) => {
    played();
    expect((await clubIn("A")).points).toBe(5.5);
    const matches = fake.db.Match.length;
    expect(await withdrawPair("s0A0")).toMatchObject({ ok: false, error: expect.stringContaining("has a result") });
    expect((await clubIn("A")).points).toBe(5.5);
    expect(fake.db.Match).toHaveLength(matches);
  });
  it("is refused with a card of its own, and with a score on its opponents'", async () => {
    Object.assign(matchRow("m0-0-0"), { holes: BLANK });
    fake.add("TeamScorecard", { eventId: "e", stageId: "s0", teamId: "s0B0", playerId: "B0", strokes: JSON.stringify([4, null, null, null, null, null, null, null, null]) });
    expect(await withdrawPair("s0A0")).toMatchObject({ ok: false, error: expect.stringContaining("The pair playing zz A pair 1") });
    fake.db.TeamScorecard[0].teamId = "s0A0";
    expect(await withdrawPair("s0A0")).toMatchObject({ ok: false, error: expect.stringContaining("has a card") });
  });
  it("before play takes its match with it, so the round can finish", async () => {
    for (const m of fake.db.Match) if (m.stageId === "s2") m.holes = BLANK;
    expect(await withdrawPair("s2A0")).toEqual({ ok: true });
    for (const m of fake.db.Match) if (m.stageId === "s2") m.holes = holesOf("W");
    const round = (await tournamentFactsFor("e", "2026-12-12"))!.rounds.find((r) => r.id === "s2")!;
    expect({ matches: round.matches, over: round.matchesOver }).toEqual({ matches: 5, over: 5 });
  });
  it("and a pair named in its place once the night has begun takes the match that is waiting", async () => {
    Object.assign(matchRow("m2-0-0"), { holes: BLANK });
    expect(await withdrawPair("s2A0")).toEqual({ ok: true });
    expect(await nominatePair("s2", "A", ["A0", "A1"])).toEqual({ ok: true });
    const pair = fake.db.Team.find((t: Row) => t.stageId === "s2" && t.name === "zz A0 / zz A1")!;
    expect(fake.db.Match.filter((m: Row) => m.teamAId === pair.id)).toMatchObject([{ stageId: "s2", teamBId: "s2D0", round: 1, groupId: "car", holes: BLANK }]);
    expect(fake.db.Match.filter((m: Row) => m.stageId === "s2")).toHaveLength(6);
  });
});

describe("a round of matches is counted in matches, not in cards (F2)", () => {
  it("a week kept by tapping is played, on its own sheet and on Home and the public board", async () => {
    const view = (await weekViewFor("e", "s0"))!;
    expect({ empty: view.empty, played: view.weeks.map((w) => w.played) }).toEqual({ empty: false, played: WEEKS.map(() => true) });
    const progress = (await loadEventState("e"))!.boardProgress;
    expect({ in: progress.certified, allIn: (await liveBoard("e"))!.allIn }).toEqual({ in: progress.total, allIn: true });
  });
  it("a pair whose match was won 5&4 is in, though its card stops at the fifth", async () => {
    setUpLeague(fake, WEEKS.slice(0, 1));
    onCards(fake);
    const progress = (await loadEventState("e"))!.boardProgress;
    expect({ in: progress.certified, of: progress.total, allIn: (await liveBoard("e"))!.allIn }).toEqual({ in: 12, of: 12, allIn: true });
  });
  it("CONTROL: a match still out is not in", async () => {
    setUpLeague(fake, WEEKS.slice(0, 1));
    Object.assign(matchRow("m0-0-0"), { holes: BLANK });
    const progress = (await loadEventState("e"))!.boardProgress;
    expect({ in: progress.certified, of: progress.total }).toEqual({ in: 10, of: 12 });
  });
});

describe("the finished league's report names the club that won (F3)", () => {
  const DONE = { status: "completed", completedAt: new Date("2026-12-13T10:00:00Z") };
  it("E on 13 points, then C and A in the league's own order, then B 12 and D 9", async () => {
    setUpLeague(fake, WEEKS, DONE);
    const r = (await eventReport("e", { kind: "public" }))!;
    expect(r.first).toEqual({ names: ["zz E"], figure: "13 points" });
    expect(r.lead).toHaveLength(1);
    expect(r.lead[0].lines.map((l) => `${l.place}: ${l.names.join(", ")}, ${l.figure}`)).toEqual(["Winner: zz E, 13 points", "Second: zz C, 13 points", "Third: zz A, 13 points"]);
    expect(r.story).toEqual(["zz E won the league on 13 points. Clubs level on points are placed by the league's own order."]);
    expect(r.boardTitle).toBe("The league table");
    expect(r.rows.map((x) => `${x.place} ${x.name} ${x.cells[2]}`)).toEqual(["1 zz E 13", "2 zz C 13", "3 zz A 13", "4 zz B 12", "5 zz D 9"]);
    expect(JSON.stringify([r.lead, r.rows, r.story])).not.toContain("zz D5");
  });
  it("clubs the league's whole order leaves level are named together, and no winner is invented", async () => {
    setUpLeague(fake, [["AB WLE"]], DONE);
    const r = (await eventReport("e", { kind: "public" }))!;
    expect(r.first).toEqual({ names: ["zz A", "zz B"], figure: "1½ points" });
    expect(r.lead[0].lines[0].place).toBe("Joint winners");
  });
  it("with play-offs, the champion is who won the final, not who led the table", async () => {
    // B won the season 2-1; A won the final 3-0.
    setUpLeague(fake, [["AB LLW"], ["AB WWW"]], { ...DONE, leaguePlayoffClubs: 2 });
    const r = (await eventReport("e", { kind: "public" }))!;
    expect(r.first).toEqual({ names: ["zz A"], figure: "" });
    expect(r.story).toEqual(["zz A won the play-offs. zz B finished top of the season table on 2 points."]);
    expect(r.lead.map((g) => [g.label, g.lines[0].place, g.lines[0].names[0]])).toEqual([["Play-offs", "Champion", "zz A"], ["Season table", "First", "zz B"]]);
  });
});

describe("the week's sheet and the meeting's card", () => {
  it("places the pairs of a match night on their matches, as the leaderboard does (F5)", async () => {
    setUpLeague(fake, WEEKS.slice(0, 1));
    onCards(fake);
    // A's first pair wins five holes by a stroke, halves two, and takes 12s at the last two with the match won: 5&4, on the worse card.
    for (const c of fake.db.TeamScorecard) {
      if (c.teamId === "s0A0") c.strokes = JSON.stringify([4, 4, 4, 4, 4, 4, 4, 12, 12]);
      if (c.teamId === "s0B0") c.strokes = JSON.stringify([5, 5, 5, 5, 5, 4, 4, 4, 4]);
    }
    matchRow("m0-0-0").holes = JSON.stringify(["A", "A", "A", "A", "A", "H", "H", "B", "B"]);
    const board = await teamMatchBoard("e", "s0", "Four-Ball", 100, 9);
    const sheet = (await weekViewFor("e", "s0"))!.sides;
    for (const s of sheet) expect([s.teamId, s.position]).toEqual([s.teamId, board.find((r) => r.teamId === s.teamId)!.rank]);
    const pair = (id: string) => sheet.find((s) => s.teamId === id)!;
    expect(pair("s0A0").position!).toBeLessThan(pair("s0B0").position!);
    expect(pair("s0A0").matches).toMatchObject({ played: 1, wins: 1, losses: 0, points: 1 });
  });
  it("says a four-ball was conceded, and by whom, beside the point it gave (F6)", async () => {
    Object.assign(matchRow("m0-0-0"), { holes: BLANK, forfeitedBy: "s0A0" });
    const meetings = (await leagueMeetings("e", "s0", "match")).filter((m) => m.clubAId === "A");
    const html = renderToStaticMarkup(createElement(LeagueMeetings, { meetings, system: "match", desk: null }));
    expect(html).toContain("0.00 – 1.00");
    expect(html).toContain("Conceded");
    expect(html).toContain("zz A pair 1 conceded.");
    expect(html).not.toContain("—");
  });
  it("a pair that did not turn up has lost, whatever a phone sends for it after: in the meeting and in the pairs' table", async () => {
    // Five up with four to play, tapped onto the match once A's pair was marked missing. It is on the card, and the point is B's.
    Object.assign(matchRow("m0-0-0"), { holes: JSON.stringify(["A", "A", "A", "A", "A", null, null, null, null]) });
    const inTheMeeting = async () => (await leagueMeetings("e", "s0", "match")).flatMap((m) => m.pairings).find((p) => p.matchId === "m0-0-0")!;
    expect((await inTheMeeting()).points, "CONTROL: nobody marked, and those holes win it").toEqual([1, 0]);
    Object.assign(matchRow("m0-0-0"), { forfeitedBy: "s0A0", absentSide: "s0A0" });
    expect(await inTheMeeting()).toMatchObject({ points: [0, 1], finished: true, absence: { answer: "loses" } });
    const board = await teamMatchBoard("e", "s0", "Four-Ball", 100, 9);
    expect(board.find((r) => r.teamId === "s0A0")).toMatchObject({ played: 1, wins: 0, losses: 1, points: 0 });
  });
  it("a league completed on 20 December was read out with those holes: it keeps the point, and opened again it says why that moved (d6, 25 Dec 2026)", async () => {
    Object.assign(matchRow("m0-0-0"), { holes: JSON.stringify(["A", "A", "A", "A", "A", null, null, null, null]), forfeitedBy: "s0A0", absentSide: "s0A0" });
    const said = async () => ({
      meeting: (await leagueMeetings("e", "s0", "match")).flatMap((m) => m.pairings).find((p) => p.matchId === "m0-0-0")!.points,
      pairs: (await teamMatchBoard("e", "s0", "Four-Ball", 100, 9)).find((r) => r.teamId === "s0A0")!.points,
      corrected: (await leagueTable("e", "match", 2)).corrected,
    });
    Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-20T18:00:00Z") });
    expect(await said()).toEqual({ meeting: [1, 0], pairs: 1, corrected: [] });
    Object.assign(fake.db.Event[0], { status: "live", completedAt: null });
    expect(await said(), "opened again").toEqual({ meeting: [0, 1], pairs: 0, corrected: ["no-show"] });
    Object.assign(fake.db.Event[0], { createdAt: MATCH_ENDINGS_FROM });
    expect((await said()).corrected, "CONTROL: one set up since never showed the old point").toEqual([]);
  });
});

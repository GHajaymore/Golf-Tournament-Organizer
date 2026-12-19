import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { halved, NOT_PLAYED, won } from "./cut-fixture";
import { drawnWords } from "./drawn-words";
import { FIELD, nine, seed } from "./medal-fixture";

/**
 * A MEDAL AND MATCHES IN ONE TOURNAMENT: one first place on the report, its share card, the honours board, the season and the
 * prize list (14 Dec 2026). The report read the last round and the honours board `Event.format`, so the two named two winners.
 *
 * BY HAND. The medal, net, par 72 (`medal-fixture.ts`): b1 66, b2 and a1 68, c1 and c2 71. b2 is second on the last nine.
 * The matches: every two of a1 to a4 meet once and every match is won 10 and 8, a point each. `UP` is a4 beating the other
 * three, a3 two and a2 one; `DOWN` is the other way about. So nobody who is first in the one is first in the other.
 *
 *   a medal, then singles        the matches decide: the table of points is what the last round was played for
 *   singles, then a medal        the medal decides, by the same reading
 *   a medal, then pairs' matches the medal: a pair's match is in no player's table, so it stands alone as a scramble does
 *   either, then a final         its winner, the player he beat second, the rest from third as the rounds left them: first
 *                                against second, or two players chosen who stood there. A match for third place (third
 *                                against fourth), or between two who did not, leaves first place with whoever held it
 *   pairs' matches and a scramble nobody, whichever came last: neither places a player, and they do not add. Nor do a gross
 *                                scramble and a net one
 *   singles, then a scramble     the matches
 *   a season                     its weeks add up, the way most of the nights set up are scored; level, the first night's
 * How the event is STORED, as strokes or as matches, is none of it: the same rounds have the same winner.
 * Who met nobody in the matches holds no place and takes no number: a1, who lost all three, is fourth of the four who played.
 * The season table pays 100, 80, 65, 55 and 50 to the first five places.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/series", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));

const { championSuggestions, honoursBoard } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { eventReport, reportCardInput } = await import("@/lib/services/event-report");
const { reportCard, reportNewsLine } = await import("@/lib/domain/report-card");
const { meFor } = await import("@/lib/services/me");
const { seriesStandings, DEFAULT_POINTS_TABLE } = await import("@/lib/domain/series");
const { HonoursBoard } = await import("@/components/HonoursBoard");
const { EventReport } = await import("@/components/EventReport");
const { confirmChampion, removeFromHonours } = await import("@/app/actions/roster");
const { settleFirstPlace } = await import("@/app/actions/first-place");
const { cardsMakeTheResult, computeHighlights, decidedBy, leadersSoFar, loadEventState, resultView, titleMatch, withBoardRound } = await import("@/lib/services/tournament");
const { roundNotices } = await import("@/lib/domain/overall-rounds");
const { weekViewFor } = await import("@/lib/services/week-view");
const { standingsToWriteFrom } = await import("@/lib/services/draft-facts");
const { meetingsFor } = await import("@/lib/services/head-to-head");
const { recordAgainst } = await import("@/lib/domain/head-to-head");
const { asTheRoundsLeft, placesWithin } = await import("@/lib/domain/flight-places");
const { firstPlacesOf } = await import("@/lib/services/side-finish");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { reportStandings } = await import("@/lib/services/event-report");
const { liveBoard } = await import("@/lib/services/live-board");
const { resultsCard } = await import("@/lib/domain/results-card");
const { PlayerLeaderboard } = await import("@/components/PlayerLeaderboard");
const { firstPlaceLine } = await import("@/lib/domain/first-place");

type Kind = "medal" | "modified" | "singles" | "pairs" | "single" | "final" | "semi" | "lower" | "winners" | "third" | "scramble" | "netScramble" | "cup" | "knockout";
type Stored = "stroke" | "match";
const ROUNDS: Record<Kind, Record<string, unknown>> = {
  medal: { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
  modified: { type: "Stroke Play Round", format: "Modified Stableford", scoringBasis: "net" },
  singles: { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
  pairs: { type: "Round Robin", format: "Four-Ball", scoringBasis: "net" },
  single: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net" },
  // Two players the committee chose, or no rule kept; first against second; first against fourth, second against third, and
  // then the winners of those two.
  final: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) },
  semi: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 4 }) },
  lower: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 2, b: 3 }) },
  winners: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "stage-winners", a: "s1", b: "s2" }) },
  third: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 3, b: 4 }) },
  scramble: { type: "Stroke Play Round", format: "Scramble", scoringBasis: "gross" },
  netScramble: { type: "Stroke Play Round", format: "Scramble", scoringBasis: "net" },
  // A session of singles between two flights, and a knockout of those the rounds before it send through.
  cup: { type: "Team Session", format: "Match Play", scoringBasis: "net", lineupPublished: true },
  knockout: { type: "Bracket Stage", format: "Match Play", scoringBasis: "net" },
};
const UP = ["a4", "a3", "a2", "a1"];
const DOWN = ["a1", "a2", "a3", "a4"];
const PAIRS: [string, string][] = [["a1", "a2"], ["b1", "b2"], ["c1", "c2"]];
const DAY = new Date("2026-12-12T18:00:00Z");

/** The rounds in order, all closed, in an event stored as `stored`. The medal's cards are the fixture's own. */
type Tie = [winner: string, loser: string, row?: object];
type Ties = Partial<Record<Kind, Tie | null>>;
/** `ties`: who beat whom in a single match, 10 and 8, with what else its row holds; null where nobody has drawn it. a3 beats a4 left out. */
function tournament(stored: Stored, kinds: Kind[], o: { order?: string[]; ties?: Ties; event?: object; field?: Parameters<typeof seed>[1] } = {}) {
  seed(fake, { ...o.field, event: { format: stored, ...o.event } });
  const cards = fake.db.Scorecard;
  fake.db.Stage = [];
  fake.db.Scorecard = [];
  kinds.forEach((kind, position) => {
    const stageId = `s${position}`;
    fake.add("Stage", { id: stageId, eventId: "e", position, holes: 18, handicapAllowance: 100, closedAt: DAY, ...ROUNDS[kind] });
    const match = (a: object, round: number) => fake.add("Match", { eventId: "e", stageId, groupId: "A", round, playerAId: "", playerBId: "", holes: won("A"), scoreStatus: "approved", ...a });
    if (kind === "medal" || kind === "modified") cards.forEach((c) => fake.add("Scorecard", { ...c, id: `${stageId}-${c.playerId}`, stageId }));
    if (kind === "singles") (o.order ?? UP).forEach((a, i, all) => all.slice(i + 1).forEach((b, j) => match({ playerAId: a, playerBId: b }, i + j + 1)));
    if (kind === "cup") ["1", "2", "3", "4"].forEach((i, at) => match({ playerAId: `a${i}`, playerBId: `b${i}` }, at + 1));
    if (ROUNDS[kind].type === "Single Match Stage") {
      const tie: Tie | null = o.ties?.[kind] === undefined ? ["a3", "a4"] : (o.ties[kind] ?? null);
      if (tie) match({ playerAId: tie[0], playerBId: tie[1], ...tie[2] }, 1);
    }
    if (kind === "pairs" || kind === "scramble" || kind === "netScramble") {
      PAIRS.filter((members) => members.every((id) => fake.db.Player.some((p) => p.id === id))).forEach((members, i) => {
        const teamId = `${stageId}-t${i}`;
        fake.add("Team", { id: teamId, eventId: "e", stageId, name: `zz side ${i}`, seed: i + 1 });
        members.forEach((playerId, at) => fake.add("TeamMember", { teamId, playerId, position: at }));
        if (kind !== "pairs") fake.add("TeamScorecard", { eventId: "e", stageId, teamId, playerId: "", strokes: JSON.stringify([...nine(34 + i), ...nine(36)]) });
      });
      if (kind === "pairs") [[2, 0], [2, 1], [1, 0]].forEach(([a, b], i) => match({ teamAId: `${stageId}-t${a}`, teamBId: `${stageId}-t${b}` }, i + 1));
    }
  });
}
const finish = (on = "2026-12-14T19:00:00Z") => Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date(on) });
const state = async () => (await loadEventState("e"))!;
const report = async () => (await eventReport("e"))!;
const season = async () =>
  Object.fromEntries(seriesStandings([(await finishOrderFor("e"))!], { pointsTable: DEFAULT_POINTS_TABLE, bestOf: 0, minEvents: 0 }).map((s) => [s.memberId.slice(2), s.total]));
const prizes = async () => prizeFieldFor(await state(), { step: "play-over" });
const placed = (list: { id: string; place: number | null }[]) => list.filter((p) => p.place !== null && p.place <= 3).map((p) => `${p.place} ${p.id}`);

/** Who is first, as each reader says it. "nobody" where it names nobody. */
async function firstOnEach() {
  const said = (names: string[]) => names.join(" and ").replaceAll("zz ", "") || "nobody";
  const r = await report();
  const card = reportCard(reportCardInput({ kind: "event", report: r }), "public");
  const [pending] = await championSuggestions("o");
  const s = pending.suggestion;
  const points = await season();
  const most = Math.max(0, ...Object.values(points));
  return {
    report: said(r.first?.names ?? []),
    // Where nobody is first overall the prize list still has each flight's own.
    lead: said(r.lead.find((g) => g.label === "Overall")?.lines[0]?.names ?? []),
    shareCard: card.kind === "report" ? said(card.names ? [card.names] : []) : "private",
    honours: said(s.ok ? [s.name] : []),
    season: said(Object.keys(points).filter((id) => points[id] === most)),
    prizes: said((await prizes()).players.filter((p) => p.place === 1).map((p) => p.id)),
  };
}
/** Every place each reader gives, not the first alone: the report's table, the season's finishing order and the prize list. */
async function wholeOrder() {
  const list = (rows: { place: string | number; who: string }[]) => rows.map((r) => `${String(r.place).replace("T", "")} ${r.who.replace("zz ", "")}`).sort();
  const s = await state();
  return {
    report: list((await report()).rows.filter((r) => r.place !== "").map((r) => ({ place: r.place, who: r.name }))),
    season: list(finishingPositions(s).map((p) => ({ place: p.rank, who: p.name }))),
    prizes: list((await prizes()).players.flatMap((p) => (p.place === null ? [] : [{ place: p.place, who: p.name }]))),
  };
}
/** The leaderboard's cards about first place, as [title, words]: one at most, and the only ones that name a winner. */
const firstCards = async () => computeHighlights(resultView(await state())).map((h) => [h.title, h.text]).filter(([title]) => ["Leader", "Leaders", "Winner", "Level for first", "The final"].includes(title));
const everywhere = (who: string) => ({ report: who, lead: who, shareCard: who, honours: who, season: who, prizes: who });

describe("the last round of singles or of cards decides, whatever the event was stored as", () => {
  it.each<[Stored, Kind[], string]>([
    ["stroke", ["medal", "singles"], "a4"],
    ["match", ["medal", "singles"], "a4"],
    ["stroke", ["singles", "medal"], "b1"],
    ["match", ["singles", "medal"], "b1"],
    ["stroke", ["medal", "pairs"], "b1"],
    ["match", ["medal", "pairs"], "b1"],
    ["match", ["singles", "scramble"], "a4"],
    ["stroke", ["medal", "singles", "scramble"], "a4"],
    ["match", ["medal", "singles", "scramble"], "a4"],
    ["stroke", ["singles", "medal", "scramble"], "b1"],
    ["match", ["singles", "medal", "scramble"], "b1"],
    ["stroke", ["medal", "third"], "b1"],
    ["match", ["medal", "third"], "b1"],
    ["stroke", ["singles", "medal", "third"], "b1"],
    ["match", ["singles", "medal", "third"], "b1"],
    ["match", ["singles", "third"], "a4"],
    // a3 and a4 were not first and second on the medal, so their match was not for it.
    ["stroke", ["medal", "single"], "b1"],
    ["match", ["medal", "single"], "b1"],
    ["stroke", ["medal", "single", "scramble"], "b1"],
    ["match", ["medal", "single", "scramble"], "b1"],
    // They were on match points: a4 won the round robin and lost the final.
    ["match", ["singles", "single"], "a3"],
  ])("stored %s, %j: %s is first on every reader, and every place is the same on each", async (stored, kinds, who) => {
    tournament(stored, kinds);
    finish();
    expect(await firstOnEach()).toEqual(everywhere(who));
    const order = await wholeOrder();
    expect(order.season, "CONTROL: four met in the matches, twelve have a medal card").toHaveLength(who.startsWith("a") ? 4 : 12);
    expect([order.report, order.prizes]).toEqual([order.season, order.season]);
  });

  it("a medal, then singles: the points of the season and the flights are the matches', and nobody who played none has a place", async () => {
    tournament("stroke", ["medal", "singles"]);
    finish();
    expect(await season()).toEqual({ a4: 100, a3: 80, a2: 65, a1: 55 });
    const r = await report();
    expect([r.columns, r.movement]).toEqual([["Played", "Points"], null]);
    expect(r.rows.slice(0, 3).map((x) => x.name)).toEqual(["zz a4", "zz a3", "zz a2"]);
    // He lost all three. Eight others met nobody: they hold no place and take no number, so he is fourth of four, as the season says.
    expect(r.rows.find((x) => x.name === "zz a1")!.place).toBe("4");
    // Flights B and C met nobody: all eight were called first in them.
    expect(r.flights.map((f) => [f.label, f.names])).toEqual([["Flight A", ["zz a4"]]]);
    const p = await prizes();
    expect(placed(p.players)).toEqual(["1 a4", "2 a3", "3 a2"]);
    expect(p.players.find((x) => x.id === "a1")!.place).toBe(4);
    expect(p.players.filter((x) => /^[bc]/.test(x.id)).every((x) => x.place === null)).toBe(true);
    expect(p.flights.map((f) => placed(f.players))).toEqual([["1 a4", "2 a3", "3 a2"], [], []]);
  });

  it("a place on match points is never said to be won on a countback of the medal's cards", async () => {
    // a2 and a1 are level on 68 in the medal and a2 has the better last nine. He is first on match points, having beaten everybody.
    const field: [string, string, number, number, number, number][] = [["a1", "", 1, 4, 34, 38], ["a2", "", 1, 4, 38, 34], ["a3", "", 1, 4, 40, 40], ["a4", "", 1, 4, 42, 42]];
    tournament("stroke", ["medal", "singles", "scramble"], { order: ["a2", "a1", "a3", "a4"], field: { flights: [], field } });
    finish();
    expect((await report()).lead[0].lines.map((l) => [l.names.join(), l.how])).toEqual([["zz a2", ""], ["zz a1", ""], ["zz a3", ""]]);
  });

  it("singles, then a medal: the season is the medal's, countback and all", async () => {
    tournament("match", ["singles", "medal"]);
    finish();
    expect(await season()).toMatchObject({ b1: 100, b2: 80, a1: 65, c1: 55, c2: 50 });
    expect(placed((await prizes()).players)).toEqual(["1 b1", "2 b2", "3 a1"]);
    expect((await prizes()).byScore.net!.find((x) => x.id === "b1")!.place).toBe(1);
  });

  it("the board a club sends opens on the table the report reads, and nothing under either calls the medal the result", async () => {
    tournament("stroke", ["medal", "singles", "scramble"]);
    finish();
    const board = (await liveBoard("e"))!;
    expect(reportStandings(board).rows[0].name).toBe("zz a4");
    expect([board.totalNote, (await report()).totalNote]).toEqual(["", ""]);
    tournament("stroke", ["medal", "scramble"]);
    finish();
    expect((await report()).totalNote, "CONTROL: the medal is the result").toContain("The overall result is Round 1's");
  });

  it("two cut out of the second round robin hold no place in it, though they brought points forward", async () => {
    // Round 1: a4 three wins, a3 two, a2 one, a1 none. The first two go through with their points, and a4 wins again. a2 brought
    // two points forward and was cut: he is in no place of the table that decides it.
    tournament("match", ["singles", "singles"]);
    Object.assign(fake.db.Stage[1], { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, carryForwardEnabled: true, carryForwardPct: 100 });
    fake.db.Match = fake.db.Match.filter((m) => m.stageId === "s0" || (m.playerAId === "a4" && m.playerBId === "a3"));
    finish();
    expect(await wholeOrder()).toEqual({ report: ["1 a4", "2 a3"], season: ["1 a4", "2 a3"], prizes: ["1 a4", "2 a3"] });
  });

  it("CONTROL: one completed before the line keeps the season it was published in, and scores again once it is made final again", async () => {
    tournament("match", ["singles", "medal"]);
    finish("2026-12-11T19:00:00Z");
    expect(await season()).toEqual({ a4: 100, a3: 80, a2: 65, a1: 55 });
    finish();
    expect((await season()).b1).toBe(100);
  });
});

describe("how the event is stored changes nothing on any reader", () => {
  /** What each screen says of an event: its winner, every place, the board and its line, the picture, a phone, a message, the prizes for a score. */
  const everyReader = async () => {
    const order = await wholeOrder();
    const board = (await liveBoard("e"))!;
    const onPhone = async (id: string) => {
      const s = (await meFor(await state(), `${id}@example.invalid`)).standing;
      return [s?.position ?? "", s?.flightPlace ?? ""];
    };
    const p = await prizes();
    return {
      first: await firstOnEach(),
      order,
      points: await season(),
      board: [board.isStroke, board.totalNote, ...board.rows.slice(0, 4).map((r) => `${r.rank} ${r.name}`)],
      picture: resultsCard(board as unknown as Parameters<typeof resultsCard>[0], "public", "zz club"),
      phones: [await onPhone("b1"), await onPhone("a4")],
      message: standingsToWriteFrom(resultView(await state()), 3).lines,
      byScore: [placed(p.byScore.gross ?? []), placed(p.byScore.net ?? [])],
      byFlight: p.flights.map((f) => placed(f.players)),
      movement: (await report()).movement,
    };
  };
  const A_THIRD: Tie = ["b1", "a3"];

  it.each<[Kind[], string, Ties, object]>([
    // The leader won a match the committee named against a3, who was not second; or lost it, and nothing says what it was for.
    [["medal", "single"], "b1", { single: A_THIRD }, {}],
    [["medal", "single"], "nobody", { single: ["a3", "b1"] }, {}],
    [["medal", "third"], "b1", {}, {}],
    [["singles", "medal", "third"], "b1", {}, {}],
    [["medal", "pairs"], "b1", {}, {}],
    [["medal", "singles", "pairs"], "b1", {}, {}],
    [["singles", "medal", "scramble"], "b1", {}, {}],
    [["medal", "final"], "b2", { final: ["b2", "b1"] }, {}],
    [["medal", "singles", "singles"], "a4", {}, {}],
    [["singles", "scramble"], "a4", {}, {}],
    [["pairs", "scramble"], "nobody", {}, {}],
    // A season: most of its nights, and level the first night's.
    [["medal", "medal", "singles"], "b1", {}, { standingsOver: "season" }],
    [["singles", "singles", "medal"], "a4", {}, { standingsOver: "season" }],
    [["medal", "singles"], "b1", {}, { standingsOver: "season" }],
    [["singles", "medal"], "a4", {}, { standingsOver: "season" }],
  ])("%j: %s", async (kinds, who, ties, event) => {
    const said = [];
    for (const stored of ["stroke", "match"] as const) {
      tournament(stored, kinds, { ties, event });
      const before = [(await liveBoard("e"))!.totalNote, (await report()).first?.names ?? []];
      finish();
      said.push({ before, ...(await everyReader()) });
    }
    expect(said[0].first).toEqual(everywhere(who));
    expect(said[1]).toEqual(said[0]);
  });

  it("stored as matches, a medal and then a match that is for nothing: the medal's places, its points, and best gross and best net", async () => {
    tournament("match", ["medal", "third"]);
    finish();
    // Net: b1 66; b2 and a1 68, b2 on the last nine; c1 and c2 71, c1 on the last nine. Gross: a1 70, a2 77, b1 78.
    expect((await wholeOrder()).report.filter((r) => /^[1-5] /.test(r))).toEqual(["1 b1", "2 b2", "3 a1", "4 c1", "5 c2"]);
    // All twelve have a medal card, so all twelve have a place and its points. Net, from sixth: b3 and b4, the same card off the
    // same handicap, 72, sharing sixth and seventh (45 and 40, so 42.5 each); a2 73, a3 74, a4 75, c3 76, c4 78.
    expect(await season()).toEqual({ b1: 100, b2: 80, a1: 65, c1: 55, c2: 50, b3: 42.5, b4: 42.5, a2: 36, a3: 32, a4: 29, c3: 26, c4: 24 });
    const p = await prizes();
    expect([placed(p.byScore.gross!), placed(p.byScore.net!)]).toEqual([["1 a1", "2 a2", "3 b1"], ["1 b1", "2 b2", "3 a1"]]);
    expect(await confirmChampion("e")).toEqual({ ok: true, championName: "zz b1" });
  });

  it.each(["stroke", "match"] as const)("stored %s, two medals and then a match: their total, whose leader led neither", async (stored) => {
    tournament(stored, ["medal", "medal", "third"]);
    // Round 1, net: b1 66, b2 and a1 68, c1 71. Round 2: c1 goes round in 82 off 20, 62; a1 in 66 off 2, 64; b1 in 87 off 12, 75.
    // Together: a1 132, c1 133, b2 136, b1 141.
    const second = (id: string, out: number, back: number) => Object.assign(fake.db.Scorecard.find((c) => c.stageId === "s1" && c.playerId === id)!, { strokes: JSON.stringify([...nine(out), ...nine(back)]) });
    second("c1", 41, 41);
    second("a1", 33, 33);
    second("b1", 44, 43);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a1"));
    expect((await wholeOrder()).report.filter((r) => /^[1-4] /.test(r))).toEqual(["1 a1", "2 c1", "3 b2", "4 b1"]);
  });

  it("CONTROL: one completed before the line keeps what it was published with, which is how it was stored", async () => {
    tournament("match", ["medal", "third"]);
    finish("2026-12-11T19:00:00Z");
    expect(await season()).toEqual({});
    finish();
    expect((await season()).b1, "made final since").toBe(100);
  });

  it("the week sheet adds up what decides the rounds so far: match points after the matches, cards after the medal", async () => {
    const after = async (round: string) => {
      const w = (await weekViewFor("e", round))!;
      return [w.standings[0]?.name ?? "", w.standings[0]?.value ?? null, w.standingsIncludeThisWeek];
    };
    for (const stored of ["stroke", "match"] as const) {
      tournament(stored, ["singles", "medal"]);
      // Three matches won at two points each, and the medal's 78 gross less twelve.
      expect([await after("s0"), await after("s1")], stored).toEqual([["zz a4", 6, true], ["zz b1", 66, true]]);
      // A season, one night each: the first night's way. The other night is under the season as it stood.
      tournament(stored, ["singles", "medal"], { event: { standingsOver: "season" } });
      expect([await after("s0"), await after("s1")], `${stored}, a season of matches`).toEqual([["zz a4", 6, true], ["zz a4", 6, false]]);
      tournament(stored, ["medal", "singles"], { event: { standingsOver: "season" } });
      expect([await after("s0"), await after("s1")], `${stored}, a season of medals`).toEqual([["zz b1", 66, true], ["zz b1", 66, false]]);
    }
  });
});

/** Takes the matches of these rounds away and opens them: nights set up and not played. */
const notPlayed = (...rounds: number[]) => {
  const ids = rounds.map((i) => `s${i}`);
  fake.db.Match = fake.db.Match.filter((m) => !ids.includes(m.stageId as string));
  rounds.forEach((i) => Object.assign(fake.db.Stage[i], { closedAt: null }));
};
const SEASON_OF = { event: { standingsOver: "season" } };

describe.each(["stroke", "match"] as const)("what decides a season is asked of the nights set up, the event stored %s", (stored) => {
  it("a medal night being played in a season of matches opens the board on its own table, and Overall is the match points", async () => {
    tournament(stored, ["singles", "singles", "medal"], SEASON_OF);
    Object.assign(fake.db.Stage[2], { closedAt: null });
    const open = (await liveBoard("e"))!;
    // The medal: b1 goes round in 78 off 12, 66. The matches: a4 won all three.
    expect([open.shownStageId, open.isStroke, open.rows[0].name]).toEqual(["s2", true, "zz b1"]);
    expect(open.ownResult).toBe("Round 3, Medal (net). Own result, not in the total.");
    const overall = (await liveBoard("e", "overall"))!;
    expect([overall.isStroke, overall.rows[0].name, overall.ownResult]).toEqual([false, "zz a4", ""]);
    // The list of rounds on the board has it too, first, and stands on what is shown: the medal, the season, or a night by name.
    const night = (await liveBoard("e", "s1"))!;
    expect(open.rounds.map((r) => r.stageId)).toEqual(["overall", "s0", "s1", "s2"]);
    expect([overall.shownStageId, overall.roundLabel, night.shownStageId, night.rows[0].name]).toEqual(["overall", "Overall", "s1", "zz a4"]);
    // CONTROL: the night over, the board is the season's again, and nothing over it speaks of a round of its own.
    Object.assign(fake.db.Stage[2], { closedAt: DAY });
    const after = (await liveBoard("e"))!;
    expect([after.isStroke, after.rows[0].name, after.ownResult, after.shownStageId]).toEqual([false, "zz a4", "", "overall"]);
  });

  it("the list of rounds offers no Overall before a match is won, nor in a season with no night on cards", async () => {
    const offered = async () => (await liveBoard("e"))!.rounds.some((r) => r.stageId === "overall");
    tournament(stored, ["medal", "singles", "singles"], SEASON_OF);
    expect(await offered(), "CONTROL: matches won").toBe(true);
    expect((await liveBoard("e"))!.shownStageId, "a match night is the season as it moves").toBe("overall");
    notPlayed(1, 2);
    expect(await offered(), "the medal alone").toBe(false);
    tournament(stored, ["singles", "singles", "scramble"], SEASON_OF);
    expect(await offered(), "no night on cards of a player's own").toBe(false);
  });

  it("CONTROL: the same three rounds as one tournament: the medal is the last round and decides, so it is not a round of its own", async () => {
    tournament(stored, ["singles", "singles", "medal"]);
    Object.assign(fake.db.Stage[2], { closedAt: null });
    const open = (await liveBoard("e"))!;
    expect([open.isStroke, open.rows[0].name, open.ownResult]).toEqual([true, "zz b1", ""]);
    expect(open.rounds.map((r) => r.stageId), "one medal is its own total").toEqual(["s0", "s1", "s2"]);
  });

  it("picked by itself, a medal night of a season of matches shows its own table, not the medals added up", async () => {
    tournament(stored, ["singles", "singles", "singles", "medal", "medal"], SEASON_OF);
    const picked = withBoardRound(await state(), "s3");
    // One round of 66, and not the two nights' 132.
    expect(picked.strokeStandings[0]).toMatchObject({ player: { id: "b1" }, net: 66 });
  });

  it("CONTROL: the week sheet of an event completed before the line keeps the table it was published with", async () => {
    tournament("match", ["singles", "medal"]);
    const after = async () => {
      const [first] = (await weekViewFor("e", "s1"))!.standings;
      return [first?.name ?? "", first?.value ?? null];
    };
    finish("2026-12-11T19:00:00Z");
    expect(await after()).toEqual(["zz a4", 6]);
    finish();
    expect(await after(), "made final since").toEqual(["zz b1", 66]);
  });

  it("ten weeks, the first a medal and nine of matches: the medal's table after week 1, then match points", async () => {
    const weeks: Kind[] = ["medal", ...Array<Kind>(9).fill("singles")];
    const after = async (round: string) => {
      const w = (await weekViewFor("e", round))!;
      return [w.standings[0]?.name ?? "", w.standings[0]?.value ?? null];
    };
    // Three weeks played. b1 is round in 66 net; a4 wins three matches, two points each, and no week carries into the next.
    for (const event of [{ standingsOver: "season" }, {}]) {
      tournament(stored, weeks, { event });
      notPlayed(3, 4, 5, 6, 7, 8, 9);
      expect([await after("s0"), await after("s1"), await after("s2")], JSON.stringify(event)).toEqual([["zz b1", 66], ["zz a4", 6], ["zz a4", 6]]);
    }
    // The other way about: a night of matches and nine of medals. From the first medal the season is its cards: 66, then 132.
    tournament(stored, ["singles", ...Array<Kind>(9).fill("medal")], SEASON_OF);
    fake.db.Scorecard = fake.db.Scorecard.filter((c) => ["s1", "s2"].includes(c.stageId as string));
    notPlayed(3, 4, 5, 6, 7, 8, 9);
    expect([await after("s0"), await after("s1"), await after("s2")]).toEqual([["zz a4", 6], ["zz b1", 66], ["zz b1", 132]]);
  });

  it("the season's leader is the matches' from their first night, and a season ended early counts only the nights that were played", async () => {
    tournament(stored, ["medal", "singles", "singles", "singles", "singles", "singles"], SEASON_OF);
    notPlayed(2, 3, 4, 5);
    // Five of the six are matches. Asked of the two played, one each, it was the first night's way, the medal.
    expect((await liveBoard("e", "overall"))!.rows[0].name).toBe("zz a4");
    finish();
    // Made final with four of them never played: one night of each is left, and level is the first night's.
    expect(await firstOnEach()).toEqual(everywhere("b1"));
  });

  it("six match nights and a medal make a league, and its report is not of one round", async () => {
    tournament(stored, [...Array<Kind>(6).fill("singles"), "medal"], SEASON_OF);
    finish();
    const r = await report();
    expect([r.kind, r.first?.names]).toEqual(["league", ["zz a4"]]);
    // CONTROL: one night of matches is a match, whatever else was set up.
    tournament(stored, ["singles"]);
    finish();
    expect((await report()).kind).toBe("match");
  });
});

describe.each(["stroke", "match"] as const)("what is said of a total of the cards, the event stored %s", (stored) => {
  const MEDAL_IS_IT = "The overall result is Round 1's (Medal, net). Round 2 (Modified Stableford) has its own result.";
  const notices = async () => {
    const s = await state();
    return [cardsMakeTheResult(s), roundNotices(s.stages, s.overallRounds).size > 0];
  };

  it("nothing on Rounds where the rounds set up are decided on match points, and all of it where the cards decide", async () => {
    tournament(stored, ["singles", "singles", "singles", "medal", "modified"], SEASON_OF);
    expect(await notices(), "a season of matches").toEqual([false, true]);
    tournament(stored, ["medal", "modified", "singles"]);
    notPlayed(2);
    expect(await notices(), "a tournament its matches will end").toEqual([false, true]);
    tournament(stored, ["singles", "medal", "modified"]);
    expect(await notices(), "CONTROL: a tournament its cards end").toEqual([true, true]);
    tournament(stored, ["medal", "modified"], SEASON_OF);
    expect(await notices(), "CONTROL: a season of cards").toEqual([true, true]);
  });

  it("a medal is not called the result under week 1, or under the board, before the matches that will decide it", async () => {
    const said = async () => [(await weekViewFor("e", "s0"))!.totalNote, (await liveBoard("e"))!.totalNote];
    tournament(stored, ["medal", "modified", "singles"]);
    notPlayed(2);
    expect(await said()).toEqual(["", ""]);
    tournament(stored, ["medal", "modified"]);
    expect(await said(), "CONTROL: nothing comes after them").toEqual([MEDAL_IS_IT, MEDAL_IS_IT]);
    // Made final without the matches: the rounds that were played are the tournament, and the medal is its result.
    tournament(stored, ["medal", "modified", "singles"]);
    notPlayed(2);
    finish();
    expect(await said(), "CONTROL: the matches never played").toEqual([MEDAL_IS_IT, MEDAL_IS_IT]);
  });

  it("nothing calls a medal the result where a knockout will decide, before its draw or after its final", async () => {
    const said = async () => [cardsMakeTheResult(await state()), (await liveBoard("e"))!.totalNote];
    const FOUR = { qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" };
    tournament(stored, ["medal", "modified", "knockout"], { event: FOUR });
    Object.assign(fake.db.Stage[2], { closedAt: null });
    expect(await said(), "before the draw").toEqual([false, ""]);
    tournament(stored, ["medal", "modified", "knockout"], { event: { ...FOUR, bracketDraw: JSON.stringify(["b1", "b2", "a1", "c1"]) } });
    for (const [key, winnerId] of [["winners-0-0", "c1"], ["winners-0-1", "a1"], ["winners-1-0", "a1"]]) fake.add("BracketWinner", { eventId: "e", key, winnerId, result: "3&2" });
    expect(await said(), "the final won").toEqual([false, ""]);
    tournament(stored, ["medal", "modified"]);
    expect(await said(), "CONTROL: no knockout").toEqual([true, MEDAL_IS_IT]);
  });
});

describe.each(["stroke", "match"] as const)("who leads, for the tee sheet, the event stored %s", (stored) => {
  const leaders = async () => leadersSoFar(await state()).filter((p) => p.position <= 4).map((p) => `${p.position} ${p.playerId}`);
  it("the medal's order while only the medal has been played, the matches' once they have, and nobody before either", async () => {
    tournament(stored, ["medal", "singles"]);
    expect(await leaders()).toEqual(["1 a4", "2 a3", "3 a2", "4 a1"]);
    notPlayed(1);
    expect(await leaders()).toEqual(["1 b1", "2 b2", "3 a1", "4 c1"]);
    fake.db.Scorecard = [];
    expect(await leaders()).toEqual([]);
    // CONTROL: the medal last, it is the medal's.
    tournament(stored, ["singles", "medal"]);
    expect(await leaders()).toEqual(["1 b1", "2 b2", "3 a1", "4 c1"]);
  });
});

describe("what decides its own event is not moved by a medal in it, whichever way the event is stored", () => {
  const TWO_TEAMS = { flights: ["A", "B"], field: FIELD.filter(([, flight]) => flight !== "C") };

  it.each<[Stored, Kind[]]>([
    ["stroke", ["cup", "medal"]],
    ["match", ["cup", "medal"]],
    ["stroke", ["cup", "medal", "scramble"]],
    ["match", ["cup", "medal", "scramble"]],
    ["stroke", ["medal", "cup", "scramble"]],
    ["match", ["medal", "cup", "scramble"]],
  ])("a team cup stored %s, %j: the board opens on the cup, and its team is the champion", async (stored, kinds) => {
    tournament(stored, kinds, { field: TWO_TEAMS });
    const session = `s${kinds.indexOf("cup")}`;
    const board = (await liveBoard("e"))!;
    expect([board.shownStageId, board.isStroke, board.ownResult, board.totalNote]).toEqual([session, false, "", ""]);
    // The medal is one press away, and is the medal.
    const medal = (await liveBoard("e", `s${kinds.indexOf("medal")}`))!;
    expect([medal.isStroke, medal.rows[0].name]).toEqual([true, "zz b1"]);
    expect(cardsMakeTheResult(await state()), "no total of cards is announced in a cup").toBe(false);
    finish();
    expect((await liveBoard("e"))!.shownStageId, "and once it is over").toBe(session);
    // A wins every one of the four matches.
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ ok: true, name: "A" });
  });

  it.each(["stroke", "match"] as const)("stored %s, a medal being played beside a team cup: the board opens on the medal, and on the cup once it is closed", async (stored) => {
    tournament(stored, ["cup", "medal"], { field: TWO_TEAMS });
    Object.assign(fake.db.Stage[1], { closedAt: null });
    const open = (await liveBoard("e"))!;
    expect([open.shownStageId, open.isStroke, open.rows[0].name, open.totalNote]).toEqual(["s1", true, "zz b1", ""]);
    // CONTROL: over, the cup again; and open with no card on it yet, nobody is playing it.
    Object.assign(fake.db.Stage[1], { closedAt: DAY });
    expect((await liveBoard("e"))!.shownStageId).toBe("s0");
    Object.assign(fake.db.Stage[1], { closedAt: null });
    fake.db.Scorecard = [];
    expect((await liveBoard("e"))!.shownStageId).toBe("s0");
  });

  it.each(["stroke", "match"] as const)("CONTROL: stored %s, a cup with no session played opens on the medal, and so does an event that is no cup", async (stored) => {
    tournament(stored, ["cup", "medal"], { field: TWO_TEAMS });
    notPlayed(0);
    expect((await liveBoard("e"))!.shownStageId).toBe("s1");
    tournament(stored, ["medal", "scramble"], { field: TWO_TEAMS });
    expect((await liveBoard("e"))!.shownStageId).toBe("s0");
  });

  /** What the readers of a result say, for the same rounds stored each way. */
  const eachWay = async (set: (stored: Stored) => void) => {
    const said = [];
    for (const stored of ["stroke", "match"] as const) {
      set(stored);
      const live = [decidedBy(await state()), (await liveBoard("e"))!.totalNote];
      finish();
      said.push({ live, first: await firstOnEach(), order: await wholeOrder(), points: await season() });
    }
    return said;
  };

  it("a knockout the medal leads to: its final names the champion", async () => {
    const [strokes, matches] = await eachWay((stored) => {
      tournament(stored, ["medal", "knockout"], { event: { qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", bracketDraw: JSON.stringify(["b1", "b2", "a1", "c1"]) } });
      // The first four of the medal. First against fourth and second against third; c1 and a1 win, and then a1.
      for (const [key, winnerId] of [["winners-0-0", "c1"], ["winners-0-1", "a1"], ["winners-1-0", "a1"]]) fake.add("BracketWinner", { eventId: "e", key, winnerId, result: "3&2" });
    });
    expect([strokes.live, strokes.first.report, strokes.first.honours, strokes.first.season]).toEqual([["table", ""], "a1", "a1", "a1"]);
    expect(matches).toEqual(strokes);
  });

  it("a league with its own points, and a night of each", async () => {
    const [strokes, matches] = await eachWay((stored) => tournament(stored, ["singles", "medal"], { event: { leaguePoints: "match" } }));
    expect(strokes.live).toEqual(["table", ""]);
    expect(matches).toEqual(strokes);
  });
});

describe("first place level on the medal that ends an event of matches", () => {
  // a1 and a2 have the same card and the same handicap: 72 less 4, and level on every step of a countback.
  const level = () =>
    tournament("match", ["singles", "medal"], {
      order: ["a4", "a3", "a2", "a1"],
      field: { flights: [], field: [["a1", "", 1, 4, 36, 36], ["a2", "", 1, 4, 36, 36], ["a3", "", 1, 4, 40, 40], ["a4", "", 1, 4, 42, 42]] },
    });

  it("they share it, on every reader", async () => {
    level();
    expect((await firstPlacesOf(await state())).map(firstPlaceLine)).toEqual(["zz a1 and zz a2 share first place."]);
    finish();
    const r = await report();
    expect([r.first!.names, r.lead[0].lines[0].place]).toEqual([["zz a1", "zz a2"], "Joint winners"]);
    expect(await season()).toEqual({ a1: 90, a2: 90, a3: 65, a4: 55 });
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ ok: false, reason: "shared" });
  });

  it("a play-off is recorded for it, and its winner is first on every reader", async () => {
    level();
    expect(await settleFirstPlace([{ groupId: "", winnerId: "a2", endedAt: "2nd extra hole" }])).toEqual({ ok: true });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a2"));
    expect(await season()).toEqual({ a2: 100, a1: 80, a3: 65, a4: 55 });
    expect(renderToStaticMarkup(<HonoursBoard board={await honoursBoard("o")} pending={await championSuggestions("o")} canEdit />).replace(/<!-- -->/g, "")).toContain("Won by <b>zz a2</b>, who won the play-off.");
    expect(await confirmChampion("e", "a2")).toEqual({ ok: true, championName: "zz a2" });
    expect(fake.db.HonoursEntry[0].note).toBe("Won the play-off at the 2nd extra hole");
  });

  it("two level on a medal the matches came after are asked for no play-off", async () => {
    tournament("stroke", ["medal", "singles"], { field: { flights: [], field: [["a1", "", 1, 4, 36, 36], ["a2", "", 1, 4, 36, 36], ["a3", "", 1, 4, 40, 40], ["a4", "", 1, 4, 42, 42]] } });
    expect(await firstPlacesOf(await state())).toEqual([]);
    tournament("stroke", ["medal"], { field: { flights: [], field: [["a1", "", 1, 4, 36, 36], ["a2", "", 1, 4, 36, 36]] } });
    expect(await firstPlacesOf(await state()), "CONTROL").toHaveLength(1);
  });
});

describe("level on match points, which Results cannot settle", () => {
  // a4 and a3 halve their own match and win the other two 10 and 8: two and a half points each, and nothing apart.
  it.each<[Stored, Kind[]]>([["stroke", ["medal", "singles"]], ["match", ["singles", "scramble"]], ["stroke", ["medal", "singles", "scramble"]]])("stored %s, %j: the committee still chooses on the honours board", async (stored, kinds) => {
    tournament(stored, kinds);
    fake.db.Match.find((m) => m.playerAId === "a4" && m.playerBId === "a3")!.holes = halved;
    finish();
    const [pending] = await championSuggestions("o");
    expect(pending.suggestion).toMatchObject({ ok: false, reason: "tied" });
    expect(await confirmChampion("e", "a3")).toMatchObject({ ok: true, championName: "zz a3" });
  });
});

describe("rounds that make no total", () => {
  it.each<[Stored, Kind[]]>([
    ["stroke", ["pairs", "scramble"]],
    ["match", ["pairs", "scramble"]],
    ["match", ["scramble", "pairs"]],
    // Gross and net, and each side's card is its own: they do not add.
    ["stroke", ["scramble", "netScramble"]],
    ["match", ["scramble", "netScramble"]],
  ])("stored %s, %j: nobody is first anywhere, and the page says why", async (stored, kinds) => {
    tournament(stored, kinds);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect(await season()).toEqual({});
    // The board keeps its order for the screen, and the report prints no table of places for it: nobody holds one.
    expect(reportStandings((await liveBoard("e"))!).rows, "the report prints a table of places for rounds that make no total").toEqual([]);
    const p = await prizes();
    expect([p.players.length, p.players.every((x) => x.place === null), p.flights.every((f) => f.players.every((x) => x.place === null))]).toEqual([12, true, true]);
    expect(await confirmChampion("e")).toEqual({ ok: false, error: "Nobody has a place on Results, so nobody can be named." });
    const r = await report();
    expect(r.totalNote).toContain("No total: the rounds are scored in different ways. Each round has its own result.");
    expect(renderToStaticMarkup(<EventReport report={r} embedded />)).toContain("No total: the rounds are scored in different ways.");
  });
});

/**
 * A FINAL BETWEEN THE TWO AT THE TOP NAMES ITS WINNER (14 Dec 2026). By hand: the round robin leaves a4, a3, a2, a1 on three
 * wins, two, one and none, and a3 beats a4 in the final. The medal leaves b1, b2, a1, c1, c2, and b2 beats b1.
 */
describe("a round robin or a medal, and then a final", () => {
  const LOST: Ties = { final: ["b2", "b1"] };

  it.each<[Stored, Kind[]]>([["match", ["singles", "final"]], ["stroke", ["singles", "final"]], ["match", ["singles", "final", "third"]], ["match", ["singles", "final", "scramble"]], ["match", ["medal", "singles", "final"]]])(
    "stored %s, %j: a3 is first on every reader, a4 second and the rest behind them",
    async (stored, kinds) => {
      tournament(stored, kinds, { ties: { third: ["a1", "a2"] } });
      finish();
      expect(await firstOnEach()).toEqual(everywhere("a3"));
      const order = ["1 a3", "2 a4", "3 a2", "4 a1"];
      expect(await wholeOrder()).toEqual({ report: order, season: order, prizes: order });
      expect(await season()).toEqual({ a3: 100, a4: 80, a2: 65, a1: 55 });
    },
  );

  it.each<[Stored, Kind[]]>([["stroke", ["medal", "final"]], ["match", ["medal", "final"]], ["match", ["singles", "medal", "final"]], ["stroke", ["medal", "final", "scramble"]]])(
    "stored %s, %j: b2 is first on every reader and b1, who had the best medal, second",
    async (stored, kinds) => {
      tournament(stored, kinds, { ties: LOST });
      finish();
      expect(await firstOnEach()).toEqual(everywhere("b2"));
      expect(await season()).toMatchObject({ b2: 100, b1: 80, a1: 65, c1: 55, c2: 50 });
      const order = await wholeOrder();
      expect([order.season.length, order.report, order.prizes]).toEqual([12, order.season, order.season]);
    },
  );

  it("CONTROL: the medal's leader wins his final, and nobody moves", async () => {
    tournament("stroke", ["medal", "final"], { ties: { final: ["b1", "b2"] } });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
    expect(await season()).toMatchObject({ b1: 100, b2: 80, a1: 65 });
    // b2 and a1 were level on 68 and the last nine parted them: b2 is second for the final he played, and not on countback.
    expect((await report()).lead[0].lines[1]).toMatchObject({ place: "Second", names: ["zz b2"], how: "lost the final" });
  });

  it("level on the medal, the final settles the tournament's first place and a flight may still need its play-off", async () => {
    // b2 with two more strokes is level with b1 on 66, and c1 and c2 are level on 71.
    const field = FIELD.map((f): (typeof FIELD)[number] => (f[0] === "b2" ? [f[0], f[1], f[2], 16, f[4], f[5]] : f));
    const asked = async () => (await firstPlacesOf(await state())).map((p) => p.groupId);
    tournament("stroke", ["medal"], { field: { field } });
    expect(await asked(), "CONTROL: the medal alone").toEqual(["", "C"]);
    tournament("stroke", ["medal", "final"], { field: { field }, ties: { final: ["b2", "b1"] } });
    expect(await asked()).toEqual(["C"]);
    // Halved, it is the final the two are level on, and no longer the medal.
    tournament("stroke", ["medal", "final"], { field: { field }, ties: { final: ["b2", "b1", { holes: halved }] } });
    expect((await firstPlacesOf(await state())).map((p) => [p.groupId, p.score])).toEqual([["", "halved the final"], ["C", "71 net"]]);
  });

  it("the report says he won the final, and never what he went round in or a countback", async () => {
    tournament("stroke", ["medal", "final"], { ties: LOST });
    finish();
    const r = await report();
    expect(r.lead[0].lines.map((l) => [l.place, l.names.join(), l.figure, l.how]).slice(0, 2)).toEqual([["Winner", "zz b2", "", "won the final 10&8"], ["Second", "zz b1", "", "lost the final"]]);
    expect(r.lead[0].lines[2]).toMatchObject({ place: "Third", names: ["zz a1"], figure: "70 gross / 68 net" });
    expect(r.first).toEqual({ names: ["zz b2"], figure: "" });
    expect(r.story[0]).toBe("zz b2 won the final 10&8, beating zz b1.");
    expect(r.totalNote).toBe("zz b2 won the final 10&8, beating zz b1.");
    // How hard the holes were says nothing of who won. A ladder or a bar chart would say b1 did.
    expect(r.hero?.kind ?? "holes").toBe("holes");
    expect(r.rankedBy).toContain(", then the final");
    expect(reportNewsLine(reportCardInput({ kind: "event", report: r }), "public")).toBe("zz b2 wins the zz medal 10&8 in the final at zz course.");
  });

  it("a flight's places and the best net stay the medal's: the final was for the tournament", async () => {
    tournament("stroke", ["medal", "final"], { ties: LOST });
    finish();
    expect((await report()).flights.map((f) => [f.label, f.names])).toEqual([["Flight A", ["zz a1"]], ["Flight B", ["zz b1"]], ["Flight C", ["zz c1"]]]);
    const p = await prizes();
    expect(placed(p.players)).toEqual(["1 b2", "2 b1", "3 a1"]);
    expect(placed(p.flights[1].players)).toEqual(["1 b1", "2 b2", "3 b3", "3 b4"]);
    expect(placed(p.byScore.net!)[0]).toBe("1 b1");
  });

  it("the boards open on it, a round picked is that round's, and his phone has him first", async () => {
    tournament("match", ["singles", "final"]);
    const first = async (round?: string) => (await liveBoard("e", round))!.rows[0];
    expect(await first()).toMatchObject({ name: "zz a3", rank: 1 });
    expect(await first("s0"), "the round robin, as it ended").toMatchObject({ name: "zz a4", rank: 1 });
    expect((await liveBoard("e"))!.totalNote).toBe("zz a3 won the final 10&8, beating zz a4.");
    expect((await meFor(await state(), "a3@example.invalid")).standing).toMatchObject({ position: "1", flightPlace: "2nd in Flight A" });
    tournament("stroke", ["medal", "final"], { ties: LOST });
    const medal = (await liveBoard("e"))!;
    expect([medal.isStroke, medal.rows[0].name]).toEqual([true, "zz b2"]);
    expect((await meFor(await state(), "b2@example.invalid")).standing).toMatchObject({ position: "1" });
  });

  it("won by concession; and all square it is halved, whatever countback the round robins were set up with", async () => {
    tournament("stroke", ["medal", "final"], { ties: { final: ["b1", "b2", { holes: NOT_PLAYED, forfeitedBy: "b1" }] } });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b2"));
    expect((await report()).lead[0].lines[0].how).toBe("won the final by concession");
    // The first player wins the 1st and 2nd, the other the 10th and 11th: all square, and the other has the last nine. That is how
    // the round robins are counted back. A single match says extra holes, from the 1st (Committee Procedures 5A(6)).
    const square = JSON.stringify(["A", "A", ...Array(7).fill("H"), "B", "B", ...Array(7).fill("H")]);
    const last9 = { matchTiebreakers: JSON.stringify(["last-9"]) };
    tournament("stroke", ["medal", "final"], { event: last9, ties: { final: ["b1", "b2", { holes: square }] } });
    expect((await firstPlacesOf(await state())).filter((p) => p.groupId === "").map(firstPlaceLine)).toEqual(["zz b1 and zz b2 halved the final, so they share first place."]);
    expect((await meFor(await state(), "b2@example.invalid")).round!.matches.map((m) => m.state), "his phone").toEqual(["Halved"]);
    finish();
    expect((await report()).lead[0].lines[0]).toMatchObject({ place: "Joint winners", names: ["zz b1", "zz b2"], how: "halved the final" });
    expect(await season()).toMatchObject({ b1: 90, b2: 90 });
    const met = async (me: string, him: string) => recordAgainst(`m-${me}`, await meetingsFor("o", `m-${me}`)).find((r) => r.opponentId === `m-${him}`);
    expect(await met("b1", "b2"), "what they have done against each other").toMatchObject({ won: 0, lost: 0, halved: 1 });
    tournament("match", ["singles"], { event: last9 });
    fake.db.Match.find((m) => m.playerAId === "a4" && m.playerBId === "a3")!.holes = square;
    expect(await met("a3", "a4"), "CONTROL: in a round robin the last nine wins it").toMatchObject({ won: 1, lost: 0, halved: 0 });
  });

  it("given up before a hole was played, the boards and the winner's phone open on the table it decided", async () => {
    const first = async (round?: string) => (await liveBoard("e", round))!.rows[0];
    tournament("match", ["singles", "final"], { ties: { final: ["a3", "a4", { holes: NOT_PLAYED, forfeitedBy: "a4" }] } });
    expect((await state()).boardStage!.id, "CONTROL: the board's round is still the round robin").toBe("s0");
    expect(await first()).toMatchObject({ name: "zz a3", rank: 1 });
    expect((await meFor(await state(), "a3@example.invalid")).standing).toMatchObject({ position: "1" });
    expect(await first("s0"), "CONTROL: the round robin picked by hand").toMatchObject({ name: "zz a4", rank: 1 });
    tournament("match", ["medal", "final"], { ties: { final: ["b2", "b1", { holes: NOT_PLAYED, forfeitedBy: "b1" }] } });
    expect(await first()).toMatchObject({ name: "zz b2", rank: 1 });
    expect((await meFor(await state(), "b2@example.invalid")).standing).toMatchObject({ position: "1" });
  });

  it("by flight, the Leaderboard and the Flight results file number a flight as the rounds left it", async () => {
    const inFlight = async (f: string) => placesWithin(asTheRoundsLeft((await liveBoard("e"))!.rows).filter((r) => r.flight === f)).map((r) => `${r.rank} ${r.name.replace("zz ", "")}`);
    tournament("stroke", ["medal", "final"], { ties: LOST });
    finish();
    expect((await liveBoard("e"))!.rows[0].name, "CONTROL: the whole field's table has the final's winner first").toBe("zz b2");
    expect(await inFlight("Flight B")).toEqual(["1 b1", "2 b2", "3 b3", "3 b4"]);
    tournament("match", ["singles", "final"]);
    finish();
    expect((await liveBoard("e"))!.rows[0].name).toBe("zz a3");
    expect(await inFlight("Flight A")).toEqual(["1 a4", "2 a3", "3 a2", "4 a1"]);
  });

  it("a Modified Stableford before it: the table of points has the final's winner first", async () => {
    // Off scratch on par 4s: a1 all pars, 0; a2 one bogey, -1; a3 two, -2. a2 beats a1 in the final.
    const field: [string, string, number, number, number, number][] = [["a1", "", 1, 0, 36, 36], ["a2", "", 1, 0, 37, 36], ["a3", "", 1, 0, 38, 36]];
    for (const stored of ["stroke", "match"] as const) {
      const table = async () => (await liveBoard("e"))!.modStableford!.map((r) => [r.place, r.playerId, r.points]);
      tournament(stored, ["modified"], { field: { flights: [], field } });
      expect(await table(), `CONTROL: ${stored}, before it`).toEqual([[1, "a1", 0], [2, "a2", -1], [3, "a3", -2]]);
      tournament(stored, ["modified", "final"], { field: { flights: [], field }, ties: { final: ["a2", "a1"] } });
      expect(await table(), stored).toEqual([[1, "a2", -1], [2, "a1", 0], [3, "a3", -2]]);
    }
  });

  it("flights with a final each: the leader of the medal who lost his own is not the winner, and nobody else is named", async () => {
    // Two matches the committee named: a2 beats a1 for Flight A, and Flight B's is the one that matters. b1 led the medal.
    const flightFinals = (winner: string, loser: string) => {
      tournament("stroke", ["medal", "single", "single"], { ties: { single: ["a2", "a1"] } });
      Object.assign(fake.db.Match.find((m) => m.stageId === "s2")!, { playerAId: winner, playerBId: loser });
      finish();
    };
    flightFinals("b3", "b1");
    const why = "zz b1 led after the rounds and then lost a match the committee chose. The app cannot tell what that match was for, so nobody is first.";
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    const ofA = `${why} Flight A: zz a2 won the final 10&8, beating zz a1.`;
    expect([(await report()).totalNote, (await liveBoard("e"))!.totalNote, await season(), await firstCards()]).toEqual([ofA, ofA, {}, [["The final", why]]]);
    flightFinals("b1", "b3");
    expect(await firstOnEach(), "CONTROL: he wins his").toEqual(everywhere("b1"));
    expect((await firstCards()).map(([title]) => title)).toEqual(["Winner"]);
  });

  it("the standings a message is written from are the deciding table's, and number nobody while nobody is first", async () => {
    const written = async () => standingsToWriteFrom(resultView(await state()), 3).lines.map((l) => l.trim().split(" — ")[0]);
    tournament("match", ["singles", "medal"]);
    expect(await written(), "the medal decided, and not the matches before it").toEqual(["1. zz b1", "2. zz b2", "3. zz a1"]);
    tournament("match", ["singles", "final"]);
    expect(await written()).toEqual(["1. zz a3", "2. zz a4", "3. zz a2"]);
    const waiting: Tie = ["a4", "a3", { holes: NOT_PLAYED, scoreStatus: "pending" }];
    tournament("match", ["singles", "final"], { ties: { final: waiting } });
    expect(await written()).toEqual(["- zz a4", "- zz a3", "- zz a2"]);
    tournament("stroke", ["medal", "final"], { ties: { final: ["b1", "b2", { holes: NOT_PLAYED, scoreStatus: "pending" }] } });
    expect(await written()).toEqual(["- zz b1", "- zz b2", "- zz a1"]);
  });

  it.each<[Stored, Kind[], string, string]>([["match", ["singles", "final"], "a4", "a3"], ["stroke", ["medal", "final"], "b1", "b2"]])(
    "stored %s, %j, halved: they share it, never the one the rounds had first, and both go on the honours board",
    async (stored, kinds, led, other) => {
      tournament(stored, kinds, { ties: { final: [led, other, { holes: halved }] } });
      finish();
      const r = await report();
      expect([r.first!.names, r.lead[0].lines[0].place, r.lead[0].lines[0].how, r.lead[0].lines[0].figure]).toEqual([[`zz ${led}`, `zz ${other}`], "Joint winners", "halved the final", ""]);
      expect(r.totalNote).toBe(`zz ${led} and zz ${other} halved the final, so they share first place.`);
      expect(await season()).toMatchObject({ [led]: 90, [other]: 90 });
      const [pending] = await championSuggestions("o");
      expect(pending.suggestion).toMatchObject({ ok: false, reason: "shared" });
      expect(await confirmChampion("e", other), "a play-off is said on Results and nowhere else").toEqual({ ok: false, error: "They share first place. A play-off is recorded on Results." });
      expect(await confirmChampion("e")).toEqual({ ok: true, championName: `zz ${led} and zz ${other}` });
      expect(fake.db.HonoursEntry.map((h) => h.note)).toEqual([`Shared title with zz ${other}`, `Shared title with zz ${led}`]);
    },
  );

  it("drawn and still to be won, nobody is first: the table stands with no places and every screen says why", async () => {
    tournament("match", ["singles", "final"], { ties: { final: ["a4", "a3", { holes: NOT_PLAYED, scoreStatus: "pending" }] } });
    const why = "The final, zz a4 v zz a3, is still to be won. Nobody is first until it is over.";
    const r = await report();
    expect([r.first, r.totalNote]).toEqual([null, why]);
    // Nobody leads the tournament. Flight A is the round robin's, and the only flight that met: the page says which it is.
    expect(r.lead.map((g) => [g.label, ...g.lines.map((l) => `${l.place} ${l.names.join()}`)])).toEqual([["Flight A", "Leading zz a4", "Second zz a3", "Third zz a2"]]);
    expect(drawnWords(renderToStaticMarkup(<EventReport report={r} embedded />))).toMatch(/Flight A\s*Leading\s*zz a4/);
    expect(reportCardInput({ kind: "event", report: r }), "the share card gives the flight's figure to nobody").toMatchObject({ names: [], figure: "" });
    expect(r.rows.slice(0, 4).map((x) => [x.name, x.place])).toEqual([["zz a4", ""], ["zz a3", ""], ["zz a2", ""], ["zz a1", ""]]);
    expect((await liveBoard("e"))!.totalNote).toBe(why);
    expect((await prizes()).players.every((p) => p.place === null)).toBe(true);
    expect(finishingPositions(await state())).toEqual([]);
    expect(await firstCards(), "the leaderboard's cards").toEqual([["The final", why]]);
    tournament("match", ["singles"]);
    expect((await firstCards())[0], "CONTROL: no final").toEqual(["Leader", expect.stringContaining("zz a4")]);
  });

  it("not drawn yet, nobody is first once the rounds before it are all finished; until then their leader leads", async () => {
    tournament("match", ["singles", "final"], { ties: { final: null } });
    expect([(await report()).first, (await report()).totalNote]).toEqual([null, "The final is still to be won. Nobody is first until it is over."]);
    fake.db.Stage[0].closedAt = null;
    expect((await report()).first!.names).toEqual(["zz a4"]);
  });

  it("an event made final with its final never played is decided on the rounds before it", async () => {
    for (const ties of [{ final: null }, { final: ["a3", "a4", { holes: NOT_PLAYED, scoreStatus: "pending" }] }] as Ties[]) {
      tournament("match", ["singles", "final"], { ties });
      finish();
      expect(await firstOnEach()).toEqual(everywhere("a4"));
    }
  });

  it("begun and never finished, or its result in dispute, it has no result and nobody is first", async () => {
    const three = JSON.stringify(["A", "A", "A", ...Array(15).fill(null)]);
    for (const row of [{ holes: three }, { scoreStatus: "disputed" }]) {
      tournament("match", ["singles", "final"], { ties: { final: ["a3", "a4", row] } });
      finish();
      expect(await firstOnEach()).toEqual(everywhere("nobody"));
      const why = "The final, zz a3 v zz a4, has no result, so nobody is first.";
      expect((await report()).totalNote).toBe(why);
      expect(await season()).toEqual({});
      expect(await firstCards()).toEqual([["The final", why]]);
    }
    tournament("match", ["singles"]);
    finish();
    expect((await firstCards()).map(([title]) => title), "CONTROL: no final").toEqual(["Winner"]);
  });

  it("two semi-finals and the winners' final: the last match names the champion, and a semi-final alone names nobody", async () => {
    // a1, last in the round robin, beats a4; a3 beats a2; a1 beats a3.
    const ties: Ties = { semi: ["a1", "a4"], lower: ["a3", "a2"], winners: ["a1", "a3"] };
    tournament("match", ["singles", "semi", "lower", "winners"], { ties });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a1"));
    expect((await wholeOrder()).season).toEqual(["1 a1", "2 a3", "3 a4", "4 a2"]);
    tournament("match", ["singles", "semi", "lower"], { ties });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
  });

  it("its winner disqualified since, nobody moves up: the title is the committee's", async () => {
    tournament("match", ["singles", "final"]);
    fake.db.Player.find((p) => p.id === "a3")!.status = "disqualified";
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ ok: false, reason: "vacant" });
    expect((await report()).totalNote).toContain("The committee decides who has the title.");
  });

  it("two level for second who are paired to settle second: the leader is first, and neither of them is the champion", async () => {
    // a4 won all three. a3 and a2 halved their match and each beat a1 10 and 8: a point and a half each, and nothing apart, so
    // the places run 1, 2, 2, 4. The committee picks a2 v a3 for second prize, and a2 wins it.
    const settleSecond = (row: object = {}) => {
      tournament("match", ["singles", "single"], { ties: { single: ["a2", "a3", row] } });
      fake.db.Match.find((m) => m.stageId === "s0" && m.playerAId === "a3" && m.playerBId === "a2")!.holes = halved;
    };
    settleSecond();
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
    const order = ["1 a4", "2 a2", "2 a3", "4 a1"];
    expect(await wholeOrder()).toEqual({ report: order, season: order, prizes: order });
    expect((await report()).totalNote).not.toContain("won the final");
    // Still to be won, it keeps nobody waiting for the title.
    settleSecond({ holes: NOT_PLAYED, scoreStatus: "pending" });
    expect((await report()).first!.names).toEqual(["zz a4"]);
  });

  it("CONTROL: three level for first, and two of them play it off: that is the final", async () => {
    // Three cards alike, off the same handicap, so no countback parts them: 1, 1, 1, 4.
    const field: [string, string, number, number, number, number][] = [["a1", "", 1, 4, 36, 36], ["a2", "", 1, 4, 36, 36], ["a3", "", 1, 4, 36, 36], ["a4", "", 1, 4, 42, 42]];
    tournament("stroke", ["medal", "single"], { field: { flights: [], field }, ties: { single: ["a2", "a1"] } });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a2"));
    expect((await wholeOrder()).report).toEqual(["1 a2", "2 a1", "3 a3", "4 a4"]);
  });

  it.each<[Stored, Kind[], string, string]>([["stroke", ["medal", "single"], "b2", "b1"], ["match", ["singles", "single"], "a3", "a4"]])(
    "stored %s, %j: %s won a final the committee named and was disqualified: nobody moves up, and %s is offered the title first",
    async (stored, kinds, winner, beaten) => {
      tournament(stored, kinds, { ties: { single: [winner, beaten] } });
      fake.db.Player.find((p) => p.id === winner)!.status = "disqualified";
      finish();
      expect(await firstOnEach()).toEqual(everywhere("nobody"));
      const [{ suggestion }] = await championSuggestions("o");
      expect(suggestion).toMatchObject({ ok: false, reason: "vacant" });
      expect(suggestion.ok ? "" : suggestion.choices![0].playerId).toBe(beaten);
      expect((await report()).totalNote).toContain("One of the two in the final holds no place in the results any more, so nobody is first.");
    },
  );

  it("one completed before the line keeps the champion it was published with, and a season its leader", async () => {
    tournament("match", ["singles", "final"]);
    finish("2026-12-11T19:00:00Z");
    expect(await season()).toEqual({ a4: 100, a3: 80, a2: 65, a1: 55 });
    tournament("match", ["singles", "final"], { event: { standingsOver: "season" } });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
  });
});

/**
 * A FINAL THAT WAS HALVED goes on to extra holes, or the committee leaves the place shared (Committee Procedures, Section
 * 5A(6)). It is asked in the Make results final box, as two level on a medal are, and everything follows what it says.
 */
describe("a final that was halved, and what the committee says of it", () => {
  const CASES: [Stored, Kind[], string, string][] = [["match", ["singles", "final"], "a4", "a3"], ["stroke", ["medal", "final"], "b1", "b2"], ["match", ["medal", "final"], "b1", "b2"]];
  const halvedFinal = (stored: Stored, kinds: Kind[], led: string, other: string) => tournament(stored, kinds, { ties: { final: [led, other, { holes: halved }] } });
  const overall = async () => (await firstPlacesOf(await state())).find((p) => p.groupId === "");

  it.each(CASES)("stored %s, %j: %s and %s are asked about, and the one who won the play-off is first on every reader", async (stored, kinds, led, other) => {
    halvedFinal(stored, kinds, led, other);
    expect(firstPlaceLine((await overall())!)).toBe(`zz ${led} and zz ${other} halved the final, so they share first place.`);
    expect(await settleFirstPlace([{ groupId: "", winnerId: "c3", endedAt: "" }]), "nobody else was in it").toMatchObject({ ok: false });
    expect(await settleFirstPlace([{ groupId: "", winnerId: other, endedAt: "2nd extra hole" }])).toEqual({ ok: true });
    finish();
    expect(await firstOnEach()).toEqual(everywhere(other));
    expect(await season()).toMatchObject({ [other]: 100, [led]: 80 });
    const order = await wholeOrder();
    expect([order.report, order.prizes]).toEqual([order.season, order.season]);
    const how = "won the final in a play-off at the 2nd extra hole";
    const r = await report();
    expect(r.lead[0].lines.slice(0, 2).map((l) => [l.place, l.names.join(), l.figure, l.how])).toEqual([["Winner", `zz ${other}`, "", how], ["Second", `zz ${led}`, "", "lost the final"]]);
    expect([r.story[0], r.totalNote]).toEqual([`zz ${other} ${how}, beating zz ${led}.`, `zz ${other} ${how}, beating zz ${led}.`]);
    expect(reportNewsLine(reportCardInput({ kind: "event", report: r }), "public")).toBe(`zz ${other} wins the zz medal in a play-off at zz course.`);
    expect((await liveBoard("e"))!.rows.slice(0, 2).map((x) => [x.name, x.rank])).toEqual([[`zz ${other}`, 1], [`zz ${led}`, 2]]);
    expect(await confirmChampion("e")).toMatchObject({ ok: true, championName: `zz ${other}` });
    expect(fake.db.HonoursEntry[0].note).toBe("Won the play-off at the 2nd extra hole");
  });

  it("a play-off for the tournament's final is not said in the flight of the two who played it", async () => {
    halvedFinal("stroke", ["medal", "final"], "b1", "b2");
    await settleFirstPlace([{ groupId: "", winnerId: "b1", endedAt: "" }]);
    finish();
    const { lead } = await report();
    expect(lead[0].lines[0].how).toBe("won the final in a play-off");
    expect(lead.find((g) => g.label === "Flight B")!.lines[0]).toMatchObject({ names: ["zz b1"], how: "" });
  });

  it("taken back, they share it again; and won after all, the play-off drops out by itself", async () => {
    halvedFinal("stroke", ["medal", "final"], "b1", "b2");
    await settleFirstPlace([{ groupId: "", winnerId: "b2", endedAt: "" }]);
    expect((await report()).totalNote).toBe("zz b2 won the final in a play-off, beating zz b1.");
    expect(await settleFirstPlace([{ groupId: "", winnerId: "", endedAt: "" }])).toEqual({ ok: true });
    expect(await overall()).toMatchObject({ playoff: null, stale: false });
    await settleFirstPlace([{ groupId: "", winnerId: "b2", endedAt: "" }]);
    fake.db.Match[0].holes = won("A");
    expect((await report()).totalNote).toBe("zz b1 won the final 10&8, beating zz b2.");
    expect(await overall()).toBeUndefined();
  });

  it("the beaten finalist disqualified since: the one who won the play-off keeps first, and everything that goes with it", async () => {
    halvedFinal("stroke", ["medal", "final"], "b1", "b2");
    await settleFirstPlace([{ groupId: "", winnerId: "b2", endedAt: "" }]);
    fake.db.Player.find((p) => p.id === "b1")!.status = "disqualified";
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b2"));
    // b1 takes no place, so a1, third behind the two of them, is second.
    expect(await season()).toMatchObject({ b2: 100, a1: 80 });
    const r = await report();
    expect([r.lead[0].lines[0].how, r.totalNote]).toEqual(["won the final in a play-off", "zz b2 won the final in a play-off, beating zz b1."]);
  });

  it("CONTROL: one of the two disqualified with no play-off said, or the winner of it disqualified: nobody is first", async () => {
    for (const [said, out] of [["", "b1"], ["", "b2"], ["b2", "b2"]]) {
      halvedFinal("stroke", ["medal", "final"], "b1", "b2");
      if (said) await settleFirstPlace([{ groupId: "", winnerId: said, endedAt: "" }]);
      fake.db.Player.find((p) => p.id === out)!.status = "disqualified";
      finish();
      expect(await firstOnEach(), out).toEqual(everywhere("nobody"));
      const pending = await championSuggestions("o");
      expect(pending[0].suggestion, `${out}, ${said || "nothing"} said`).toMatchObject({ ok: false, reason: "vacant" });
      expect((await report()).totalNote, out).toBe("One of the two in the final holds no place in the results any more, so nobody is first. The committee decides who has the title.");
      expect(drawnWords(renderToStaticMarkup(<HonoursBoard board={[]} pending={pending} canEdit />))).toContain("Nobody who won it holds a place in the results.");
    }
  });

  it("a play-off recorded over the medal, before the final was played, says nothing of the final", async () => {
    halvedFinal("stroke", ["medal", "final"], "b1", "b2");
    fake.db.Event[0].firstPlacePlayoffs = JSON.stringify([{ group: "", winner: "b1", level: ["b1", "b2"], rounds: ["s0"], ended: "" }]);
    expect(await overall()).toMatchObject({ playoff: null, stale: false, leaders: [{ id: "b1" }, { id: "b2" }] });
  });

  it("a champion put on the honours board before Results could say it is still the report's", async () => {
    halvedFinal("stroke", ["medal", "final"], "b1", "b2");
    finish();
    fake.add("HonoursEntry", { organizationId: "o", eventId: "e", eventName: "zz medal", playerId: "b2", championName: "zz b2", note: "Won at the 20th", confirmedAt: new Date("2026-12-15"), confirmedBy: "zz Sec", year: 2026, dates: "" });
    const r = await report();
    expect(r.lead[0].lines.slice(0, 2).map((l) => [l.place, l.names.join(), l.how])).toEqual([["Winner", "zz b2", "Won at the 20th"], ["Second", "zz b1", "halved the final"]]);
    expect(r.story[0]).toBe("zz b2 won. zz b1 was second.");
  });
});

/**
 * EVERY FLIGHT ITS OWN FINAL. By hand, the medal: Flight A a1 68, a2 73, a3 74, a4 75; Flight B b1 66, b2 68, b3 and b4 72;
 * Flight C c1 and c2 71, c1 on the last nine, c3 76, c4 78. Each final is two players the committee named, 10 and 8.
 */
describe.each(["stroke", "match"] as const)("a final in each flight, the event stored %s", (stored) => {
  const finals = (...ties: Tie[]) => {
    tournament(stored, ["medal", ...ties.map((): Kind => "single")]);
    ties.forEach(([playerAId, playerBId, row], i) => Object.assign(fake.db.Match.find((m) => m.stageId === `s${i + 1}`)!, { playerAId, playerBId, ...row }));
  };
  const inPrizes = async () => (await prizes()).flights.map((f) => placed(f.players));
  const byFlight = async (f: string) => placesWithin(asTheRoundsLeft((await liveBoard("e"))!.rows).filter((r) => r.flight === f)).map((r) => `${r.rank} ${r.name.replace("zz ", "")}`);

  it("names each flight's winner on the prize list, the report, the board by flight and his phone; the medal's leader won his and is the winner", async () => {
    finals(["a2", "a1"], ["b1", "b2"], ["c2", "c1"]);
    expect((await firstPlacesOf(await state())).map((p) => p.groupId), "c1 and c2 were level on the medal, and have played a final since").toEqual([]);
    expect((await meFor(await state(), "c2@example.invalid")).standing).toMatchObject({ flightPlace: "1st in Flight C" });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
    expect(await inPrizes()).toEqual([["1 a2", "2 a1", "3 a3"], ["1 b1", "2 b2", "3 b3", "3 b4"], ["1 c2", "2 c1", "3 c3"]]);
    const r = await report();
    expect(r.flights).toEqual([["A", "a2"], ["B", "b1"], ["C", "c2"]].map(([f, who]) => ({ label: `Flight ${f}`, names: [`zz ${who}`], figure: "won the final 10&8" })));
    expect(r.lead.find((g) => g.label === "Flight C")!.lines.slice(0, 2).map((l) => [l.place, l.names.join(), l.figure, l.how])).toEqual([["Winner", "zz c2", "", "won the final 10&8"], ["Second", "zz c1", "", "lost the final"]]);
    expect(await byFlight("Flight A")).toEqual(["1 a2", "2 a1", "3 a3", "4 a4"]);
    expect(r.totalNote).toContain("Flight A: zz a2 won the final 10&8, beating zz a1. Flight B: zz b1 won the final 10&8, beating zz b2. Flight C:");
  });

  it("one flight's final alone is that flight's; between the first two of the tournament it is the tournament's, and the flight stays the medal's", async () => {
    finals(["c2", "c1"]);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a1", "1 b1", "1 c2"]);
    finals(["b2", "b1"]);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b2"));
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a1", "1 b1", "1 c1"]);
  });

  it("the medal's leader lost his: nobody is first in the tournament, each flight has its winner, and the committee may name the champion", async () => {
    finals(["a2", "a1"], ["b2", "b1"]);
    // b2 with 12 strokes and not 14 is 70: third in the tournament, behind a1, and still second in Flight B.
    fake.db.Player.find((p) => p.id === "b2")!.handicap = 12;
    finish();
    const why = "zz b1 led after the rounds and then lost the final of Flight B, so nobody is first in the tournament. The committee decides who has the title.";
    const flights = "Flight A: zz a2 won the final 10&8, beating zz a1. Flight B: zz b2 won the final 10&8, beating zz b1.";
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect((await report()).totalNote).toBe(`${why} ${flights}`);
    // Flight C had no final, so its winner is the medal's: c1, who beat c2 on the last nine.
    const inFlights = [["Flight A", "zz a2"], ["Flight B", "zz b2"], ["Flight C", "zz c1"]];
    const before = await report();
    expect(before.lead.map((g) => [g.label, g.lines[0].names[0]]), "before anybody is named").toEqual(inFlights);
    expect(before.lead.map((g) => [g.lines[0].place, g.lines[0].how])).toEqual([["Winner", "won the final 10&8"], ["Winner", "won the final 10&8"], ["Winner", expect.stringContaining("won on countback")]]);
    expect([before.margin, reportCardInput({ kind: "event", report: before }).figure], "nothing of a flight is said of the tournament").toEqual(["", ""]);
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a2", "1 b2", "1 c1"]);
    expect((await prizes()).players.every((p) => p.place === null)).toBe(true);
    expect((await liveBoard("e"))!.rows.map((r) => r.rank), "the board, in the order the medal left").toEqual(Array(12).fill(0));
    const [{ suggestion }] = await championSuggestions("o");
    expect(suggestion).toMatchObject({ ok: false, reason: "unsettled" });
    expect(suggestion.ok ? [] : suggestion.choices!.slice(0, 3).map((p) => p.playerId)).toEqual(["b1", "a1", "b2"]);
    expect(await confirmChampion("e")).toEqual({ ok: false, error: "Choose who has the title." });
    expect(await confirmChampion("e", "b2")).toEqual({ ok: true, championName: "zz b2" });
    const r = await report();
    expect([r.first!.names, r.lead[0], r.totalNote]).toEqual([["zz b2"], { label: "Overall", lines: [{ place: "Winner", names: ["zz b2"], figure: "", how: "Named by the committee" }] }, flights]);
    expect(r.lead.slice(1).map((g) => [g.label, g.lines[0].names[0]]), "named, and the flights' winners are still there").toEqual(inFlights);
  });

  it("halved, the flight's two are asked about, and the play-off settles that flight alone", async () => {
    finals(["a2", "a1"], ["c2", "c1", { holes: halved }]);
    const asked = await firstPlacesOf(await state());
    expect(asked.map(firstPlaceLine)).toEqual(["Flight C: zz c2 and zz c1 halved the final, so they share first place."]);
    expect((await inPrizes())[2]).toEqual(["1 c1", "1 c2", "3 c3"]);
    expect(await settleFirstPlace([{ groupId: "C", winnerId: "c1", endedAt: "19th" }])).toEqual({ ok: true });
    finish();
    expect((await inPrizes())[2].slice(0, 2)).toEqual(["1 c1", "2 c2"]);
    const r = await report();
    expect([r.first!.names, r.flights[2]]).toEqual([["zz b1"], { label: "Flight C", names: ["zz c1"], figure: "won the final in a play-off at the 19th" }]);
  });

  it("one match for the tournament and for its flight, halved, is asked about once and settles both", async () => {
    finals(["a2", "a1"], ["b1", "b2", { holes: halved }]);
    // Once, as the tournament's, and never as Flight B's too. Flight C had no final: c1 and c2 are still level on the medal.
    expect((await firstPlacesOf(await state())).map((p) => p.groupId)).toEqual(["", "C"]);
    expect((await inPrizes())[1].slice(0, 2)).toEqual(["1 b1", "1 b2"]);
    expect(await settleFirstPlace([{ groupId: "", winnerId: "b2", endedAt: "19th" }])).toEqual({ ok: true });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b2"));
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a2", "1 b2", "1 c1"]);
  });

  it("one still to be won: nobody is first in that flight, and the others stand", async () => {
    finals(["a2", "a1"], ["c2", "c1", { holes: NOT_PLAYED, scoreStatus: "pending" }]);
    expect(await inPrizes()).toEqual([["1 a2", "2 a1", "3 a3"], ["1 b1", "2 b2", "3 b3", "3 b4"], []]);
    expect((await report()).totalNote).toContain("Flight C: The final, zz c2 v zz c1, is still to be won. Nobody is first until it is over.");
  });

  /** b2 off 12 strokes and not 14 is 70: third in the tournament, behind b1 66 and a1 68, and still second in Flight B. */
  const b2IsThird = (more: object = {}) => Object.assign(fake.db.Player.find((p) => p.id === "b2")!, { handicap: 12, ...more });

  it("two level for second in a flight who play for second: its leader is still first in it", async () => {
    finals(["b4", "b3"]);
    // b2 off 8 strokes and not 14 is 74, so b3 and b4, 72 each and the same card, are level for second: 1, 2, 2, 4.
    fake.db.Player.find((p) => p.id === "b2")!.handicap = 8;
    finish();
    expect((await inPrizes())[1].slice().sort()).toEqual(["1 b1", "2 b3", "2 b4"]);
    const r = await report();
    expect([r.lead.find((g) => g.label === "Flight B")!.lines[0].names, r.totalNote.includes("Flight B")]).toEqual([["zz b1"], false]);
  });

  it("the winner of a flight's final disqualified: nobody is first in that flight, and never the man he beat", async () => {
    finals(["b2", "b1"]);
    b2IsThird({ status: "disqualified" });
    finish();
    expect(await inPrizes()).toEqual([["1 a1", "2 a2", "3 a3"], [], ["1 c1", "2 c2", "3 c3"]]);
    expect(await firstOnEach(), "b1 led the tournament and lost").toEqual(everywhere("nobody"));
    const r = await report();
    expect(r.lead.map((g) => g.label)).toEqual(["Flight A", "Flight C"]);
    expect(r.totalNote).toContain("Flight B: One of the two in the final holds no place in the results any more, so nobody is first.");
  });

  it("the leader won his flight's final in a play-off, and the man he beat is disqualified: he keeps his flight and the tournament", async () => {
    // Before he was disqualified b2 was third in the tournament, so their match was the flight's and never the tournament's.
    finals(["b1", "b2", { holes: halved }]);
    b2IsThird();
    expect(await settleFirstPlace([{ groupId: "B", winnerId: "b1", endedAt: "" }])).toEqual({ ok: true });
    b2IsThird({ status: "disqualified" });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
    expect((await inPrizes())[1]).toEqual(["1 b1", "2 b3", "2 b4"]);
    expect((await report()).lead.find((g) => g.label === "Flight B")!.lines[0]).toMatchObject({ names: ["zz b1"], how: "won the final in a play-off" });
  });

  it("the medal's leader lost his flight's final in the play-off: nobody is first in the tournament, as if he had lost it outright", async () => {
    finals(["a2", "a1"], ["b2", "b1", { holes: halved }]);
    b2IsThird();
    const asked = async () => (await firstPlacesOf(await state())).map((p) => [p.groupId, p.playoff?.winner.id ?? ""]);
    // c1 and c2 are level on the medal, which is Flight C's own question.
    expect(await asked()).toEqual([["B", ""], ["C", ""]]);
    finish();
    expect(await firstOnEach(), "CONTROL: halved, with nothing said, he has lost nothing").toEqual(everywhere("b1"));
    const reopen = () => Object.assign(fake.db.Event[0], { status: "live", completedAt: null });
    reopen();
    expect(await settleFirstPlace([{ groupId: "B", winnerId: "b2", endedAt: "" }])).toEqual({ ok: true });
    expect(await asked(), "the box still lists it, so it can be taken back").toEqual([["B", "b2"], ["C", ""]]);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a2", "1 b2", "1 c1"]);
    expect((await report()).totalNote).toContain("zz b1 led after the rounds and then lost the final of Flight B, so nobody is first in the tournament.");
    reopen();
    expect(await settleFirstPlace([{ groupId: "B", winnerId: "", endedAt: "" }])).toEqual({ ok: true });
    finish();
    expect(await firstOnEach(), "taken back").toEqual(everywhere("b1"));
    expect((await inPrizes())[1].slice(0, 2)).toEqual(["1 b1", "1 b2"]);
  });

  it("he lost it in the play-off and the man who beat him is disqualified since: he has lost it all the same, and is not the winner", async () => {
    finals(["b2", "b1", { holes: halved }]);
    b2IsThird();
    expect(await settleFirstPlace([{ groupId: "B", winnerId: "b2", endedAt: "" }])).toEqual({ ok: true });
    b2IsThird({ status: "disqualified" });
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect((await report()).totalNote).toContain("zz b1 led after the rounds and then lost the final of Flight B, so nobody is first in the tournament.");
    expect((await inPrizes())[1], "nor has the flight a winner").toEqual([]);
  });

  it("nobody first in the tournament, and a flight settled by a play-off over the medal says so on the prize list", async () => {
    finals(["b2", "b1"]);
    b2IsThird();
    // a2 off 9 strokes and not 4 is 68, level with a1. They had no final, and played off.
    fake.db.Player.find((p) => p.id === "a2")!.handicap = 9;
    expect(await settleFirstPlace([{ groupId: "A", winnerId: "a2", endedAt: "" }])).toEqual({ ok: true });
    finish();
    const r = await report();
    expect(r.lead[0]).toMatchObject({ label: "Flight A", lines: [{ names: ["zz a2"], how: "won the play-off" }, { names: ["zz a1"], how: "lost the play-off" }, { names: ["zz a3"] }] });
    expect([r.first, r.margin], "the flight's play-off is not how the tournament was won").toEqual([null, ""]);
  });

  it("CONTROL: two of one flight who were not its first two are in no flight's final", async () => {
    finals(["c3", "c1"], ["a2", "c1"]);
    finish();
    expect((await inPrizes()).map((f) => f[0])).toEqual(["1 a1", "1 b1", "1 c1"]);
  });
});

/**
 * WHOSE MATCH IT WAS, ONCE ONE OF THE TWO IS DISQUALIFIED (Rule 1.3c: he holds no place, and those behind him move up). Two
 * players the committee named were playing for first only where they stood first and second when they played.
 */
describe("the two in a match the committee named, disqualified since", () => {
  const out = (...ids: string[]) => ids.forEach((id) => Object.assign(fake.db.Player.find((p) => p.id === id)!, { status: "disqualified" }));
  const is = async () => titleMatch(await state())?.is ?? "no final";

  it("on match points, the leader halved it with the man in third, who is out: it was never the final, and he is first", async () => {
    // a4 three wins, a3 two, a2 one, a1 none.
    tournament("match", ["singles", "single"], { ties: { single: ["a4", "a2", { holes: halved }] } });
    out("a2");
    finish();
    expect([await is(), await firstOnEach()]).toEqual(["no final", everywhere("a4")]);
    tournament("match", ["singles", "single"], { ties: { single: ["a4", "a3", { holes: halved }] } });
    out("a3");
    finish();
    expect([await is(), await firstOnEach()], "CONTROL: with the man in second it was").toEqual(["vacant", everywhere("nobody")]);
  });

  it("after a cut into a final round scored another way, those who missed the cut are not counted ahead of him", async () => {
    // Off scratch on par 4s: 72, 73, 74 and 75. The first two go through to a Modified Stableford: a1 all pars, 0; a2 a bogey, -1.
    // The two who went home hold the places behind them, and have 0 points in the final: more than a2's -1, for not playing it.
    // a1 and a2 halve their match, and a2 is out.
    const field: [string, string, number, number, number, number][] = [["a1", "", 1, 0, 36, 36], ["a2", "", 1, 0, 37, 36], ["a3", "", 1, 0, 38, 36], ["a4", "", 1, 0, 39, 36]];
    tournament("stroke", ["medal", "modified", "single"], { field: { flights: [], field }, ties: { single: ["a1", "a2", { holes: halved }] } });
    Object.assign(fake.db.Stage[1], { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutMadeAt: DAY });
    fake.db.Scorecard = fake.db.Scorecard.filter((c) => c.stageId === "s0" || c.playerId === "a1" || c.playerId === "a2");
    expect(await is(), "CONTROL: they were the first two").toBe("halved");
    out("a2");
    const behind = (await state()).overallTable()!.table.strokeStandings.filter((s) => s.cutScore).map((s) => [s.player.id, s.rank, s.cutScore]);
    expect(behind, "CONTROL: the cut was made, and both who missed it hold a place").toEqual([["a3", 2, "net 74"], ["a4", 3, "net 75"]]);
    expect(await is()).toBe("vacant");
  });

  it.each<[Stored, Kind[], string, string]>([["stroke", ["medal", "single"], "b1", "b2"], ["match", ["medal", "single"], "b1", "b2"], ["match", ["singles", "single"], "a4", "a3"]])(
    "stored %s, %j: %s and %s, the first two, are both out: nobody moves up into a final he did not play",
    async (stored, kinds, one, two) => {
      tournament(stored, kinds, { ties: { single: [one, two] } });
      out(one, two);
      finish();
      expect([await is(), await firstOnEach()]).toEqual(["vacant", everywhere("nobody")]);
    },
  );

  it("CONTROL: two who were not the first two are both out, and the winner of the rounds is who he was", async () => {
    tournament("stroke", ["medal", "single"], { ties: { single: ["c3", "c4"] } });
    out("c3", "c4");
    finish();
    expect([await is(), await firstOnEach()]).toEqual(["no final", everywhere("b1")]);
  });
});

describe("nobody first: the boards keep their order and give no places", () => {
  const card = async () => resultsCard((await liveBoard("e")) as unknown as Parameters<typeof resultsCard>[0], "public", "zz club");
  it.each<[Stored, Kind[], Tie, string[]]>([
    ["match", ["singles", "final"], ["a4", "a3"], ["zz a4", "zz a3", "zz a2"]],
    ["stroke", ["medal", "final"], ["b1", "b2"], ["zz b1", "zz b2", "zz a1"]],
  ])("stored %s, %j, the final still to be won", async (stored, kinds, [one, two], order) => {
    tournament(stored, kinds, { ties: { final: [one, two, { holes: NOT_PLAYED, scoreStatus: "pending" }] } });
    const board = (await liveBoard("e"))!;
    expect(board.rows.slice(0, 3).map((r) => r.name)).toEqual(order);
    expect(board.rows.every((r) => r.rank === 0)).toBe(true);
    const picture = await card();
    expect(picture.kind === "standings" && picture.rows.slice(0, 3).map((r) => [r.name, r.place, r.lead])).toEqual(order.map((name) => [name, "", false]));
    expect(picture.kind === "standings" && picture.levelAtFirst).toBe(0);
    expect((await meFor(await state(), `${one}@example.invalid`)).standing).toMatchObject({ position: "" });
    // The leader's line is drawn larger than the rest: nobody's is.
    const html = (b: typeof board) => renderToStaticMarkup(<PlayerLeaderboard rows={b.rows} isStroke={b.isStroke} isStableford={b.isStableford} unit={b.unit} holes={18} />);
    expect(drawnWords(html(board))).toContain(order[0]);
    expect(html(board)).not.toContain("font-size:30px");
    const picked = (await liveBoard("e", "s0"))!;
    expect(picked.rows[0], "CONTROL: the round before it, picked by hand, as it ended").toMatchObject({ name: order[0], rank: 1 });
    expect(html(picked), "CONTROL").toContain("font-size:30px");
    // A flight's places are the rounds' all the same.
    expect(placesWithin(asTheRoundsLeft(board.rows).filter((r) => r.flight === (stored === "match" ? "Flight A" : "Flight B")))[0]).toMatchObject({ name: order[0], rank: 1 });
  });

  it("a Modified Stableford before it numbers nobody either", async () => {
    const field: [string, string, number, number, number, number][] = [["a1", "", 1, 0, 36, 36], ["a2", "", 1, 0, 37, 36]];
    tournament("stroke", ["modified", "final"], { field: { flights: [], field }, ties: { final: ["a2", "a1", { holes: NOT_PLAYED, scoreStatus: "pending" }] } });
    expect((await liveBoard("e"))!.modStableford!.map((r) => [r.place, r.playerId])).toEqual([[null, "a1"], [null, "a2"]]);
  });

  it("best gross and best net are the medal's all the same: no final was played for them", async () => {
    // Gross, in the medal: a1 33 and 37, 70; a2 39 and 38, 77; b1 39 and 39, 78. Net: b1 66, b2 68 on the last nine, a1 68.
    tournament("stroke", ["medal", "final"], { ties: { final: ["b1", "b2", { holes: JSON.stringify(["A", "A", "A", ...Array(15).fill(null)]) }] } });
    finish();
    const p = await prizes();
    expect(p.players.every((x) => x.place === null)).toBe(true);
    expect([placed(p.byScore.gross!), placed(p.byScore.net!)]).toEqual([["1 a1", "2 a2", "3 b1"], ["1 b1", "2 b2", "3 a1"]]);
    tournament("match", ["medal", "pairs"]);
    finish();
    const beside = (await prizes()).byScore;
    expect([placed(beside.gross!), placed(beside.net!)], "and where pairs' matches came after it, however the event is stored").toEqual([["1 a1", "2 a2", "3 b1"], ["1 b1", "2 b2", "3 a1"]]);
    tournament("match", ["pairs", "scramble"]);
    finish();
    const none = (await prizes()).byScore;
    expect([...(none.gross ?? []), ...(none.net ?? [])].every((x) => x.place === null), "CONTROL: rounds that make no total place nobody").toBe(true);
  });

  it("two people each name a champion from their own screen: the second is told who is up", async () => {
    tournament("match", ["singles", "final"], { ties: { final: ["a3", "a4", { scoreStatus: "disputed" }] } });
    finish();
    expect(await confirmChampion("e", "a4")).toEqual({ ok: true, championName: "zz a4" });
    expect(await confirmChampion("e", "a3")).toEqual({ ok: false, error: "Already on the board for this tournament: zz a4. Take that name off first." });
    expect(fake.db.HonoursEntry.map((h) => h.championName)).toEqual(["zz a4"]);
    expect(await confirmChampion("e", "a4"), "CONTROL: the same name again").toMatchObject({ ok: true });
  });

  it("the honours board has a press for it: the winner disqualified, and a final with no result", async () => {
    tournament("match", ["singles", "final"]);
    fake.db.Player.find((p) => p.id === "a3")!.status = "disqualified";
    finish();
    const pending = await championSuggestions("o");
    // a4 lost the final, so he is asked about first; a3 holds no place and is not offered.
    expect(pending[0].suggestion).toMatchObject({ reason: "vacant", choices: [{ playerId: "a4" }, { playerId: "a2" }, { playerId: "a1" }] });
    const page = drawnWords(renderToStaticMarkup(<HonoursBoard board={[]} pending={pending} canEdit />));
    for (const words of ["The committee decides who has the title.", "Who has the title?", "zz a4", "Put on the board", "It does not give a prize or season points."]) expect(page).toContain(words);
    expect(page).not.toContain("zz a3");
    expect(await confirmChampion("e", "a3"), "a3 is out, and is not one of those asked about").toEqual({ ok: false, error: "Choose who has the title." });
    expect(fake.db.HonoursEntry ?? []).toEqual([]);
    expect(await confirmChampion("e", "a4", "Title awarded")).toEqual({ ok: true, championName: "zz a4" });
    expect(fake.db.HonoursEntry[0].note).toBe("Title awarded");
    // a1 won his semi-final and the final, over a3, and is out. The round robin has a4 before a3, who lost the final.
    tournament("match", ["singles", "semi", "lower", "winners"], { ties: { semi: ["a1", "a4"], lower: ["a3", "a2"], winners: ["a1", "a3"] } });
    fake.db.Player.find((p) => p.id === "a1")!.status = "disqualified";
    finish();
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ reason: "vacant", choices: [{ playerId: "a3" }, { playerId: "a4" }, { playerId: "a2" }] });
    tournament("match", ["singles", "final"], { ties: { final: ["a3", "a4", { scoreStatus: "disputed" }] } });
    finish();
    expect((await championSuggestions("o"))[0].suggestion).toMatchObject({ reason: "unsettled", choices: [{ playerId: "a4" }, { playerId: "a3" }, { playerId: "a2" }, { playerId: "a1" }] });
  });
});

describe("who is on the club's board is an organizer's to say, and the record keeps it", () => {
  const asked = async (role: string, press: () => Promise<unknown>) => {
    session.role = role;
    try {
      return await press();
    } finally {
      session.role = "admin";
    }
  };
  const record = () => (fake.db.AuditLog ?? []).filter((l) => String(l.action).startsWith("champion.")).map((l) => [l.actor, l.action, l.detail]);

  it("an assistant can neither put a name up nor take one down", async () => {
    tournament("stroke", ["medal"]);
    finish();
    const refused = { ok: false, error: "Only an organizer can change who is on the board." };
    expect(await asked("assistant", () => confirmChampion("e"))).toEqual(refused);
    expect(fake.db.HonoursEntry ?? []).toEqual([]);
    expect(await confirmChampion("e"), "CONTROL: an organizer").toEqual({ ok: true, championName: "zz b1" });
    const [{ id }] = fake.db.HonoursEntry as { id: string }[];
    expect(await asked("assistant", () => removeFromHonours(id))).toEqual(refused);
    expect(fake.db.HonoursEntry).toHaveLength(1);
    expect(await removeFromHonours(id), "CONTROL: an organizer").toEqual({ ok: true });
    expect(fake.db.HonoursEntry).toEqual([]);
  });

  it("what is not text is refused in words, and nothing is written", async () => {
    tournament("stroke", ["medal"]);
    finish();
    const notText = { not: "text" } as unknown as string;
    const notFound = { ok: false, error: "Tournament not found." };
    expect([await confirmChampion(notText), await confirmChampion("e", notText), await confirmChampion("e", undefined, notText)]).toEqual([notFound, notFound, notFound]);
    expect(fake.db.HonoursEntry ?? []).toEqual([]);
    expect(await confirmChampion("e", undefined, "On the day")).toMatchObject({ ok: true });
    expect(await removeFromHonours(notText)).toEqual({ ok: false, error: "That board entry isn't this club's." });
    expect(fake.db.HonoursEntry).toHaveLength(1);
  });

  it("each is a line in the tournament's record; one taken down after its tournament was deleted has no record to be in", async () => {
    fake.db.AuditLog = [];
    tournament("stroke", ["medal"]);
    finish();
    await confirmChampion("e");
    expect(record()).toEqual([["zz Sec", "champion.confirmed", "Put on the club's board: zz b1."]]);
    await removeFromHonours(String(fake.db.HonoursEntry[0].id));
    expect(record()[1]).toEqual(["zz Sec", "champion.removed", "Taken off the club's board: zz b1."]);
    const old = fake.add("HonoursEntry", { organizationId: "o", eventId: "gone", eventName: "zz old medal", playerId: "", championName: "zz old name", note: "", confirmedAt: DAY, confirmedBy: "zz Sec", year: 2024, dates: "" });
    expect(await removeFromHonours(String(old.id))).toEqual({ ok: true });
    expect([fake.db.HonoursEntry, record()]).toEqual([[], [expect.anything(), expect.anything()]]);
  });
});

describe("the prize list of an event that ends on a scramble", () => {
  it("is in the match table's order, with no best gross or net and nobody placed who met nobody", async () => {
    tournament("match", ["singles", "scramble"], { order: DOWN });
    const p = await prizes();
    expect(placed(p.players)).toEqual(["1 a1", "2 a2", "3 a3"]);
    expect(p.players.filter((x) => /^[bc]/.test(x.id)).map((x) => x.place)).toEqual(Array(8).fill(null));
    expect(p.flights.map((f) => placed(f.players))).toEqual([["1 a1", "2 a2", "3 a3"], [], []]);
    expect(p.byScore).toEqual({ gross: null, net: null });
  });
});

describe("a season: the way most of its nights were scored decides it", () => {
  const SEASON = { event: { standingsOver: "season" } };
  it.each(["stroke", "match"] as const)("stored %s, a season of matches that ends on a medal night is the matches', and one of medals that ends on a match night the medals'", async (stored) => {
    tournament(stored, ["singles", "singles", "medal"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
    tournament(stored, ["medal", "medal", "singles"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
  });
  it("a season of matches that began on a medal night is the matches'", async () => {
    // One medal night (b1 first) and two match nights (a4 wins all three on the last): two to one.
    tournament("stroke", ["medal", "singles", "singles"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
  });
  it("level, one night each, the first night's way decides", async () => {
    for (const [kinds, who] of [[["medal", "singles"], "b1"], [["singles", "medal"], "a4"]] as [Kind[], string][])
      for (const stored of ["stroke", "match"] as const) {
        tournament(stored, kinds, SEASON);
        finish();
        expect(await firstOnEach(), `${stored}, ${kinds.join()}`).toEqual(everywhere(who));
      }
  });
  it("the leader who misses the last week keeps first on the points he brought forward", async () => {
    // Week 1: a4 three wins, a3 two, a2 one. Week 2, points carried in full: only a2 beats a1. Two points a win: a4 6, a3 4, a2 4, a1 0.
    tournament("match", ["singles", "singles"], SEASON);
    Object.assign(fake.db.Stage[1], { carryForwardEnabled: true, carryForwardPct: 100 });
    fake.db.Match = fake.db.Match.filter((m) => m.stageId === "s0" || (m.playerAId === "a2" && m.playerBId === "a1"));
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
    expect((await season()).a4).toBe(100);
  });
  it("CONTROL: published before 12 Dec, the leader who misses the last week has no place: only the two who met that week are placed", async () => {
    // The same season and cards as above, completed the day before the line: it keeps the table it was published on, which places
    // only those with a match in the last week. a2 beat a1 and nobody else played: a2 100, a1 80, and a4 (who led) none.
    tournament("match", ["singles", "singles"], SEASON);
    Object.assign(fake.db.Stage[1], { carryForwardEnabled: true, carryForwardPct: 100 });
    fake.db.Match = fake.db.Match.filter((m) => m.stageId === "s0" || (m.playerAId === "a2" && m.playerBId === "a1"));
    finish("2026-12-11T19:00:00Z");
    expect(await season()).toEqual({ a2: 100, a1: 80 });
  });
  it("and so is one that ends on a single match", async () => {
    tournament("stroke", ["medal", "medal", "single"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
  });
});

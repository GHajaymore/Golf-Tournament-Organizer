import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { halved, won } from "./cut-fixture";
import { nine, seed } from "./medal-fixture";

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
 *   either, then a single match  nobody: it could be the final, and no table says who won it. A match for third place (third
 *                                against fourth) leaves first place with whoever held it
 *   pairs' matches and a scramble nobody, whichever came last: neither places a player, and they do not add
 *   singles, then a scramble     the matches
 *   a season                     its weeks add up, the way most of its nights were scored; level, the first night's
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
const { reportCard } = await import("@/lib/domain/report-card");
const { seriesStandings, DEFAULT_POINTS_TABLE } = await import("@/lib/domain/series");
const { HonoursBoard } = await import("@/components/HonoursBoard");
const { EventReport } = await import("@/components/EventReport");
const { confirmChampion } = await import("@/app/actions/roster");
const { settleFirstPlace } = await import("@/app/actions/first-place");
const { loadEventState } = await import("@/lib/services/tournament");
const { firstPlacesOf } = await import("@/lib/services/side-finish");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { reportStandings } = await import("@/lib/services/event-report");
const { liveBoard } = await import("@/lib/services/live-board");
const { firstPlaceLine } = await import("@/lib/domain/first-place");

type Kind = "medal" | "singles" | "pairs" | "single" | "third" | "scramble";
type Stored = "stroke" | "match";
const ROUNDS: Record<Kind, Record<string, unknown>> = {
  medal: { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
  singles: { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
  pairs: { type: "Round Robin", format: "Four-Ball", scoringBasis: "net" },
  single: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net" },
  third: { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 3, b: 4 }) },
  scramble: { type: "Stroke Play Round", format: "Scramble", scoringBasis: "gross" },
};
const UP = ["a4", "a3", "a2", "a1"];
const DOWN = ["a1", "a2", "a3", "a4"];
const PAIRS: [string, string][] = [["a1", "a2"], ["b1", "b2"], ["c1", "c2"]];
const DAY = new Date("2026-12-12T18:00:00Z");

/** The rounds in order, all closed, in an event stored as `stored`. The medal's cards are the fixture's own. */
function tournament(stored: Stored, kinds: Kind[], o: { order?: string[]; event?: object; field?: Parameters<typeof seed>[1] } = {}) {
  seed(fake, { ...o.field, event: { format: stored, ...o.event } });
  const cards = fake.db.Scorecard;
  fake.db.Stage = [];
  fake.db.Scorecard = [];
  kinds.forEach((kind, position) => {
    const stageId = `s${position}`;
    fake.add("Stage", { id: stageId, eventId: "e", position, holes: 18, handicapAllowance: 100, closedAt: DAY, ...ROUNDS[kind] });
    const match = (a: object, round: number) => fake.add("Match", { eventId: "e", stageId, groupId: "A", round, playerAId: "", playerBId: "", holes: won("A"), scoreStatus: "approved", ...a });
    if (kind === "medal") cards.forEach((c) => fake.add("Scorecard", { ...c, id: `${stageId}-${c.playerId}`, stageId }));
    if (kind === "singles") (o.order ?? UP).forEach((a, i, all) => all.slice(i + 1).forEach((b, j) => match({ playerAId: a, playerBId: b }, i + j + 1)));
    if (kind === "single" || kind === "third") match({ playerAId: "a3", playerBId: "a4" }, 1);
    if (kind === "pairs" || kind === "scramble") {
      PAIRS.filter((members) => members.every((id) => fake.db.Player.some((p) => p.id === id))).forEach((members, i) => {
        const teamId = `${stageId}-t${i}`;
        fake.add("Team", { id: teamId, eventId: "e", stageId, name: `zz side ${i}`, seed: i + 1 });
        members.forEach((playerId, at) => fake.add("TeamMember", { teamId, playerId, position: at }));
        if (kind === "scramble") fake.add("TeamScorecard", { eventId: "e", stageId, teamId, playerId: "", strokes: JSON.stringify([...nine(34 + i), ...nine(36)]) });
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
    lead: said(r.lead[0]?.lines[0]?.names ?? []),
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
const everywhere = (who: string) => ({ report: who, lead: who, shareCard: who, honours: who, season: who, prizes: who });

describe("the last round of singles or of cards decides, whatever the event was stored as", () => {
  it.each<[Stored, Kind[], string]>([
    ["stroke", ["medal", "singles"], "a4"],
    ["match", ["medal", "singles"], "a4"],
    ["stroke", ["singles", "medal"], "b1"],
    ["match", ["singles", "medal"], "b1"],
    ["stroke", ["medal", "pairs"], "b1"],
    ["match", ["singles", "scramble"], "a4"],
    ["stroke", ["medal", "singles", "scramble"], "a4"],
    ["stroke", ["medal", "third"], "b1"],
    ["match", ["singles", "third"], "a4"],
  ])("stored %s, %j: %s is first on every reader, and every place is the same on each", async (stored, kinds, who) => {
    tournament(stored, kinds);
    finish();
    expect(await firstOnEach()).toEqual(everywhere(who));
    const order = await wholeOrder();
    expect(order.season, "CONTROL: four met in the matches, twelve have a medal card").toHaveLength(who === "a4" ? 4 : 12);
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
    ["stroke", ["medal", "single"]],
    ["match", ["medal", "single"]],
    // a4 won the round robin and lost the match after it: he is not first, and no table says a3 is.
    ["match", ["singles", "single"]],
    ["stroke", ["medal", "single", "scramble"]],
    // Set up as matches, so there is no total of its cards: its medal places nobody once another round has come after it.
    ["match", ["medal", "pairs"]],
    ["match", ["singles", "medal", "scramble"]],
    ["stroke", ["pairs", "scramble"]],
    ["match", ["pairs", "scramble"]],
    ["match", ["scramble", "pairs"]],
  ])("stored %s, %j: nobody is first anywhere, and the page says why", async (stored, kinds) => {
    tournament(stored, kinds);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("nobody"));
    expect(await season()).toEqual({});
    const p = await prizes();
    expect([p.players.length, p.players.every((x) => x.place === null), p.flights.every((f) => f.players.every((x) => x.place === null))]).toEqual([12, true, true]);
    expect(await confirmChampion("e")).toMatchObject({ ok: false });
    const r = await report();
    expect(r.totalNote).toContain("No total: the rounds are scored in different ways. Each round has its own result.");
    expect(renderToStaticMarkup(<EventReport report={r} embedded />)).toContain("No total: the rounds are scored in different ways.");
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
  it("a season of matches that ends on a medal night is the matches'", async () => {
    tournament("match", ["singles", "singles", "medal"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("a4"));
  });
  it("a season of medals that ends on a match night is the medals'", async () => {
    tournament("stroke", ["medal", "medal", "singles"], SEASON);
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
    for (const [kinds, who] of [[["medal", "singles"], "b1"], [["singles", "medal"], "a4"]] as [Kind[], string][]) {
      tournament("stroke", kinds, SEASON);
      finish();
      expect(await firstOnEach(), kinds.join()).toEqual(everywhere(who));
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
  it("and so is one that ends on a single match", async () => {
    tournament("stroke", ["medal", "medal", "single"], SEASON);
    finish();
    expect(await firstOnEach()).toEqual(everywhere("b1"));
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A ROUND'S HOLES ARE CHANGED AFTER ITS MATCHES ARE DRAWN (14 Dec 2026). A match stores its own length and a typed result is
 * measured on that, so a round robin or a league week set to another number of holes left its matches at the old one:
 *
 *   9 made 18   a true 7&6 (seven up, six to play: 13 holes played of 18) was refused, "can't happen over 9 holes";
 *   18 made 9   the same 7&6 was taken, thirteen holes of a nine-hole round, and a 3&2 was stored on a card of eighteen:
 *               sixteen holes played, where on nine it ends at the 7th.
 *
 * Through the real actions: the round's holes, the result typed, the absence recorded and put back. The figures are the
 * Rules' (3.2a(3)), not the code's.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setUpLeague, WEEKS } = await import("./league-season-fixture");
const { applyMatchResult, setStageHoles } = await import("@/app/actions/tournament");
const { markAbsentPair } = await import("@/app/actions/league");
const { resolveMatch } = await import("@/lib/domain/match");

type Row = Record<string, unknown>;
const OK = { ok: true };
const blank = (n: number) => JSON.stringify(Array(n).fill(null));
const stage = (id: string) => fake.db.Stage.find((s: Row) => s.id === id)!;
const matchesOf = (stageId: string) => fake.db.Match.filter((m: Row) => m.stageId === stageId);
const lengths = (stageId: string) => [...new Set(matchesOf(stageId).map((m: Row) => (JSON.parse(m.holes as string) as unknown[]).length))];
const resultOf = (id: string) => {
  const holes = JSON.parse(fake.db.Match.find((m: Row) => m.id === id)!.holes as string);
  return [holes.length, resolveMatch(holes).winner, resolveMatch(holes).resultText];
};
const meanwhile = (what: () => void) => {
  fake.hooks.onLock = () => {
    fake.hooks.onLock = null;
    what();
  };
};

/** Two weeks of the league: week one played, over nine holes; week two drawn and not started. */
function leagueWeek(holes: number, ev: Row = {}) {
  setUpLeague(fake, WEEKS.slice(0, 2), ev);
  stage("s1").holes = holes;
  for (const m of matchesOf("s1")) Object.assign(m, { holes: blank(holes), scoreStatus: "pending", scoredAt: null });
  return { round: "s1", match: "m1-0-0" };
}

/** A flight of four, all against all: six matches, none started. */
function roundRobin(holes: number) {
  setUpLeague(fake, [], { shape: "single", leaguePoints: "" });
  fake.add("Stage", { id: "rr", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", holes, scoringBasis: "gross", handicapAllowance: 100, matchKeptBy: "holes" });
  const draw = [["A0", "A3", 1], ["A1", "A2", 1], ["A0", "A2", 2], ["A3", "A1", 2], ["A0", "A1", 3], ["A2", "A3", 3]] as const;
  draw.forEach(([a, b, round], i) => fake.add("Match", { id: `rr${i}`, eventId: "e", stageId: "rr", groupId: "A", round, playerAId: a, playerBId: b, holes: blank(holes) }));
  return { round: "rr", match: "rr0" };
}

beforeEach(() => {
  fake.hooks.onLock = null;
  fake.hooks.failing = "";
});

describe.each([["a round robin", roundRobin], ["a league week", leagueWeek]] as const)("%s, drawn and then given other holes", (_, setUp) => {
  it("nine made eighteen: every match is eighteen, and a 7&6 is taken as typed", async () => {
    const { round, match } = setUp(9);
    expect(await setStageHoles(round, 18)).toEqual(OK);
    expect([stage(round).holes, lengths(round)]).toEqual([18, [18]]);
    // The answer names the match's number as well: what the page's next press says it has seen (`OrderAnswer`).
    expect(await applyMatchResult(match, "A", "7&6")).toEqual({ ...OK, writeNo: expect.any(Number) });
    expect(resultOf(match)).toEqual([18, "A", "7&6"]);
  });

  it("eighteen made nine: a 7&6 is refused, and a 3&2 ends on the 7th", async () => {
    const { round, match } = setUp(18);
    expect(await setStageHoles(round, 9)).toEqual(OK);
    expect([stage(round).holes, lengths(round)]).toEqual([9, [9]]);
    await expect(applyMatchResult(match, "B", "7&6")).rejects.toThrow('"7&6" can\'t happen over 9 holes.');
    expect(await applyMatchResult(match, "B", "3&2")).toEqual({ ...OK, writeNo: expect.any(Number) });
    expect(resultOf(match)).toEqual([9, "B", "3&2"]);
  });

  it("the same number of holes again writes no match", async () => {
    const { round } = setUp(18);
    fake.hooks.failing = "match.updateMany";
    expect(await setStageHoles(round, 18)).toEqual(OK);
  });

  it("a hole tapped while the press waited: refused in words, and the hole, the other matches and the length stay", async () => {
    const { round, match } = setUp(18);
    const tapped = JSON.stringify(["A", ...Array(17).fill(null)]);
    meanwhile(() => void (fake.db.Match.find((m: Row) => m.id === match)!.holes = tapped));
    expect(await setStageHoles(round, 9)).toEqual({ ok: false, error: expect.stringContaining("scores") });
    expect([stage(round).holes, lengths(round)]).toEqual([18, [18]]);
    expect(fake.db.Match.find((m: Row) => m.id === match)!.holes).toBe(tapped);
  });
});

describe("only this round, and only matches nobody has touched", () => {
  it("the week already played keeps every hole of it", async () => {
    leagueWeek(9);
    const before = matchesOf("s0").map((m: Row) => ({ ...m }));
    expect(await setStageHoles("s1", 18)).toEqual(OK);
    expect(matchesOf("s0")).toEqual(before);
    expect(stage("s0").holes).toBe(9);
  });

  const card = (strokes: unknown[], pickedUp: unknown[] = [], stageId = "s1") =>
    fake.add("TeamScorecard", { eventId: "e", stageId, teamId: matchesOf("s1")[0].teamAId, matchId: "", playerId: "zz", strokes: JSON.stringify(strokes), pickedUp: JSON.stringify(pickedUp) });
  it.each<[string, () => void]>([
    ["a hole", () => void (matchesOf("s1")[0].holes = JSON.stringify(["H", ...Array(17).fill(null)]))],
    ["a typed result", () => void (matchesOf("s1")[0].holes = JSON.stringify([...Array(7).fill("A"), ...Array(5).fill("H"), ...Array(6).fill(null)]))],
    ["one stroke on a card", () => void card([5, ...Array(17).fill(null)])],
    ["a ball picked up and nothing else", () => void card(Array(18).fill(null), [true])],
    ["a concession", () => void (matchesOf("s1")[0].forfeitedBy = matchesOf("s1")[0].teamAId)],
    ["a result being settled", () => void (matchesOf("s1")[0].scoreStatus = "disputed")],
  ])("%s on one match: refused, and nothing is written", async (_, put) => {
    leagueWeek(18);
    put();
    const before = matchesOf("s1").map((m: Row) => ({ ...m }));
    const r = await setStageHoles("s1", 9);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/clear/i) });
    expect(matchesOf("s1")).toEqual(before);
    expect(stage("s1").holes).toBe(18);
  });

  it("CONTROL: a card the same side has in ANOTHER round is not this round begun", async () => {
    leagueWeek(18);
    card([5, ...Array(8).fill(null)], [], "s0");
    expect(await setStageHoles("s1", 9)).toEqual(OK);
    expect(lengths("s1")).toEqual([9]);
  });

  it("CONTROL: a round of cards has no matches, and its length changes as it did", async () => {
    leagueWeek(9);
    fake.add("Stage", { id: "medal", eventId: "e", position: 2, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" });
    const before = fake.db.Match.map((m: Row) => ({ ...m }));
    expect(await setStageHoles("medal", 9)).toEqual(OK);
    expect(stage("medal").holes).toBe(9);
    expect(fake.db.Match).toEqual(before);
  });
});

describe("a league pair recorded as not turning up", () => {
  const PUT_IT_BACK =
    "A pair is recorded as not turning up for one of its matches. Press Put it back on that match, under This week's meetings, then change the holes.";
  const later = { leagueAbsentPair: JSON.stringify({ now: "later", kept: {} }) };
  const halve = { leagueAbsentPair: JSON.stringify({ now: "halve", kept: {} }) };

  // Played later, and neither pair came, leave a blank card: only the mark on the match says anything was recorded.
  it.each<[string, Row, string]>([
    ["played later", later, "s1A0"],
    ["neither pair came", {}, "both"],
  ])("%s: refused in words, and once put back the holes change", async (_, ev, who) => {
    leagueWeek(9, ev);
    const id = "m1-0-0"; // A's first pair v C's
    expect(await markAbsentPair(id, who)).toEqual(OK);
    expect(await setStageHoles("s1", 18)).toEqual({ ok: false, error: PUT_IT_BACK });
    expect([stage("s1").holes, lengths("s1")]).toEqual([9, [9]]);
    expect(fake.db.Match.find((m: Row) => m.id === id)!.absentSide).toBe(who);

    expect(await markAbsentPair(id, "")).toEqual(OK);
    expect(await setStageHoles("s1", 18)).toEqual(OK);
    expect(lengths("s1")).toEqual([18]);
  });

  // The pair loses, or the match is halved: that is a result, and the round has one.
  it.each<[string, Row]>([["the pair loses", {}], ["the match is halved", halve]])("%s: a result, so the round's own rule refuses", async (_, ev) => {
    leagueWeek(9, ev);
    expect(await markAbsentPair("m1-0-0", "s1A0")).toEqual(OK);
    const before = matchesOf("s1").map((m: Row) => ({ ...m }));
    expect(await setStageHoles("s1", 18)).toEqual({ ok: false, error: expect.stringMatching(/clear/i) });
    expect(matchesOf("s1")).toEqual(before);
  });

  it("recorded while the press waited: the same words, and nothing is written", async () => {
    leagueWeek(9);
    meanwhile(() => void (matchesOf("s1")[0].absentSide = "both"));
    expect(await setStageHoles("s1", 18)).toEqual({ ok: false, error: PUT_IT_BACK });
    expect([stage("s1").holes, lengths("s1")]).toEqual([9, [9]]);
  });
});

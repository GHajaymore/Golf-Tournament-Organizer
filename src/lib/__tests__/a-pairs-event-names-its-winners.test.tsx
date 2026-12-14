import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { nine, seed } from "./medal-fixture";

/**
 * THE WINNERS OF A PAIRS EVENT, on the honours board and in the season (ruling on F5, 14 Dec 2026). The board named every
 * pair's place; the honours board said "No ranked results yet" under it and the season gave its winners nothing.
 *
 * BY HAND, a four-ball on gross, par 72: b1 and b2 36 and 34, a1 and a2 34 and 36, c1 and c2 72, a3 and a4 76. The first
 * two are level on 70, and 34 on the last nine beats 36. Partners hold the side's place together, so the eight players
 * finish 1, 1, 3, 3, 5, 5, 7, 7: the winners share what 1st and 2nd are worth, 90 each, and the second pair 60 each.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/series", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));

const { championSuggestions, honoursBoard } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { eventReport } = await import("@/lib/services/event-report");
const { seriesStandings, DEFAULT_POINTS_TABLE } = await import("@/lib/domain/series");
const { HonoursBoard } = await import("@/components/HonoursBoard");
const { confirmChampion } = await import("@/app/actions/roster");

type Nines = [number, number];
const PAIRS: Array<[string, string]> = [["a1", "a2"], ["b1", "b2"], ["c1", "c2"], ["a3", "a4"]];
const FIRST: Nines[] = [[34, 36], [36, 34], [36, 36], [38, 38]];
const strokes = ([out, back]: Nines) => JSON.stringify([...nine(out), ...nine(back)]);
/** Each pair's card on one round: one ball for the side, or each partner's own, the first of them carrying the side's score. */
const sides = (stageId: string, cards: Nines[], oneBall: boolean, named = (i: number) => `zz side ${i}`) =>
  PAIRS.forEach((members, i) => {
    const teamId = `${stageId}-t${i}`;
    fake.add("Team", { id: teamId, eventId: "e", stageId, name: named(i), seed: i + 1 });
    members.forEach((playerId, position) => fake.add("TeamMember", { teamId, playerId, position }));
    if (oneBall) fake.add("TeamScorecard", { eventId: "e", stageId, teamId, playerId: "", strokes: strokes(cards[i]) });
    else members.forEach((playerId, j) => fake.add("TeamScorecard", { eventId: "e", stageId, teamId, playerId, strokes: strokes(j === 0 ? cards[i] : [45, 45]) }));
  });
const finish = (on = "2026-12-14T19:00:00Z") => Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date(on) });
const pairsEvent = (format = "Four-Ball", cards = FIRST, oneBall = false, named?: (i: number) => string) => {
  seed(fake, { stage: { format, scoringBasis: "gross" }, flights: [] });
  fake.db.Scorecard = [];
  sides("s0", cards, oneBall, named);
};
const season = async () =>
  Object.fromEntries(seriesStandings([(await finishOrderFor("e"))!], { pointsTable: DEFAULT_POINTS_TABLE, bestOf: 0, minEvents: 0 }).map((s) => [s.memberId.slice(2), s.total]));
const screen = async () => renderToStaticMarkup(<HonoursBoard board={await honoursBoard("o")} pending={await championSuggestions("o")} canEdit />).replace(/<!-- -->/g, "").replace(/&amp;/g, "&");
const onTheBoard = async () => (await honoursBoard("o")).flatMap((y) => y.entries.map((e) => e.championName));

beforeEach(() => pairsEvent());

describe("the honours board", () => {
  it("offers the winning pair with what they won on, and keeps their names", async () => {
    finish();
    expect(await screen()).toContain("Won by <b>zz side 1 (zz b1 & zz b2)</b>, 70 gross.");
    expect(await confirmChampion("e", "a1")).toEqual({ ok: true, championName: "zz side 1 (zz b1 & zz b2)" });
    expect(await onTheBoard()).toEqual(["zz side 1 (zz b1 & zz b2)"]);
    // A player's id would file a pair's title under one of them.
    expect(fake.db.HonoursEntry.map((h) => h.playerId)).toEqual([""]);
    const r = (await eventReport("e"))!;
    expect([r.first!.names.join(), r.first!.figure], "the report still says what they won on").toEqual([expect.stringContaining("zz b1 & zz b2"), expect.stringContaining("70")]);
  });

  it("a side nobody named is its two players", async () => {
    pairsEvent("Four-Ball", FIRST, false, (i) => PAIRS[i].map((p) => `zz ${p}`).join(" / "));
    finish();
    expect(await screen()).toContain("Won by <b>zz b1 & zz b2</b>, 70 gross.");
  });

  it("two pairs level on every step share it, on one line, in one press", async () => {
    pairsEvent("Four-Ball", [[36, 34], [36, 34], [36, 36], [38, 38]]);
    finish();
    const html = await screen();
    expect(html).toContain("<b>zz side 0 (zz a1 & zz a2), and zz side 1 (zz b1 & zz b2)</b> share first place, 70 gross.");
    // A play-off between sides has nowhere to be said, so nobody is sent to look for it.
    expect(html).not.toContain("recorded on Results");
    expect(await confirmChampion("e")).toMatchObject({ ok: true });
    expect(await onTheBoard()).toEqual(["zz side 0 (zz a1 & zz a2), and zz side 1 (zz b1 & zz b2)"]);
    // Four players level for first: 100, 80, 65 and 55 between them.
    expect(await season()).toMatchObject({ a1: 75, a2: 75, b1: 75, b2: 75, c1: 47.5 });
  });

  it("CONTROL: not finished, nobody is offered", async () => {
    expect(await championSuggestions("o")).toEqual([]);
    expect(await confirmChampion("e")).toMatchObject({ ok: false });
  });
});

describe("the season", () => {
  it.each([["Four-Ball", false], ["Foursomes", true], ["Greensomes", true], ["Scramble", true]])("%s: 90 to each winner, 60 to each of the second pair", async (format, oneBall) => {
    pairsEvent(format, FIRST, oneBall);
    finish();
    expect(await season()).toEqual({ b1: 90, b2: 90, a1: 60, a2: 60, c1: 47.5, c2: 47.5, a3: 38, a4: 38 });
  });

  it("two rounds: the pairs' total decides, not the first round", async () => {
    // Over the two: 142, 143, 140 and 156.
    fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100, closedAt: new Date("2026-12-13T18:00:00Z") });
    sides("s1", [[36, 36], [37, 36], [34, 34], [40, 40]], false);
    finish();
    expect(await season()).toEqual({ c1: 90, c2: 90, a1: 60, a2: 60, b1: 47.5, b2: 47.5, a3: 38, a4: 38 });
    expect(await screen()).toContain("Won by <b>zz side 2 (zz c1 & zz c2)</b>, 140 gross.");
  });

  it("one completed before the line keeps the season it was part of; reopened and completed again, it scores", async () => {
    finish("2026-12-11T19:00:00Z");
    expect(await season()).toEqual({});
    finish();
    expect((await season()).b1).toBe(90);
  });

  it("CONTROL: a medal's season is still the players' own table", async () => {
    seed(fake);
    finish();
    expect(await season()).toMatchObject({ b1: 100, b2: 80, a1: 65, c1: 55, c2: 50 });
  });
});

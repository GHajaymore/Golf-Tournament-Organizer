import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { drawnWords } from "./drawn-words";
import { seed, type Row } from "./medal-fixture";

/**
 * THE PAIRS' ROUND ROBIN BREAKS ITS TIES BY THE STEPS THE RULES PAGE PRINTS (14 Dec 2026), on every screen that draws the table and
 * in the cut that is taken out of it. The page said "Head-to-head result, then Hole differential", and the table read the holes.
 *
 * FOUR PAIRS, BY HAND, a win worth 1 (the same four as the last cells of `matrix-team-match-standings.test.ts`):
 *   P 2 points, holes +11. Q 2 points, holes +1, and Q beat P. R and S 1 point, holes -6 each, and R beat S.
 * Their players have decimal indexes, the lowest in P and in S: a pair has no handicap of its own, so that step parts nobody.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirected to ${to}`); },
  notFound: () => { throw new Error("not found"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const VIEWER = { userId: "u", name: "zz Sec", email: "a1@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o", guest: null };
vi.mock("@/lib/page-helpers", () => ({ requirePlayingViewer: async () => VIEWER, requireScreen: async () => VIEWER }));
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => VIEWER }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
// None of it about the table, and each a component that waits, which a plain drawing cannot.
vi.mock("@/lib/services/event-next", async (orig) => ({ ...(await orig<object>()), eventNextFor: async () => null }));
vi.mock("@/components/CommentaryFeed", () => ({ CommentaryFeed: () => null }));
vi.mock("@/components/CommentaryPanel", () => ({ CommentaryPanel: () => null }));
vi.mock("@/components/PublicContests", () => ({ PublicContests: () => null }));
vi.mock("@/components/DemoClubLabel", () => ({ DemoClubLabel: () => null }));

const { defaultBoard } = await import("@/app/(app)/leaderboard/default-board");
const { PublicBoard, boardEventOf } = await import("@/components/PublicBoard");
const { default: PhoneBoard } = await import("@/app/(player)/me/board/page");
const { default: RulesPage } = await import("@/app/(app)/rules/page");
const { loadEventState } = await import("@/lib/services/tournament");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { weekViewFor } = await import("@/lib/services/week-view");
const { sideCutOutcome } = await import("@/lib/services/draw-sides");

/** id, flight, start hole, index, and no card of his own. */
const FIELD: [string, string, number, number, number, number][] = [
  ["a1", "A", 1, 4.6, 0, 0], ["a2", "A", 1, 5.3, 0, 0], ["b1", "A", 1, 12.4, 0, 0], ["b2", "A", 1, 13.7, 0, 0],
  ["c1", "A", 1, 20.1, 0, 0], ["c2", "A", 1, 21.8, 0, 0], ["d1", "A", 1, 6.2, 0, 0], ["d2", "A", 1, 8.9, 0, 0],
];
const PAIRS: [string, string, string][] = [["P", "a1", "a2"], ["Q", "b1", "b2"], ["R", "c1", "c2"], ["S", "d1", "d2"]];
const card = (s: string) => JSON.stringify(Array.from({ length: 18 }, (_, i) => (s[i] === "A" || s[i] === "H" ? s[i] : null)));
const ONE_UP = card("A" + "H".repeat(17));
const SIX_AND_FIVE = card("AAAAAA" + "H".repeat(7));
/** The winner, the beaten pair, and the card. */
const WON: [string, string, string][] = [["Q", "P", ONE_UP], ["P", "R", SIX_AND_FIVE], ["P", "S", SIX_AND_FIVE], ["Q", "R", ONE_UP], ["S", "Q", ONE_UP], ["R", "S", ONE_UP]];

function roundRobin(event: Row = {}) {
  seed(fake, {
    event: { format: "match", leaderboardVisibility: "public", ...event },
    stage: { type: "Round Robin", format: "Four-Ball" },
    field: FIELD,
    flights: ["A"],
  });
  PAIRS.forEach(([name, ...players], i) => {
    fake.add("Team", { id: name, eventId: "e", stageId: "s0", name: `zz ${name}`, seed: i + 1 });
    players.forEach((playerId, position) => fake.add("TeamMember", { teamId: name, playerId, position }));
  });
  WON.forEach(([a, b, holes], i) =>
    fake.add("Match", { eventId: "e", stageId: "s0", groupId: "A", round: i + 1, playerAId: "", playerBId: "", teamAId: a, teamBId: b, holes, scoreStatus: "confirmed" }),
  );
}
const COMMITTEE = [["1", "zz Q"], ["2", "zz P"], ["3", "zz R"], ["4", "zz S"]];
const BY_HOLES = [["1", "zz P"], ["2", "zz Q"], ["3", "zz R"], ["3", "zz S"]];

/** The first two cells of every row a person reads: the place and the pair. */
const read = (html: string) =>
  (html.split("Holes ±")[1]?.split("</tbody>")[0] ?? "")
    .split("<tr")
    .slice(1)
    .map((tr) => tr.split("<td").slice(1, 3).map((td) => drawnWords(`<td${td.split("</td>")[0].split("</strong>")[0]}`).trim()));
const publicBoard = async (clubhouse: boolean) =>
  renderToStaticMarkup(await PublicBoard({ event: boardEventOf(fake.db.Event[0] as never), clubhouse, reportHref: null }));
const SCREENS: [string, () => Promise<string>][] = [
  ["the organizer's board", async () => renderToStaticMarkup(await defaultBoard({ ...VIEWER, role: "admin", viewRole: "admin" } as never, (await loadEventState("e"))!, {}))],
  ["the public link", () => publicBoard(false)],
  ["the clubhouse TV", () => publicBoard(true)],
  ["the phone's Board tab", async () => renderToStaticMarkup(await PhoneBoard({ searchParams: Promise.resolve({}) }))],
];

describe.each(SCREENS)("%s", (_, html) => {
  it("lists the pairs by the committee's steps, the winner of the meeting first", async () => {
    roundRobin();
    expect(read(await html())).toEqual(COMMITTEE);
    roundRobin({ tiebreakers: JSON.stringify(["holes-won-ratio"]) });
    expect(read(await html()), "CONTROL: a committee that puts the holes first").toEqual(BY_HOLES);
  });
});

describe("what else reads the pairs' table", () => {
  const table = async () => (await teamMatchBoard("e", "s0", "Four-Ball")).map((r) => [String(r.rank), r.name]);

  it("the rules page prints the order the table is in", async () => {
    roundRobin();
    expect(drawnWords(renderToStaticMarkup(await RulesPage()))).toContain("TiesHead-to-head result, then Hole differential");
    expect(await table()).toEqual(COMMITTEE);
  });

  it("the week's sheet has the board's places", async () => {
    roundRobin();
    const sides = (await weekViewFor("e", "s0"))!.sides;
    expect(sides.map((s) => [s.teamId, s.position]).sort()).toEqual([["P", 2], ["Q", 1], ["R", 3], ["S", 4]]);
  });

  it("a cut that takes one pair on the table's own places sends the one that won the meeting", async () => {
    const through = async () => {
      const cut = { cutScope: "overall", cutMode: "count", cutCount: 1, cutPercent: 0, cutTies: "countback", cutTieDecisions: "" };
      const made = await sideCutOutcome("e", { id: "s0", format: "Four-Ball", holes: 18 }, cut, new Set());
      return "refused" in made ? made.refused : [...made.outcome.through];
    };
    roundRobin();
    expect(await through()).toEqual(["Q"]);
    roundRobin({ tiebreakers: JSON.stringify(["holes-won-ratio"]) });
    expect(await through(), "CONTROL").toEqual(["P"]);
  });

  it("CONTROL: a step that says nothing of a pair parts nobody, though the players' indexes differ", async () => {
    roundRobin({ tiebreakers: JSON.stringify(["lower-handicap"]) });
    expect(await table()).toEqual([["1", "zz P"], ["1", "zz Q"], ["3", "zz R"], ["3", "zz S"]]);
  });

  it("a tournament completed before the day keeps the table it published; one completed since follows the committee", async () => {
    roundRobin({ status: "completed", completedAt: new Date("2026-12-11T18:00:00Z") });
    expect(await table()).toEqual(BY_HOLES);
    expect(read(await publicBoard(false)), "on the public link").toEqual(BY_HOLES);
    roundRobin({ status: "completed", completedAt: new Date("2026-12-14T18:00:00Z") });
    expect(await table()).toEqual(COMMITTEE);
  });
});

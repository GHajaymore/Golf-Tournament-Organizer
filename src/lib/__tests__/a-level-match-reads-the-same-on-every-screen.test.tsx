import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drawnWords } from "./drawn-words";
import { seed, type Row } from "./medal-fixture";

/**
 * WHAT A LEVEL MATCH DOES, AND WHAT A NET MATCH IS PLAYED OFF, READ WHERE A PERSON READS THEM (rulings 1 and 2 of RD-08, 14 Dec
 * 2026): both rules pages, a player's Today, the line over a casual match, the printed card and the report. The pages are drawn and
 * the services asked, over one event in memory. `each-shape-prints-its-own-tie-rule.test.ts` holds the rule; this holds its readers.
 *
 * BY HAND. One match, a1 against b1, level after eighteen: b1 won the first hole, a1 the last and the rest were halved. The club
 * counts its round robins back, so a countback (the last nine) gives a ROUND ROBIN match to a1. A single match goes to extra holes
 * and a cup's is halved, so there it is nobody's, whatever the club chose for its round robins.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const A1 = { userId: "u", name: "zz a1", email: "a1@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o", guest: null };
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirected to ${to}`); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => A1 }));
vi.mock("@/lib/page-helpers", () => ({ requireScreen: async () => A1, requirePlayingViewer: async () => A1 }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));

const { default: OrganizerRules } = await import("@/app/(app)/rules/page");
const { default: PlayerRules } = await import("@/app/(player)/me/rules/page");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { casualStanding } = await import("@/lib/services/casual-round");
const { printKit } = await import("@/lib/services/print-kit");
const { eventReport } = await import("@/lib/services/event-report");

const COUNTBACK = JSON.stringify(["last-9", "last-6", "last-3", "last-1"]);
const LEVEL = JSON.stringify(["B", ...Array(16).fill("H"), "A"]);

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
});
/** One round of one match, played level. */
function levelMatch(type: string, o: { stage?: Row; event?: Row } = {}) {
  seed(fake, {
    event: { format: "match", matchTiebreakers: COUNTBACK, ...o.event },
    stage: { type, format: "Match Play", lineupPublished: true, ...o.stage },
    flights: ["A", "B"],
  });
  fake.db.Scorecard = [];
  fake.add("Match", { eventId: "e", stageId: "s0", groupId: "A", round: 1, playerAId: "a1", playerBId: "b1", holes: LEVEL, scoreStatus: "approved" });
}
const state = async () => (await loadEventState("e"))!;

describe.each([
  ["the organizer's rules page", async () => drawnWords(renderToStaticMarkup(await OrganizerRules()))],
  ["the player's rules page", async () => drawnWords(renderToStaticMarkup(await PlayerRules()))],
])("%s", (_, words) => {
  it("says the club's own answer for a level match of a round robin", async () => {
    levelMatch("Round Robin");
    expect(await words()).toContain("A level matchCard countback: last 9, 6, 3, then the last hole");
    levelMatch("Round Robin", { event: { matchTiebreakers: JSON.stringify(["halved"]) } });
    expect(await words(), "CONTROL: a club that leaves it halved").toContain("A level matchStays halved");
  });

  it("starts a back nine's extra holes on the 10th, and a full round's on the 1st", async () => {
    levelMatch("Single Match Stage", { stage: { holes: 9, nine: "back" } });
    expect(await words()).toContain("TiesExtra holes from the 10th, hole by hole. Strokes are given as in the round.");
    levelMatch("Single Match Stage");
    expect(await words(), "CONTROL").toContain("TiesExtra holes from the 1st, hole by hole. Strokes are given as in the round.");
  });

  it("names the team that holds the cup and keeps it", async () => {
    levelMatch("Team Session", { event: { cupHolderGroupId: "B" } });
    Object.assign(fake.db.Group.find((g) => g.id === "B")!, { name: "zz Blues" });
    expect(await words()).toContain("TiesA level match is halved: half a point each.");
    expect(await words()).toContain("If the cup is levelzz Blues hold the cup and keep it.");
    levelMatch("Team Session");
    expect(await words(), "CONTROL: a cup with no holder").not.toContain("If the cup is level");
  });
});

describe("the same match, where its players read it", () => {
  const today = async (who: string) => (await meFor(await state(), `${who}@example.invalid`)).round!.matches.map((m) => m.state);

  it("a player's Today: halved in a cup and in a single match, and the countback's in a round robin", async () => {
    for (const type of ["Team Session", "Single Match Stage"]) {
      levelMatch(type);
      expect([type, await today("a1"), await today("b1")]).toEqual([type, ["Halved"], ["Halved"]]);
    }
    levelMatch("Round Robin");
    expect((await today("a1"))[0], "CONTROL: the round robin is counted back").toMatch(/^Won on the countback/);
    expect(await today("b1")).toEqual(["Lost on the countback"]);
  });

  it("the one line over a casual match says the same", async () => {
    const line = async (type: string) => {
      levelMatch(type, { event: { shape: "match" } });
      return (await casualStanding(await state())).matchLine;
    };
    expect(await line("Single Match Stage")).toBe("Halved — all square after 18");
    expect(await line("Round Robin"), "CONTROL").toMatch(/^zz a1 won on the countback/);
  });
});

describe("what a net match is played off", () => {
  /** A single match still stored on the stroke-play format, whose own figure is 95%: its matches are priced as match play, at 100%. */
  const STORED = { format: "Stroke Play" };

  it("the printed card says the figure the match is priced at, and nothing where it is gross", async () => {
    const said = async (stage: Row) => {
      levelMatch("Single Match Stage", { stage: { handicapAllowance: 0, ...stage } });
      return (await printKit("e", { stageId: "s0", origin: "https://zz.example.invalid" })).card?.teamRound?.allowanceSaid;
    };
    expect(await said(STORED)).toBe("100%");
    expect(await said({ handicapAllowance: 90 }), "the committee's own").toBe("90%");
    expect(await said({ scoringBasis: "gross" })).toBe("");
  });

  it("the report says it too, as the rules page did", async () => {
    const said = async (stage: Row) => {
      levelMatch("Single Match Stage", { stage: { handicapAllowance: 0, ...stage } });
      return (await eventReport("e"))!.facts.map((f) => f.value).find((v) => v.includes("match play"))!;
    };
    expect(await said({})).toMatch(/^Net match play, .*, 100% of handicap$/);
    expect(await said({ handicapAllowance: 90 })).toMatch(/, 90% of handicap$/);
    expect(await said({ scoringBasis: "gross" }), "CONTROL: a gross match gives no strokes").toMatch(/^Gross match play, (?!.*of handicap)/);
  });
});

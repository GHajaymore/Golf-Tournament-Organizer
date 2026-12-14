import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CLOSED, ONE, SCRATCH, c, roundsFixture } from "./rounds-fixture";

/**
 * WHAT THE SCREENS SAY ABOUT A TOTAL (rulings 1, 3 and 4, 13 Dec 2026): the real views, from the real services over a
 * database in memory, drawn. The figures are worked in `totals-over-several-rounds` and `a-pair-keeps-its-own-total`.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/week", useSearchParams: () => new URLSearchParams(), redirect: vi.fn(), notFound: vi.fn() }));
const { clear, base, stage, field, card, side } = roundsFixture(fake);

const { weekViewFor } = await import("@/lib/services/week-view");
const { eventPairTotals } = await import("@/lib/services/pair-totals");
const { eventReport } = await import("@/lib/services/event-report");
const { loadEventState } = await import("@/lib/services/tournament");
const { WeekClient } = await import("@/components/WeekClient");
const { PairTotalsTable } = await import("@/components/TeamLeaderboard");
const { EventReport } = await import("@/components/EventReport");
const { OwnResultHeading } = await import("@/components/TotalNote");
const { LeaderboardTable } = await import("@/components/LeaderboardTable");
const { PlayerLeaderboard } = await import("@/components/PlayerLeaderboard");
const { standingRows } = await import("@/lib/services/tournament");
/** What a reader of the page reads: the text between the tags, and nothing of a stylesheet. */
const after = (part: string, end: string) => part.slice(part.indexOf(end) + end.length);
const words = (html: string) => {
  const [head, ...styled] = html.split("<style");
  const [start, ...tagged] = [head, ...styled.map((p) => after(p, "</style>"))].join("").split("<");
  return [start, ...tagged.map((p) => after(p, ">"))].join(" ").replaceAll("&#x27;", "'").replaceAll("&rsquo;", "'").split(/\s+/).join(" ");
};
const draw = (el: Parameters<typeof renderToStaticMarkup>[0]) => words(renderToStaticMarkup(el));
beforeEach(clear);

describe("the week sheet of a season with a medal week", () => {
  const season = () => {
    base({ standingsOver: "season", attendanceMode: "everyone" });
    for (const [i, w] of ["w1", "w2", "w3"].entries()) stage(w, i + 1, { format: "Stableford", closedAt: CLOSED });
    stage("w4", 4);
    field(SCRATCH, "ann", "bea");
    for (const w of ["w1", "w2", "w3"]) {
      card(w, "ann", c(ONE, 2)); // 34
      card(w, "bea", c(ONE, -4)); // 40
    }
  };
  const NOTE = "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result.";

  it("before a ball is struck: own result, and the season is still there", async () => {
    season();
    const out = draw(<WeekClient view={(await weekViewFor("e", "w4"))!} canManageMoney={false} />);
    for (const said of ["Own result", "No scores are in for week 4 yet", "zz bea 120", "zz ann 102", NOTE]) expect(out).toContain(said);
  });

  it("with the medal in: its result is headed as its own and the table is not moved by it", async () => {
    season();
    card("w4", "ann", c(ONE, -1));
    const out = draw(<WeekClient view={(await weekViewFor("e", "w4"))!} canManageMoney={false} />);
    for (const said of ["Own result", "this week is not in the total", "zz bea 120", NOTE]) expect(out).toContain(said);
    expect(out).not.toContain("Standings after this week");
  });

  it("CONTROL: a week that counts is headed Results", async () => {
    season();
    const out = draw(<WeekClient view={(await weekViewFor("e", "w3"))!} canManageMoney={false} />);
    expect(out).toContain("Results");
    expect(out).toContain("Standings after this week");
    expect(out).not.toContain("Own result");
  });
});

describe("the pairs' totals table", () => {
  const weekend = async (sunday: Record<string, string[]>) => {
    base({ status: "completed" });
    const g = { format: "Four-Ball", scoringBasis: "gross", closedAt: CLOSED };
    stage("r1", 1, g);
    stage("r2", 2, g);
    field(SCRATCH, "x1", "x2", "y1", "y2");
    side("r1", "X", ["x1", "x2"], c(ONE, -5));
    side("r1", "Y", ["y1", "y2"], c(ONE, -3));
    for (const [name, who] of Object.entries(sunday)) side("r2", name, who, c(ONE, 0));
    return (await eventPairTotals((await loadEventState("e"))!))!;
  };

  it("says why beside a pair with no total, and keeps the others'", async () => {
    const out = draw(<PairTotalsTable totals={await weekend({ Y: ["y1", "y2"] })} />);
    expect(out).toMatch(/1 Pair Y zz y1 · zz y2 68 71 139/);
    expect(out).toMatch(/— Pair X zz x1 · zz x2 No total: did not play Round 2\. 66 — —/);
  });

  it("says the one sentence where nobody has one", async () => {
    const out = draw(<PairTotalsTable totals={await weekend({ X: ["x1", "y2"], Y: ["y1", "x2"] })} />);
    expect(out.trim()).toBe("No 36-hole total: no pair played both rounds together.");
  });
});

describe("over a round being played that is not in the total", () => {
  const heading = "Round 4, Medal (net). Own result, not in the total.";
  it("says what it is, with the total one press away, and nothing to press on the clubhouse screen", () => {
    const html = renderToStaticMarkup(<OwnResultHeading heading={heading} carry="preview=new" />);
    expect(words(html).trim()).toBe(`${heading} Overall`);
    expect(html).toContain('href="?preview=new&amp;round=overall"');
    expect(draw(<OwnResultHeading heading={heading} press={false} />).trim()).toBe(heading);
    expect(renderToStaticMarkup(<OwnResultHeading heading="" />)).toBe("");
  });
});

describe("a player who missed the cut into a final scored another way", () => {
  it("is third, with the words and no score, on the organizer's board and on the phone's", async () => {
    base({ status: "completed" });
    stage("r1", 1, { format: "Stableford", closedAt: CLOSED });
    stage("r2", 2, { closedAt: CLOSED, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutTies: "ties", cutMadeAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    for (const [p, over] of [["ann", 0], ["bea", 1], ["cat", 2]] as const) card("r1", p, c(ONE, over)); // 36, 35, 34
    card("r2", "ann", c(ONE, 5)); // 76
    card("r2", "bea", c(ONE, 3)); // 74
    const rows = standingRows((await loadEventState("e"))!);
    expect(draw(<LeaderboardTable isStroke rows={rows} />)).toMatch(/3 zz cat Missed the cut \(34 points\)( —)+/);
    const phone = draw(<PlayerLeaderboard isStroke rows={rows} holes={18} unit="net strokes" />);
    expect(phone).toMatch(/3 zz cat missed the cut \(34 points\) –/);
    expect(phone).not.toContain("not started");
  });
});

describe("the report", () => {
  it("carries the sentence under its table", async () => {
    base({ status: "completed" });
    stage("r1", 1, { format: "Stableford", closedAt: CLOSED });
    stage("r2", 2, { closedAt: CLOSED });
    field(SCRATCH, "ann", "bea");
    for (const r of ["r1", "r2"]) for (const p of ["ann", "bea"]) card(r, p, c(ONE, p === "ann" ? 0 : 2));
    const report = (await eventReport("e", { kind: "staff" } as never))!;
    expect(report.totalNote).toBe("The overall result is Round 1's (Stableford). Round 2 (Medal, net) has its own result.");
    expect(draw(<EventReport report={report} embedded />)).toContain(report.totalNote);
  });
});

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { ResultsSheet } from "@/components/card/ResultsSheet";
import { CardStrip, type StripHole } from "@/components/card/CardStrip";
import type { StandingRow } from "@/components/LeaderboardTable";
import { stripComments } from "./source";
import { exportStatus, officeCode } from "@/lib/domain/csv-export";

/**
 * C3: the results sheet and the leader's card strip (design C). Drawn here with
 * invented data; nothing mounts them until the mount PR.
 *
 * The fixture's rows stand for `resultsSheetRows(state)`: they arrive already
 * in the board's order and the sheet must draw them in it. The order is NOT the
 * order of net — the withdrawn and disqualified rows carry low nets and sit
 * last — so a component that re-sorted by net or by rank would move them.
 */

const row = (id: string, rank: number, over: Partial<StandingRow> = {}): StandingRow => ({
  id,
  rank,
  ranked: rank > 0,
  started: true,
  name: `Zz ${id}`,
  flight: "",
  advancing: false,
  record: "",
  diff: "",
  pts: "",
  played: 0,
  wins: 0,
  ties: 0,
  losses: 0,
  gross: 80,
  net: 70,
  toPar: 0,
  points: 0,
  thru: 18,
  holesOwed: 18,
  ...over,
});

// Ranked by net (lower is better): 65, 67, 70, 70, 72; then WD, DNS and DQ beneath, whatever their figures.
const ROWS: StandingRow[] = [
  row("alpha", 1, { gross: 73, net: 65 }),
  row("bravo", 2, { gross: 77, net: 67 }),
  row("charlie", 3, { gross: 80, net: 70 }),
  row("delta", 3, { gross: 82, net: 70 }),
  row("echo", 5, { gross: 84, net: 72 }),
  row("foxtrot", 0, { ranked: false, withdrew: true, gross: 60, net: 50, thru: 9 }),
  row("golf", 0, { ranked: false, started: false, didNotStart: true, thru: 0 }),
  row("hotel", 0, { ranked: false, disqualified: true, gross: 61, net: 51 }),
];

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const names = (out: string) => [...out.matchAll(/<th scope="row" class="c-who">(?:<button[^>]*>)?(Zz \w+)/g)].map((m) => m[1]);

// Par 72 card: out 4 4 3 5 4 4 3 5 4 = 36, in 4 3 5 4 4 4 3 5 4 = 36.
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4];
// Alpha's card, worked a second way, by marks against par:
//   out: h2 5 on par 4 (+1), h4 4 on par 5 (-1), h6 5 on par 4 (+1), h7 2 on par 3 (-1) = 0       -> 36
//   in:  h12 6 on par 5 (+1), h14 3 on par 4 (-1), h18 5 on par 4 (+1)                            -> 72 + 1 = 37
//   gross 73; playing handicap 8; net 65.
const SCORES = [4, 5, 3, 4, 4, 5, 2, 5, 4, 4, 3, 6, 4, 3, 4, 3, 5, 5];
const HOLES: StripHole[] = PARS.map((par, i) => ({ hole: i + 1, par, strokes: SCORES[i] }));

describe("the results sheet draws resultsSheetRows, in the order given", () => {
  it("is a real table with column headers and a row header per player", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />);
    expect(out).toContain("<table>");
    expect(out).toContain('<th scope="col" class="c-pos">Pos</th>');
    expect(out).toContain('<th scope="col" class="c-net">Net</th>');
    expect(out).toContain('<th scope="col" class="c-gross">Gross</th>');
    expect(out).not.toContain('role="row"');
  });

  it("draws every row once, in exactly the order handed in, not net order or rank order", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />);
    expect(names(out)).toEqual(ROWS.map((r) => r.name));
    // Control: the order handed in is not the net order (WD and DQ carry the lowest nets), so a sort would show.
    const byNet = [...ROWS].sort((a, b) => a.net - b.net).map((r) => r.name);
    expect(byNet).not.toEqual(ROWS.map((r) => r.name));
    // And a different order handed in is drawn as handed in.
    expect(names(html(<ResultsSheet kind="stroke" rows={[...ROWS].reverse()} live={false} />))).toEqual([...ROWS].reverse().map((r) => r.name));
  });

  it("shows a shared position as T3 on both rows, a solo one bare, and no place for WD, DNS and DQ", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />);
    const places = [...out.matchAll(/<td class="c-pos">([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(places).toEqual(["1", "2", "T3", "T3", "5", "WD", "DNS", "DQ"]);
  });

  it("says gross AND net for each player, and a dash for one who has not started", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />);
    expect(out).toContain('<td class="c-gross">73</td><td class="c-net">65</td>');
    expect(out).toContain('<td class="c-gross">–</td><td class="c-net">–</td>');
  });

  it("a manual format has no rows and draws nothing", () => {
    expect(html(<ResultsSheet kind="stroke" rows={[]} live={false} />)).toBe("");
  });
});

describe("no amount while the round is live", () => {
  const amounts = { alpha: "$40", bravo: "$20" };
  it("draws no Prize column and no amount live, even when amounts are handed in", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live amounts={amounts} />);
    expect(out).not.toContain("Prize");
    expect(out).not.toContain("$40");
    expect(out).not.toContain("$20");
  });
  it("draws them once the round is final (control: the amounts can be drawn at all)", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} amounts={amounts} />);
    expect(out).toContain("Prize");
    expect(out).toContain('<td class="c-prize">$40</td>');
  });
  it("no Prize column when final but nothing is owed", () => {
    expect(html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />)).not.toContain("Prize");
  });
});

describe("one row opens that player's card, out and in, with the marks", () => {
  const cards = { alpha: { holes: HOLES, playing: 8, net: 65 } };
  it("a row with a card has a button, closed by default, and its strip is not drawn", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} cards={cards} />);
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("c-strip-line");
  });
  it("open, the strip sits under the row in one cell across the table", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} cards={cards} openId="alpha" />);
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain('<td colSpan="5" id="c-strip-alpha">');
    expect(out).toContain("Plays 8 · gross 73 · net 65");
    // A row with no card has no button.
    expect(out.match(/<button/g)?.length).toBe(1);
  });
});

describe("the leader's strip", () => {
  const out = html(<CardStrip who="Zz alpha" holes={HOLES} playing={8} net={65} />);
  it("adds out 36, in 37, total 73 and par 36, 36, 72", () => {
    expect(out).toContain('<td class="c-sum">36</td><td');
    expect(out).toContain(">Out</th>");
    expect(out).toContain(">In</th>");
    expect(out).toContain('<td class="c-sum">73</td>');
    expect(out).toContain('<td class="c-sum">72</td>');
  });
  it("marks three birdies and four bogeys, no doubles", () => {
    expect(out.match(/c-n bi/g)?.length).toBe(3);
    expect(out.match(/c-n bo/g)?.length).toBe(4);
    expect(out).not.toMatch(/c-n (db|ea)/);
  });
  it("sits in its own named, scrolling region", () => {
    expect(out).toContain('role="region"');
    expect(out).toContain("scrolls sideways");
  });
  it("a card part-played says how far, and a segment with no score shows a dash", () => {
    const part = html(<CardStrip who="Zz p" holes={HOLES.map((h, i) => ({ ...h, strokes: i < 3 ? h.strokes : null }))} />);
    expect(part).toContain("thru 3");
    expect(part).toContain('<td class="c-sum">–</td>');
  });
});

describe("the sheet's source never sorts, and the stylesheet is scoped", () => {
  const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), "utf8"));
  it("ResultsSheet does not sort, reverse or re-rank", () => {
    const src = read("src/components/card/ResultsSheet.tsx");
    expect(src).not.toMatch(/\.(sort|toSorted|reverse|toReversed)\s*\(/);
    expect(src).toContain("sharedRanks");
  });
  const css = read("src/components/card/results-sheet.css");
  const selectors = css
    .replace(/@container[^{]*\{/g, "")
    .split("}")
    .map((b) => b.split("{")[0].trim())
    .filter(Boolean)
    .flatMap((s) => s.split(",").map((x) => x.trim()));
  it("every selector starts with [data-card] (control: there are selectors, and a bare one would be seen)", () => {
    expect(selectors.length).toBeGreaterThan(15);
    expect(selectors.filter((s) => !s.startsWith("[data-card]"))).toEqual([]);
    expect(".c-rs td".startsWith("[data-card]")).toBe(false);
  });
  it("draws no hex colour: every colour is a token", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it("never lets the page scroll sideways: the strip's own scroller does", () => {
    expect(css).not.toMatch(/overflow-x:\s*scroll/);
    expect(read("src/components/card/CardStrip.tsx")).toContain("CardScroller");
  });
});

/**
 * THE FOUR FIXES OF THE 6 DEC GATE (each through the one existing rule).
 */
const cell = (out: string, cls: string) => [...out.matchAll(new RegExp(`<td class="${cls}">([^<]*)</td>`, "g"))].map((m) => m[1]);

describe("Thru is TODAY'S round, through todaysThru (grid cell T67)", () => {
  // A 36-hole event, Round 2 under way. `thru` / `holesOwed` are the tournament's; `roundThru` / `roundHoles` are today's.
  const two = (id: string, rank: number, thru: number, owed: number, roundThru: number) =>
    row(id, rank, { thru, holesOwed: owed, roundThru, roundHoles: 18 });
  const rows = [
    two("one", 1, 18, 18, 0), // only Round 1 card, complete: has NOT started Round 2
    two("two", 2, 27, 36, 9), // nine holes into Round 2
    two("three", 3, 36, 36, 18), // Round 2 complete
  ];
  it("a player not started on Round 2 reads a dash, never F; nine in reads 9, never 27; done reads F", () => {
    expect(cell(html(<ResultsSheet kind="stroke" rows={rows} live={false} />), "c-thru")).toEqual(["–", "9", "F"]);
  });
  it("control: the raw tournament count would have read F, 27 and F", () => {
    const raw = rows.map((r) => (r.thru >= r.holesOwed ? "F" : String(r.thru)));
    expect(raw).toEqual(["F", "27", "F"]);
  });
  it("a one-round row (no roundThru) reads as before: 18 of 18 is F, 12 is 12", () => {
    const one = [row("a", 1, { thru: 18, holesOwed: 18 }), row("b", 2, { thru: 12, holesOwed: 18 })];
    expect(cell(html(<ResultsSheet kind="stroke" rows={one} live={false} />), "c-thru")).toEqual(["F", "12"]);
  });
});

describe("the sheet knows the format (kind is required)", () => {
  it("Stableford draws points, headed Pts, with no Net column", () => {
    const sf = [row("a", 1, { points: 38, gross: 79, net: 70 }), row("b", 2, { points: 36, gross: 81, net: 72 })];
    const out = html(<ResultsSheet kind="stableford" rows={sf} live={false} />);
    expect(out).toContain(">Pts</th>");
    expect(out).not.toContain(">Net</th>");
    expect(cell(out, "c-pts")).toEqual(["38", "36"]);
  });
  it("Stableford: a row that holds no overall total (missed a closed round) prints a dash, not its points", () => {
    const sf = [row("a", 0, { ranked: false, missedRound: "Round 2", points: 20 })];
    expect(cell(html(<ResultsSheet kind="stableford" rows={sf} live={false} />), "c-pts")).toEqual(["–"]);
  });
  it("match play draws the record and points, and no gross, net or thru", () => {
    const mp = [
      row("a", 1, { record: "2-1-0", diff: "+3", pts: "4", gross: 0, net: 0, thru: 0 }),
      row("b", 2, { record: "1-1-1", diff: "0", pts: "3", gross: 0, net: 0, thru: 0 }),
    ];
    const out = html(<ResultsSheet kind="match" rows={mp} live={false} />);
    expect(out).toContain(">Record</th>");
    expect(cell(out, "c-rec")).toEqual(["2-1-0", "1-1-1"]);
    expect(cell(out, "c-pts")).toEqual(["4", "3"]);
    expect(out).not.toContain(">Gross</th>");
    expect(out).not.toContain(">Net</th>");
    expect(out).not.toContain(">Thru</th>");
  });
  it("stroke still draws gross and net, and no points", () => {
    const out = html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />);
    expect(out).toContain(">Gross</th>");
    expect(out).not.toContain(">Pts</th>");
  });
  it("the prize column's colSpan follows the columns of the kind", () => {
    const mp = [row("a", 1, { record: "1-0-0", pts: "2" })];
    const out = html(<ResultsSheet kind="match" rows={mp} live={false} amounts={{ a: "$5" }} cards={{ a: { holes: HOLES, net: null } }} openId="a" />);
    expect(out).toContain('colSpan="5"');
  });
});

describe("the strip pairs ONE card's gross with THAT card's net", () => {
  // Index 8.4, slope 130, rating 71.2, par 72: exact 8.4 x 130 / 113 + (71.2 - 72) = 9.6637 - 0.8 = 8.8637, rounded ONCE = 9.
  // Round 1 gross 81 (net 72), Round 2 gross 79 (net 70): the event reads gross 160, net 142.
  const R2 = HOLES.map((h, i) => ({ ...h, strokes: i < 7 ? h.par + 1 : h.par })); // 72 + 7 = 79
  const r = row("two-rounds", 1, { gross: 160, net: 142, thru: 36, holesOwed: 36, roundThru: 18, roundHoles: 18 });
  it("Round 2's card says gross 79 and net 70, never net 142", () => {
    const out = html(
      <ResultsSheet kind="stroke" rows={[r]} live={false} cards={{ [r.id]: { holes: R2, playing: 9, net: 70 } }} openId={r.id} />,
    );
    expect(out).toContain("Plays 9 · gross 79 · net 70");
    expect(out).not.toContain("net 142");
    // The row itself is still the event's figures.
    expect(out).toContain('<td class="c-gross">160</td><td class="c-net">142</td>');
  });
});

describe("WD, DQ and DNS come from one function, in one order, with their reason and legend", () => {
  const both = row("x", 0, { ranked: false, withdrew: true, disqualified: true, didNotStart: true });
  it("officeCode and exportStatus agree on every combination, DQ before WD before DNS", () => {
    expect(officeCode(both)).toBe("DQ");
    expect(officeCode({ ...both, disqualified: false })).toBe("WD");
    expect(officeCode({ ...both, disqualified: false, withdrew: false })).toBe("DNS");
    expect(officeCode({ ...both, disqualified: false, withdrew: false, didNotStart: false })).toBe("");
    for (const o of [{}, { disqualified: false }, { disqualified: false, withdrew: false }]) {
      const r = { ...both, ...o };
      expect(exportStatus(r)).toBe(officeCode(r));
    }
  });
  it("the sheet shows that code as the place", () => {
    const places = [...html(<ResultsSheet kind="stroke" rows={[both]} live={false} />).matchAll(/<td class="c-pos">([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(places).toEqual(["DQ"]);
  });
  it("a missed cut and a missed round show a dash AND their reason under the name", () => {
    const rows = [
      row("cut", 0, { ranked: false, missedCut: "Round 1", thru: 18, holesOwed: 36 }),
      row("miss", 0, { ranked: false, missedRound: "Round 2", thru: 18, holesOwed: 36 }),
    ];
    const out = html(<ResultsSheet kind="stroke" rows={rows} live={false} />);
    expect(out).toContain("Missed the cut after Round 1");
    expect(out).toContain("Not ranked — didn&#x27;t play Round 2");
  });
  it("draws the legend of the codes on the sheet, and none when there are none", () => {
    expect(html(<ResultsSheet kind="stroke" rows={ROWS} live={false} />)).toContain("WD withdrew after beginning.");
    expect(html(<ResultsSheet kind="stroke" rows={[ROWS[0]]} live={false} />)).not.toContain("withdrew");
  });
  it("the board's figures show for a row with a card (thru > 0), as LeaderboardTable does", () => {
    const miss = row("miss", 0, { ranked: false, missedRound: "Round 2", thru: 18, holesOwed: 36, gross: 81, net: 72 });
    expect(html(<ResultsSheet kind="stroke" rows={[miss]} live={false} />)).toContain('<td class="c-gross">81</td><td class="c-net">72</td>');
  });
  it("the sheet holds no copy of the codes", () => {
    const src = stripComments(readFileSync(join(process.cwd(), "src/components/card/ResultsSheet.tsx"), "utf8"));
    expect(src).toContain("officeCode");
    expect(src).not.toMatch(/"(WD|DQ|DNS)"/);
    expect(src).toContain("cardThru");
  });
});

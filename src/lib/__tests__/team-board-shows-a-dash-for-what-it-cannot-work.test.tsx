import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TeamStandingsTable } from "@/components/TeamLeaderboard";
import type { TeamStanding } from "@/lib/services/teams";
import { drawnWords } from "./drawn-words";

/**
 * THE TEAM BOARD PRINTS "—" FOR A FIGURE THE CARD COULD NOT WORK (P44-B1b, gate 1 finding B1).
 *
 * A gross four-ball on a card with pars and no stroke index has a gross and a to-par and no net. It
 * printed "0" under Net for every side. The values are distinctive (net 777, to-par +9) so a cell
 * that prints the number cannot be mistaken for a dash.
 */

const side = (over: Partial<TeamStanding>): TeamStanding => ({
  teamId: "t1", name: "Side A", members: ["Ann", "Bob"], memberIds: ["p1", "p2"], memberPlaying: [], playingHandicap: 7,
  gross: 81, net: 777, points: 33, played: 18, toPar: 9, place: 1, ...over,
});

/** The cells of the one body row, as text. */
function cells(rows: TeamStanding[], basis: "gross" | "net" | "stableford") {
  const html = renderToStaticMarkup(<TeamStandingsTable basis={basis} rows={rows} roundClosed={false} />);
  const row = html.split("<tbody>")[1].split("</tr>")[0];
  return [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => drawnWords(m[1]).trim());
}

describe("the team board's figures the card could not work", () => {
  it("CONTROL: a side whose card is whole prints its net and its to-par", () => {
    const c = cells([side({})], "gross").join("|");
    expect(c).toContain("777");
    expect(c).toContain("+9");
  });

  it("a net that cannot be worked is a dash, never a number (and never 0)", () => {
    const c = cells([side({ netKnown: false, net: 0 })], "gross");
    expect(c.join("|")).not.toContain("0|");
    // # | Side | H/cap | Holes | Gross | Net | To par
    expect(c[4]).toBe("81");
    expect(c[5]).toBe("—");
    expect(c[6]).toBe("+9");
  });

  it("a to-par that is not a true figure is a dash", () => {
    const c = cells([side({ parKnown: false })], "net");
    expect(c[5]).toBe("777");
    expect(c[6]).toBe("—");
  });

  it("Stableford points a card could not score are a dash", () => {
    const c = cells([side({ pointsKnown: false })], "stableford");
    expect(c[5]).toBe("—");
  });

  it("a side ranked on a partial figure has no place", () => {
    const c = cells([side({ netKnown: false, ranked: false, place: null })], "net");
    expect(c[0]).toBe("—");
  });
});

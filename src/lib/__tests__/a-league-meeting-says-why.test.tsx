import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LeagueMeetings } from "@/components/LeagueMeetings";
import { LeagueTable } from "@/components/LeagueTable";
import { backNineUnfinished, meetingPoints, type LeagueHolesRule, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A MEETING'S CARD SAYS WHY ITS POINTS ARE WHAT THEY ARE (N-S3 and N-F4, 11 Dec 2026).
 *
 * The week sheet and Teams & pairs draw one card. A league's points are worked from the cards each time they are read,
 * so when holes played after a closeout stopped counting, a meeting already played changed too: the card says those
 * holes are not counted. And a Nassau won 6&5 reads finished with a point still out: it says the back nine is
 * unfinished, or, once the round is closed, halved. The points beside the words are asserted with them.
 */

/** "A", "B", "H" per hole; "." not played. Always eighteen unless told. */
const card = (s: string, n = 18): HoleResult[] =>
  Array.from({ length: n }, (_, i) => (s[i] === "A" || s[i] === "B" || s[i] === "H" ? (s[i] as "A" | "B" | "H") : null));

const PLAYED_IN = card("AAAA" + "H".repeat(11) + "BBB"); // 4&3 on the 15th, then 16-18 to the beaten side
const WALKED_IN = card("AAAAAA" + "H".repeat(7)); // 6&5 on the 13th, and no more
const TO_THE_LAST = card("A" + "H".repeat(17)); // 1 UP

function draw(system: LeaguePointsSystem, holes: HoleResult[][], roundClosed = false, rule: LeagueHolesRule = "to-the-closeout"): string {
  const pairings = holes.map((h, i) => ({
    aName: `zz one ${i}`, bName: `zz two ${i}`, clubA: "x", clubB: "y", clubAName: "zz X", clubBName: "zz Y",
    parentA: "x", parentB: "y", holes: h,
  }));
  const by = new Map(meetingPoints(pairings, system, rule, roundClosed).map((r) => [r.teamId, r.points]));
  return renderToStaticMarkup(
    <LeagueMeetings
      system={system}
      matchBonus={2}
      meetings={[{
        clubAId: "x", clubBId: "y", clubAName: "zz X", clubBName: "zz Y",
        pointsA: by.get("x")!, pointsB: by.get("y")!, pairings, expectedPairings: 0, short: false, rule, roundClosed, complete: true,
      }]}
    />,
  );
}
const NOT_COUNTED = "Holes played after a match was won are not counted.";

describe("holes played after the match was won", () => {
  it.each(["holes", "holes-and-match"] as const)("%s: said once, with the figure it explains", (system) => {
    const html = draw(system, [PLAYED_IN, PLAYED_IN, TO_THE_LAST]);
    expect(html.split(NOT_COUNTED)).toHaveLength(2);
    expect(html).toContain(system === "holes" ? "9.50 – 5.50" : "11.50 – 5.50");
    expect(html).toContain("4&amp;3");
  });

  it("is not said where nothing was played on, nor under a system it changes nothing in", () => {
    expect(draw("holes", [TO_THE_LAST, WALKED_IN])).not.toContain(NOT_COUNTED);
    expect(draw("match", [PLAYED_IN])).not.toContain(NOT_COUNTED);
    // Under a Nassau those holes DO count, for the back nine: B takes it 2&1.
    const nassau = draw("nassau", [PLAYED_IN]);
    expect(nassau).not.toContain(NOT_COUNTED);
    expect(nassau).toContain("2.00 – 1.00");
  });
});

describe("a back nine left unfinished", () => {
  it("is said beside the result while the round is open, worth nothing yet", () => {
    const html = draw("nassau", [WALKED_IN]);
    expect(html).toContain("6&amp;5");
    expect(html).toContain("back nine unfinished");
    expect(html).toContain("2.00 – 0.00");
    expect(html).toContain("An unfinished back nine is worth nothing yet. Play it out, or it is halved when the round is closed.");
  });

  it("is said to be halved once the round is closed, and is", () => {
    const html = draw("nassau", [WALKED_IN], true);
    expect(html).toContain("back nine halved");
    expect(html).toContain("2.50 – 0.50");
    expect(html).toContain("The round was closed with a back nine unfinished, so its point is halved.");
    expect(html).not.toContain("worth nothing yet");
  });

  it("is not said of a back nine played out, of a match still out, of an untouched card, or under another system", () => {
    for (const holes of [PLAYED_IN, TO_THE_LAST, card("AAAHHHHHHHHHHH"), card(""), []]) {
      expect(draw("nassau", [holes])).not.toContain("back nine");
    }
    expect(draw("holes", [WALKED_IN])).not.toContain("back nine");
    expect(draw("match", [WALKED_IN])).not.toContain("back nine");
  });

  it("has no back nine to speak of in a nine-hole week", () => {
    expect(backNineUnfinished(card("AAAAA", 9), "to-the-closeout")).toBe(false); // 5&4
    expect(backNineUnfinished(WALKED_IN, "to-the-closeout")).toBe(true);
  });
});

describe("a tournament finished before the rule was corrected", () => {
  it("keeps its points, and its card says nothing of holes not counted or a nine unfinished", () => {
    const holes = draw("holes", [PLAYED_IN], true, "whole-card");
    expect(holes).toContain("9.50 – 8.50");
    expect(holes).not.toContain(NOT_COUNTED);
    const nassau = draw("nassau", [WALKED_IN], true, "whole-card");
    expect(nassau).toContain("2.50 – 0.50");
    expect(nassau).not.toContain("back nine");
  });
});

describe("the league table says when its points were corrected", () => {
  const row = { clubId: "x", name: "zz X", points: 9.5, played: 1, won: 1, holesWon: 4, holesLost: 0 };
  const table = (corrected: boolean) => renderToStaticMarkup(<LeagueTable rows={[row]} pointsLabel="Points" orderNote="" corrected={corrected} />);
  const LINE = "Points corrected: holes played after a match was won no longer count.";
  it("once, and only then", () => {
    expect(table(true).split(LINE)).toHaveLength(2);
    expect(table(false)).not.toContain("corrected");
  });
});

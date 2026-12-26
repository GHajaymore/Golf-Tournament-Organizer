import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LeagueMeetings } from "@/components/LeagueMeetings";
import { LeagueTable } from "@/components/LeagueTable";
import { finishedPairingPoints, meetingPoints, nineUnfinished, pairingSettled, type LeagueHolesRule, type LeaguePointsSystem, type PointsCorrection } from "@/lib/domain/league-meeting";
import type { HoleResult } from "@/lib/domain/types";
import { marginToHoles } from "@/lib/domain/match";
import type { ResultOnly } from "@/lib/domain/result-only";
import { pairingOf } from "./pairing-card";

/**
 * A MEETING'S CARD SAYS WHY ITS POINTS ARE WHAT THEY ARE (N-S3 and N-F4, 11 Dec 2026).
 *
 * The week sheet and Teams & pairs draw one card. A league's points are worked from the cards each time they are read,
 * so when holes played after a closeout stopped counting, a meeting already played changed too: the card says those
 * holes are not counted. And a Nassau won 6&5 reads finished with a point still out: it says which nine is
 * unfinished, or, once the round is closed, halved. Until then the four-ball is not in the table, and its points are a
 * dash (the Golf Pro, 8 Dec 2026). The points beside the words are asserted with them.
 */

/** "A", "B", "H" per hole; "." not played. Always eighteen unless told. */
const card = (s: string, n = 18): HoleResult[] =>
  Array.from({ length: n }, (_, i) => (s[i] === "A" || s[i] === "B" || s[i] === "H" ? (s[i] as "A" | "B" | "H") : null));

const PLAYED_IN = card("AAAA" + "H".repeat(11) + "BBB"); // 4&3 on the 15th, then 16-18 to the beaten side
const WALKED_IN = card("AAAAAA" + "H".repeat(7)); // 6&5 on the 13th, and no more
const TO_THE_LAST = card("A" + "H".repeat(17)); // 1 UP

function draw(system: LeaguePointsSystem, holes: HoleResult[][], roundClosed = false, rule: LeagueHolesRule = "to-the-closeout", startHole = 1, resultOnly: ResultOnly | null = null): string {
  const pairings = holes.map((h, i) => {
    const p = pairingOf("x", "y", h, { roundClosed, rule, startHole, resultOnly });
    return {
      ...p,
      aName: `zz one ${i}`, bName: `zz two ${i}`, clubA: "x", clubB: "y", clubAName: "zz X", clubBName: "zz Y",
      matchId: `m${i}`, aId: `one${i}`, bId: `two${i}`, absence: null,
      finished: pairingSettled(p, system), points: finishedPairingPoints(p, system), corrected: [],
    };
  });
  const by = new Map(meetingPoints(pairings, system).map((r) => [r.teamId, r.points]));
  return renderToStaticMarkup(
    <LeagueMeetings
      system={system}
      desk={null}
      meetings={[{
        clubAId: "x", clubBId: "y", clubAName: "zz X", clubBName: "zz Y",
        pointsA: by.get("x")!, pointsB: by.get("y")!, pairings, expectedPairings: 0, short: false,
        unopposed: [], unopposedCounts: false, notPlayed: false, complete: pairings.every((p) => p.finished),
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

describe("a four-ball of a Nassau week given as a Final result", () => {
  const phoned = (nines: ResultOnly, roundClosed = false) => draw("nassau", [marginToHoles("A", "6&5", 18)], roundClosed, "to-the-closeout", 1, nines);

  it("says which nine it waits on, open or closed, and is never said to be halved", () => {
    for (const closed of [false, true]) {
      const html = phoned({ front: "A", back: null }, closed);
      expect(html).toContain("6&amp;5");
      expect(html).toContain("Overall counted. Waiting on the back nine.");
      // The front and the match, and the meeting's own total with them.
      expect(html.split("2.00 – 0.00")).toHaveLength(3);
      expect(html).not.toContain("halved");
      expect(html).not.toContain("points count when it is finished");
    }
    // CONTROL: the same card tapped walks in, and the close halves its back nine.
    expect(draw("nassau", [WALKED_IN], true)).toContain("back nine halved");
  });

  it("with its nines given, shows its points and waits on nothing", () => {
    const html = phoned({ front: "A", back: "B" });
    expect(html).toContain("2.00 – 1.00");
    expect(html).not.toContain("Waiting");
  });
});

describe("a four-ball still on the course", () => {
  it("shows a dash for its points, says they count when it is finished, and adds nothing to the meeting", () => {
    // A 3 up through 14: holes 8.5 - 5.5 as it stands, none of it in the table.
    for (const system of ["match", "holes", "holes-and-match"] as const) {
      const html = draw(system, [card("AAAHHHHHHHHHHH")]);
      expect(html, system).toContain("3 UP thru 14");
      expect(html, system).toContain("0.00 – 0.00");
      expect(html.split("–"), `${system}: the meeting's own score, and no other`).toHaveLength(2);
      expect(html, system).toContain("points count when it is finished.");
    }
    expect(draw("holes", [TO_THE_LAST])).not.toContain("count when it is finished");
    // Drawn and not started: the dash under Points is explained there too.
    expect(draw("holes", [card("")])).toContain("points count when it is finished.");
  });
});

describe("a nine left unfinished", () => {
  it("is said beside the result while the round is open, worth nothing yet", () => {
    const html = draw("nassau", [WALKED_IN]);
    expect(html).toContain("6&amp;5");
    expect(html).toContain("back nine unfinished");
    expect(html).not.toContain("2.00");
    expect(html).toContain("0.00 – 0.00");
    expect(html).toContain("A four-ball with a nine unfinished is not in the table yet. Play it out, or the nine is halved when the round is closed.");
    expect(html).not.toContain("points count when it is finished.");
  });

  it("is said to be halved once the round is closed, and is", () => {
    const html = draw("nassau", [WALKED_IN], true);
    expect(html).toContain("back nine halved");
    expect(html).toContain("2.50 – 0.50");
    expect(html).toContain("The round was closed with a nine unfinished, so its point is halved.");
    expect(html).not.toContain("not in the table yet");
  });

  it("is the FRONT nine for a pair sent off the 10th", () => {
    // Off the 10th: A wins 10-15, 16-18 and 1-4 halved. Six up with five to play on the 4th: 6&5, the back nine won
    // 5&4 on the 14th and the front level with five of its holes left. Read from the 1st it would be 6 up thru 13.
    const offTheTenth = card("HHHH....." + "AAAAAA" + "HHH");
    const html = draw("nassau", [offTheTenth], false, "to-the-closeout", 10);
    expect(html).toContain("6&amp;5");
    expect(html).toContain("front nine unfinished");
    expect(draw("nassau", [offTheTenth], true, "to-the-closeout", 10)).toContain("2.50 – 0.50");
  });

  it("is not said of a back nine played out, of a match still out, of an untouched card, or under another system", () => {
    for (const holes of [PLAYED_IN, TO_THE_LAST, card("AAAHHHHHHHHHHH"), card(""), []]) {
      expect(draw("nassau", [holes])).not.toContain("back nine");
    }
    expect(draw("holes", [WALKED_IN])).not.toContain("back nine");
    expect(draw("match", [WALKED_IN])).not.toContain("back nine");
  });

  it("has no back nine to speak of in a nine-hole week", () => {
    expect(nineUnfinished(pairingOf("x", "y", card("AAAAA", 9)))).toBeNull(); // 5&4
    expect(nineUnfinished(pairingOf("x", "y", WALKED_IN))).toBe("back");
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
  const table = (corrected: PointsCorrection[], walkover = false) => renderToStaticMarkup(<LeagueTable rows={[row]} pointsLabel="Points" orderNote="" corrected={corrected} walkover={walkover} />);
  const LINE = "Points corrected: holes played after a match was won no longer count.";
  it("once, and only then", () => {
    expect(table(["to-the-closeout"]).split(LINE)).toHaveLength(2);
    expect(table([])).not.toContain("corrected");
  });
  it("in one line, naming each rule that moved a figure and no other", () => {
    expect(table(["to-the-closeout", "own-tees"])).toContain(
      "Points corrected: a pair that played off its own tees takes those tees&#x27; strokes; holes played after a match was won no longer count.",
    );
    expect(table(["play-order"])).toContain("Points corrected: a match is over when the lead is more than the holes its group had left to play.");
    expect(table(["play-order"])).not.toContain("tees");
    expect(table(["no-show"]).split("Points corrected: holes sent after a pair did not turn up no longer count.")).toHaveLength(2);
  });
  it("and says a walkover's holes are not counted, only where one is in the table (ruling 7 of RD-08)", () => {
    const SAID = "A walkover scores its points. Its holes are not counted when clubs are level.";
    expect(table([], true).split(SAID)).toHaveLength(2);
    expect(table([])).not.toContain("walkover");
  });
});

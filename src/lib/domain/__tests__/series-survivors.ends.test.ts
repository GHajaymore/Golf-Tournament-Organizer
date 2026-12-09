import { describe, it, expect } from "vitest";
import { seriesStandings, pointsForRank, countback, sameTotal, describeTable, type EventFinish, type SeriesConfig } from "../series";
import { endsWithin } from "../../__tests__/ends-within";

/**
 * The survivors of `series.ts` under Stryker (row 3, 8 Dec 2026), each worked by hand from the points
 * table and from how English writes an ordinal. Named `.ends.` because two loop-step mutants
 * (`i -= 1` in `pointsForRank`, `place -= 1` in `countback`) never end, and an assertion cannot fail a
 * loop that does not end (`ends-within.ts`).
 *
 * Named EQUIVALENT, not tested:
 *  - `finishes: []` -> `["Stryker was here"]` when a member is first seen: every standing is rebuilt
 *    with `finishes` recomputed from its entries, so the first value is never read.
 *  - `counted: true` -> `false` on a new entry: `counted` is rewritten for every entry by the best-of step.
 *  - `rank < 1` -> `rank <= 1` in `rankAmong`: for a rank of 1 the re-rank is 1 + (nobody below 1) = 1.
 */

const TABLE = [100, 80, 65, 55, 50];
const cfg = (over: Partial<SeriesConfig> = {}): SeriesConfig => ({ pointsTable: TABLE, bestOf: 0, minEvents: 0, ...over });
const finisher = (memberId: string, rank: number, standIn = false) => ({ memberId, name: memberId.toUpperCase(), rank, standIn });
const event = (eventId: string, finishers: EventFinish["finishers"]): EventFinish => ({ eventId, eventName: `Round ${eventId}`, finishers });

describe("members who have not played the minimum are shown, unranked, best first", () => {
  it("one round each, three needed: ordered by points, then by name, with no position", () => {
    // AMY 1st = 100. BOB and CAT tied 2nd take (80 + 65) / 2 = 72.5 each. ZED 4th = 55.
    // Listed in the REVERSE of the answer, so an unsorted table cannot pass.
    const rows = endsWithin(() =>
      seriesStandings([event("e1", [finisher("zed", 4), finisher("cat", 2), finisher("bob", 2), finisher("amy", 1)])], cfg({ minEvents: 3 })),
    );
    expect(rows.map((r) => [r.name, r.total, r.position])).toEqual([
      ["AMY", 100, null],
      ["BOB", 72.5, null],
      ["CAT", 72.5, null],
      ["ZED", 55, null],
    ]);
  });
});

describe("a finishing position is the position given, unless a stand-in took a place", () => {
  it("a member 3rd with nobody listed 2nd is paid for 3rd place (65), not 2nd", () => {
    const rows = endsWithin(() => seriesStandings([event("e1", [finisher("amy", 1), finisher("bob", 3)])], cfg()));
    const bob = rows.find((r) => r.memberId === "bob")!;
    expect(bob.entries[0]).toMatchObject({ rank: 3, points: 65 });
  });

  it("a guest stood in 1st: the member 2nd moves up to 1st, and a member who did not return still scores nothing", () => {
    const rows = endsWithin(() =>
      seriesStandings([event("e1", [finisher("guest", 1, true), finisher("amy", 2), finisher("zed", 0)])], cfg()),
    );
    const amy = rows.find((r) => r.memberId === "amy")!;
    const zed = rows.find((r) => r.memberId === "zed")!;
    expect(amy.entries[0]).toMatchObject({ rank: 1, points: 100 });
    expect(zed.entries[0]).toMatchObject({ rank: 0, points: 0 });
  });
});

describe("pointsForRank ends, and shares a tie across the places it occupies", () => {
  it("two tied 2nd share 2nd and 3rd: (80 + 65) / 2", () => {
    expect(endsWithin(() => pointsForRank(TABLE, 2, 2))).toBe(72.5);
  });
});

describe("sameTotal: the tolerance is 1e-12 of the larger figure (or of 1), the edge included", () => {
  it("0 and 1e-12 are the same total; 0 and 2e-12 are not", () => {
    expect(sameTotal(0, 1e-12)).toBe(true);
    expect(sameTotal(0, 2e-12)).toBe(false);
    expect(sameTotal(100, 100)).toBe(true);
  });
});

describe("countback looks at the deepest place either player recorded", () => {
  it("[1, 3] against [1, 3, 3]: level on 1sts and 2nds, the second has more 3rds and ranks ahead", () => {
    // Place 1: one each. Place 2: none each. Place 3: one against two, which is the last place there is.
    expect(endsWithin(() => countback([1, 3], [1, 3, 3]))).toBe(1);
    expect(endsWithin(() => countback([1, 3, 3], [1, 3]))).toBe(-1);
  });
});

describe("describeTable: three places or fewer are listed whole, more are summarised", () => {
  it("one, two and exactly three places are listed in full", () => {
    expect(describeTable([10])).toBe("10 points");
    expect(describeTable([10, 5])).toBe("10, 5 points");
    expect(describeTable([10, 5, 1])).toBe("10, 5, 1 points");
  });

  it("four places say where the table ends, in ordinal words", () => {
    expect(describeTable([10, 5, 3, 1])).toBe("10, 5, 3… down to 1 for 4th");
  });

  it("the ordinals that trip people: 1st 2nd 3rd, the teens all 'th', and the 20s repeat", () => {
    // Worked from English, not from the code: a number ending 11, 12 or 13 takes "th"; otherwise a last
    // digit of 1, 2 or 3 takes st, nd, rd; everything else th.
    const ordinalOf = (n: number) => {
      const lastTwo = n % 100;
      if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
      const suffix = ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
      return `${n}${suffix}`;
    };
    for (let n = 4; n <= 125; n += 1) {
      const table = Array.from({ length: n }, (_, i) => n - i);
      expect(describeTable(table), `a table of ${n} places`).toBe(`${n}, ${n - 1}, ${n - 2}… down to 1 for ${ordinalOf(n)}`);
    }
    // And a few absolute rows, so the oracle above is itself held to the English.
    const tail = (n: number) => describeTable(Array.from({ length: n }, (_, i) => n - i)).split(" for ")[1];
    expect([11, 12, 13, 21, 22, 23, 101, 111, 112].map(tail)).toEqual(["11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th", "112th"]);
  });
});

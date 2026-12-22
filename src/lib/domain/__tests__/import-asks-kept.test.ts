import { describe, expect, it } from "vitest";
import { whoIs } from "./import-asks";
import { CASES, wrongWith } from "./import-asks-cases";

/**
 * THE MEMBER IMPORT ASKS: THE CASES THE IMPORT OF #1867 ALREADY ANSWERS RIGHT, AND MUST GO ON ANSWERING RIGHT (22 Dec 2026).
 *
 * The same cases as part d (`import-asks-cases.ts`), only those marked `holds`: two Toms on their own numbers, a father and
 * son told apart by the son's ID, an active Tom beside an inactive one, a guest's record, a different email, another first
 * name, two new people of one name. They are green before the build, so a planted fault can show each of them can fail
 * (`qa-breaks-member-import-asks.json`), and they must stay green after it.
 */

describe("part d, the cases that already hold", () => {
  const kept = CASES.filter((c) => c.holds);

  it("CONTROL: the cases that hold are here", () => {
    expect(kept.length).toBe(12);
  });

  for (const c of kept) {
    it(c.name, () => {
      const got = whoIs(c.lines, c.held, { renumbered: c.renumbered });
      const wrong = got.flatMap((w, i) => wrongWith(w, c.want[i], c, i).map((why) => `row ${c.lines[i].row}: ${why}`));
      expect(wrong, JSON.stringify(got)).toEqual([]);
    });
  }
});

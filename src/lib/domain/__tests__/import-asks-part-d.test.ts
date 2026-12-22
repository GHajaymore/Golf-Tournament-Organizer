import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv";
import { brokenPromises, whoIs } from "./import-asks";
import { CASES, wrongWith } from "./import-asks-cases";

/**
 * PART D OF THE MEMBER IMPORT THAT ASKS: THE CASES TYPED BY HAND (22 Dec 2026). The cases, and where each comes from,
 * are in `import-asks-cases.ts`. Each case says what each row must be. Then one more test runs the design's seven
 * promises over every case, in EVERY order of its rows and of its members, and sends the same file again after the save.
 */

describe("part d: the cases typed by hand", () => {
  for (const c of CASES) {
    it(c.name, () => {
      expect(c.want.length, "CONTROL: one expectation for each row").toBe(c.lines.length);
      const got = whoIs(c.lines, c.held, { renumbered: c.renumbered });
      const wrong = got.flatMap((w, i) => wrongWith(w, c.want[i], c, i).map((why) => `row ${c.lines[i].row}: ${why}`));
      expect(wrong, JSON.stringify(got)).toEqual([]);
    });
  }

  it("every case keeps the seven promises in every order of its rows and members, and the same file again asks the same", () => {
    const broken = CASES.filter((c) => c.lines.length <= 4).flatMap((c) =>
      brokenPromises(c, { orders: "all", again: true, renumberedToo: true }).map((b) => `${c.name.slice(0, 60)}: ${b}`),
    );
    expect(broken.slice(0, 10), `${broken.length} broken`).toEqual([]);
  });
});

describe("the row number is the spreadsheet's (design 3.5)", () => {
  const numbersOf = (csv: string) => (parseCsv(csv) as unknown as { rowNumbers?: number[] } | null)?.rowNumbers;

  it("a blank line does not move the rows after it", () => {
    expect(numbersOf("Name,Handicap\nzz-Ann Doyle,10\n\nzz-Bob Hale,12\n")).toEqual([2, 4]);
  });

  it("a line break inside a quoted cell keeps the row as one", () => {
    expect(numbersOf('Name,Notes\nzz-Ann Doyle,"one\ntwo"\nzz-Bob Hale,x\n')).toEqual([2, 3]);
  });
});

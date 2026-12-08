import { describe, expect, it } from "vitest";
import { DAY_PROBLEMS } from "../day-problems";
import { readSource } from "./source";

/**
 * The "When something goes wrong on the day" page's promises (help-audit fix 3). The list of problems is
 * written out here from the brief, not read back from the table under test.
 */

const PROBLEMS = [
  "wrong-score", "card-lost", "phone-dead", "no-signal",
  "player-missing", "rained-off", "play-suspended", "disputed-result",
];

describe("when something goes wrong on the day", () => {
  it("covers every problem the organizer meets", () => {
    expect(DAY_PROBLEMS.map((p) => p.id).sort()).toEqual([...PROBLEMS].sort());
  });

  it("gives each problem one to three steps", () => {
    for (const p of DAY_PROBLEMS) {
      expect(p.steps.length, p.id).toBeGreaterThanOrEqual(1);
      expect(p.steps.length, p.id).toBeLessThanOrEqual(3);
    }
  });

  it("names only buttons and rooms the source still draws, and the steps say them", () => {
    for (const p of DAY_PROBLEMS) {
      expect(p.names.length, p.id).toBeGreaterThan(0);
      const text = p.steps.join(" ");
      for (const n of p.names) {
        expect(readSource(n.file), `${p.id}: "${n.label}" in ${n.file}`).toContain(n.label);
        expect(text, `${p.id}: the steps name "${n.label}"`).toContain(n.label);
      }
    }
  });

  it("says both states where the answer depends on one", () => {
    const by = Object.fromEntries(DAY_PROBLEMS.map((p) => [p.id, p.steps.join(" ")]));
    for (const id of ["wrong-score", "disputed-result"]) {
      expect(by[id], id).toMatch(/Before results are final|Before the card is approved/);
      expect(by[id], id).toMatch(/After results are final/);
    }
    // A committee correction is not the way to change a score after the end.
    expect(by["wrong-score"]).toMatch(/Make a committee correction does not/);
    expect(by["wrong-score"]).toContain("Reopen tournament");
  });

  it("says side game words nowhere it should not, and shows no money", () => {
    for (const p of DAY_PROBLEMS) {
      const all = `${p.title} ${p.steps.join(" ")}`;
      expect(all, p.id).not.toMatch(/\bbet(s|ting)?\b/i);
      expect(all, p.id).not.toMatch(/[$£€]|\bprize\b|\bskins?\b|\bpot\b/i);
    }
  });

  it("is drawn on the organizer's guide at the anchor, and linked from its contents", () => {
    const page = readSource("src/app/(app)/guide/steps/page.tsx");
    expect(page).toContain("<DayProblems");
    expect(page).toContain('href="#when-something-goes-wrong"');
    const comp = readSource("src/components/DayProblems.tsx");
    expect(comp).toContain('id="when-something-goes-wrong"');
  });
});

import { describe, it, expect } from "vitest";
import {
  potsOnNewHoles,
  scopeRange,
  SCOPE_LABEL,
  SKINS_OVER_ALL_EIGHTEEN,
  ROUND_IS_THE_BACK_NINE,
  type PotOnTheRound,
} from "../skins-pot";
import { endsWithin } from "../../__tests__/ends-within";

/**
 * The WORDS of `skins-pot.ts` under Stryker, caught by order and not by the clock (2026-12-15).
 *
 * The words are module constants (`SCOPE_LABEL`, the three sentences of ruling 10). Stryker mutates such a line once,
 * when the module loads, so it cannot tell which test reads it and runs the WHOLE suite against the mutant, stopping at
 * the first failure or at its timeout. Two nightlies running (49453746791 on fb9713c, 49496972809 on 3b32cb27c) the
 * blanked "All 18" (mutant 649) and the blanked two-games refusal (654) ended as plain TIMEOUTS, counted as not caught:
 * the tests that read those words (`skins-pot.test.ts`, `pots-follow-the-rounds-holes.test.ts`) come some eighteen
 * thousand tests into the run, and the run had used its minute before it got there. "Front 9", "Back 9" and the other
 * two sentences were caught only because a file that happens to read them came earlier.
 *
 * A `*.ends.test.ts` file is run FIRST in the mutation run (`EndsFirstSequencer`, `vitest.mutation.config.ts`), ahead of
 * every other file, so each word here fails within the first two hundred tests, on any machine. The calls go through
 * `endsWithin`, as every file of this name must (`mutation-ratchet.test.ts`).
 *
 * The numerals are worked from `scopeRange` (how many holes each game is played over), a route the labels do not take.
 */
const pot = (id: string, scope: string, more: Partial<PotOnTheRound> = {}): PotOnTheRound => ({ id, net: true, scope, groupKey: "", live: true, keepsItsNine: false, ...more });
const holesIn = (scope: "full" | "front" | "back") => {
  const r = scopeRange(scope, 18);
  return r.to - r.from;
};

describe("the words a skins pot is named and refused in, read first", () => {
  it("the picker names each game by the holes it is played over: All 18, Front 9, Back 9", () => {
    expect(SCOPE_LABEL).toEqual({ full: `All ${holesIn("full")}`, front: `Front ${holesIn("front")}`, back: `Back ${holesIn("back")}` });
    expect([SCOPE_LABEL.full, SCOPE_LABEL.front, SCOPE_LABEL.back]).toEqual(["All 18", "Front 9", "Back 9"]);
  });

  it("two games that become one on the new holes are refused in the ruling's words, and nothing is written", () => {
    // Nine made eighteen: a front-nine game and a back-nine game are both played over holes 1 to 18.
    expect(endsWithin(() => potsOnNewHoles([pot("a", "front"), pot("b", "back")], { holes: 18, nine: "back" }))).toEqual({
      refused: "There are two Skins games on the same nine holes. Remove one of them first.",
      overAll: [],
      keep: [],
      drop: [],
    });
  });

  it("a game with no holes on the new nine is refused in the ruling's words, naming the nine", () => {
    expect(endsWithin(() => potsOnNewHoles([pot("a", "back")], { holes: 9, nine: "front" })).refused).toBe(
      "Back 9 Skins has no holes on the front nine. Change or remove that game first.",
    );
  });

  it("what the press that changes the holes says", () => {
    expect(SKINS_OVER_ALL_EIGHTEEN).toBe(`Skins is now played over all ${holesIn("full")} holes.`);
    expect(SKINS_OVER_ALL_EIGHTEEN).toBe("Skins is now played over all 18 holes.");
    expect(ROUND_IS_THE_BACK_NINE).toBe("This round is now the back nine, as its Skins game is.");
  });
});

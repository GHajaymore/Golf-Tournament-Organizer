import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * EVERY SCREEN THAT NAMES A GROUP'S GAME ASKS WHO AGREED IT (Golf Pro, 8 Dec 2026; Golf Product Lead, 28 Dec 2026).
 *
 * A side game is an agreement between people, so a redraw moves tee times and never the game. `gamesShownTo(...).shows` takes
 * `agreedWith` as a required field, which makes the compiler find a caller that leaves it out. It cannot find one that hands
 * over an empty list: that reads the group off the sheet as it is now, which a redraw moves. So each call is read here.
 *
 *   a side game hands its own row's `agreedWith`;
 *   a skins game hands the people who agreed a game under its name (`agreedUnderTheName`, directly or through a local of it).
 */

const CALLERS: Record<string, readonly string[]> = {
  "the player's Money": ["src", "app", "(player)", "me", "money", "page.tsx"],
  "Side games": ["src", "components", "money", "GroupGames.tsx"],
  "the note that side games were worked out again": ["src", "lib", "services", "course-chosen-notes.ts"],
};

/** Each `.shows({ ... })` call in the source, as its own argument text (balanced braces). */
function showsCalls(src: string): string[] {
  const calls: string[] = [];
  let at = src.indexOf(".shows({");
  while (at !== -1) {
    let depth = 0;
    let end = at + ".shows(".length;
    for (; end < src.length; end++) {
      if (src[end] === "{") depth++;
      if (src[end] === "}" && --depth === 0) break;
    }
    calls.push(src.slice(at, end + 1));
    at = src.indexOf(".shows({", end);
  }
  return calls;
}

/** What a call hands as who agreed the game: the text after `agreedWith:` up to the next comma or closing brace at its own depth. */
const agreedHanded = (call: string): string | null => {
  const m = /agreedWith:\s*([^,}]+(?:\([^)]*\)[^,}]*)?)/.exec(call);
  return m ? m[1].trim() : null;
};

const FROM_THE_ROW = /^[a-z]\.agreedWith$/;
const FROM_THE_NAME = /^(agreedUnderTheName\(|agreedFor\()/;

describe("who agreed a game is handed over wherever a screen asks whether to name it", () => {
  it.each(Object.entries(CALLERS))("%s: every call hands the row's own people or the people who agreed under the name", (_screen, path) => {
    const calls = showsCalls(readSource(...path));
    expect(calls.length, "this screen no longer asks which games it may name: take it off the list, or find where it asks now").toBeGreaterThan(0);
    for (const call of calls) {
      const handed = agreedHanded(call);
      expect(handed, `no agreedWith in: ${call}`).not.toBeNull();
      expect(FROM_THE_ROW.test(handed!) || FROM_THE_NAME.test(handed!), `read off the sheet as it is now: ${call}`).toBe(true);
    }
  });

  it("Side games' local answer is the one rule, asked of the round's named side games", () => {
    expect(readSource(...CALLERS["Side games"])).toMatch(/const agreedFor = \(groupKey: string\) => agreedUnderTheName\(agreedRows, /);
  });

  it("the money's own two readers hand a skins game the people who agreed under its name", () => {
    const money = readSource("src", "lib", "services", "expenses.ts");
    expect(money.split("agreedWith: pot.agreedWith ?? agreedUnderTheName(").length - 1).toBe(2);
  });

  it("CONTROL: the reader of calls finds an empty list and a missing one", () => {
    const [empty, missing, good] = showsCalls('a.shows({ groupKey: k, agreedWith: [] }); b.shows({ groupKey: k }); c.shows({ groupKey: k, entrantIds: r.entrants.map((e) => e.playerId), agreedWith: r.agreedWith })');
    expect(agreedHanded(empty)).toBe("[]");
    expect(FROM_THE_ROW.test(agreedHanded(empty)!) || FROM_THE_NAME.test(agreedHanded(empty)!)).toBe(false);
    expect(agreedHanded(missing)).toBeNull();
    expect(FROM_THE_ROW.test(agreedHanded(good)!)).toBe(true);
  });
});

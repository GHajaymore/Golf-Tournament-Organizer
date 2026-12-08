import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { readSource } from "./source";

/**
 * EVERY SCREEN THAT WRITES A SCORECARD KEEPS IT ON THE PHONE FIRST (the staff card, 8 Dec 2026).
 *
 * The staff stroke card kept typed scores in React state alone: with no signal the save failed,
 * nothing retried, and a reload lost them. The rule the player's card already kept is one place
 * (`usePendingCard`: the device copy is written before the request, cleared only when the server
 * has confirmed). This sweep makes the next screen that writes a card unable to forget it: any
 * screen using a card-writing action is either named below as keeping through a queue, or named
 * as an exception WITH its reason. A new caller in neither list fails here.
 */

/** The actions that write a card. Read as identifiers in code (comments are stripped by `readSource`). */
const WRITERS = /\b(saveScorecard|saveScorecards|saveMatchHoles)\b/;

/** Screens that write a card and keep it on the phone first: the call is inside a queue's `send`. */
const KEEPS_IT = ["src/components/PlayerCard.tsx", "src/components/StrokePlayEntry.tsx", "src/components/GroupScoring.tsx"];

/** Screens that write a card and do NOT, each with the reason. Shrinks; never grows without a reason a person can read. */
const EXCEPTIONS: Record<string, string> = {
  "src/components/ScoreEntryClient.tsx":
    "the match-play staff card: its own saving state; to move onto the queue in the follow-up (PR B of the staff-card offline design)",
};

function tsxUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "actions" ? [] : tsxUnder(p);
    return name.endsWith(".tsx") ? [p] : [];
  });
}

const root = process.cwd();
const callers = tsxUnder(join(root, "src"))
  .map((p) => relative(root, p).split(sep).join("/"))
  .filter((rel) => WRITERS.test(readSource(rel)));

describe("every screen that writes a card keeps it on the phone first", () => {
  it("CONTROL: the sweep finds the screens it is about", () => {
    expect(callers.length).toBeGreaterThanOrEqual(4);
    expect(callers).toContain("src/components/StrokePlayEntry.tsx");
    expect(callers).toContain("src/components/PlayerCard.tsx");
  });

  it("no card-writing screen is in neither list", () => {
    const named = new Set([...KEEPS_IT, ...Object.keys(EXCEPTIONS)]);
    const unnamed = callers.filter((rel) => !named.has(rel));
    expect(
      unnamed,
      "a screen that uses saveScorecard/saveMatchHoles must keep the card through usePendingCard, or be named as an exception with its reason",
    ).toEqual([]);
  });

  for (const rel of KEEPS_IT) {
    it(`${rel} writes a card only from inside a usePendingCard send`, () => {
      const src = readSource(rel);
      expect(src, `${rel} must use the queue`).toMatch(/usePendingCard[<(]|PartnerQueue|StaffCardQueue/);
      for (const m of src.matchAll(/\bsaveScorecard\(/g)) {
        const before = src.slice(Math.max(0, (m.index ?? 0) - 700), m.index);
        // The call sits in a queue's `send:` — or, for the signing path, after the queue has landed (`.landed()`).
        expect(before, `${rel}: a saveScorecard( call outside any queue's send`).toMatch(/send: |\.landed\(\)/);
      }
    });
  }

  it("StrokePlayEntry's Save hands the card to a queue and does not await the action itself", () => {
    const src = readSource("src/components/StrokePlayEntry.tsx");
    expect(src).toMatch(/sendCard\(id, cards\[id\]/);
    expect(src).toMatch(/voice: "staff"/);
    // The only awaited saveScorecard is the queue's `send`; the casual batch is `saveScorecards` (autosave).
    expect(src.match(/await saveScorecard\(/g)?.length).toBe(1);
  });

  it("every exception says why, and still writes a card", () => {
    for (const [file, why] of Object.entries(EXCEPTIONS)) {
      expect(why.length, file).toBeGreaterThan(20);
      expect(readSource(file), `${file} must still exist and still write a card`).toMatch(WRITERS);
    }
  });
});

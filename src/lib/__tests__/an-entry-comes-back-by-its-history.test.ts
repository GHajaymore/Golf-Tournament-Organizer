import { describe, expect, it } from "vitest";
import { FAULTS, SAMPLE, account, inWords, play, showsAs, startCalled, underTheFloors, walkAll, walkFor } from "../../../scripts/qa/put-back-account.mjs";
import { readSource } from "./source";

/**
 * THE INDEPENDENT ACCOUNT OF AN ENTRY PUT BACK (QA, 19 Dec 2026), held to three things before the app is held to it
 * (`an-entry-comes-back.audit.test.ts`): a person's reading of the rule, a walk of every short history, and its own power to
 * see a fault. The long walk is `node scripts/qa/put-back-account.mjs`.
 */
const FLOOR = 20;

describe("the account of an entry put back", () => {
  it.each(SAMPLE)("as a person reads the rule: $name ends as $ends", ({ start, presses, ends }) => {
    const history = { start: startCalled(start), presses };
    expect(showsAs(account(history).held), inWords(history)).toBe(ends);
    expect(play(history), "and the stand-in club says the same after every press").toBeNull();
  });

  it("every short history: nothing wrong, and nothing met too seldom to say so", { timeout: 60_000 }, () => {
    const walked = walkAll({ deep: false });
    expect(walked.first).toEqual({});
    expect(underTheFloors(walked, FLOOR)).toEqual([]);
    // Counted apart, so it can never be inside "nothing wrong": an old score taken off and typed again.
    expect(walked.entries.typedAgain, "row 12 was not walked").toBeGreaterThan(1_000);
    expect(walked.cells).toBeGreaterThan(300_000);
  });

  it("CONTROL: a floor nothing can reach is reported, count by count", () => {
    const low = underTheFloors(walkFor("1e"), 1_000_000_000);
    expect(low.some((l) => l.startsWith("start: a Final result ("))).toBe(true);
    expect(low.some((l) => l.startsWith("entries: typedAgain"))).toBe(true);
  });

  it("CONTROL: the short walk the faults are planted in finds nothing when none is", { timeout: 60_000 }, () => {
    expect(walkFor(null).first).toEqual({});
  });

  it.each(Object.entries(FAULTS).map(([fault, { plants, seenAs }]) => ({ fault, plants, seenAs })))(
    "a planted fault is seen: $plants",
    { timeout: 60_000 },
    ({ fault, seenAs }) => {
      const { wrong } = walkFor(fault);
      expect(seenAs.filter((kind) => !wrong[kind]), `seen only as: ${Object.keys(wrong).join("; ")}`).toEqual([]);
    },
  );

  it("imports nothing, and names none of the app's own ways of doing it", () => {
    const source = readSource("scripts/qa/put-back-account.mjs");
    expect(source.length).toBeGreaterThan(10_000);
    expect(source).not.toMatch(/\bimport\b|\brequire\(/);
    const adapter = readSource("src/lib/__tests__/put-back-club.ts");
    const played = readSource("src/lib/__tests__/an-entry-comes-back.audit.test.ts");
    for (const text of [source, adapter, played]) expect(text).not.toMatch(/entry-under|match-save|\.under\b|\bunder:/);
  });
});

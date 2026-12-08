import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ledgerScript from "../../../scripts/guide-help-ledger.mjs";

/**
 * THE ORGANIZER'S GUIDE AND THE PLAYER'S HELP MAY NEVER LOSE A STEP OR AN ANSWER SILENTLY
 * (Ajay, 8 Dec 2026: "I do not want to loose any contents or steps"). Modelled on
 * `claude-md-is-whole.test.ts`.
 *
 *   fixtures/guide-help-ledger.json    every guide section, step, list item, recipe, recipe step and question,
 *                                      and every help topic and line, as they stood when the ledger was made
 *   fixtures/guide-help-retired.json   entries removed or reworded ON PURPOSE: { k, date, reason }
 *   this test                          fails, naming the key, for any ledger entry the source no longer holds
 *
 * Keys (decided in ONE place, `entriesFrom` in scripts/guide-help-ledger.mjs): a section by its id; a step or
 * list item by its section and its first eight words; a recipe by its title; a question by its words; a help
 * topic by its id and each of its lines by the first six words. Paragraphs, tips, warnings, "where" lines,
 * tables and headings carry no id, so each section keeps a COUNT of each that may not fall. A change further
 * into a line than its opening words is a reword and costs nothing. Today's guide (both states of LIFECYCLE_STEPPER_ON)
 * and each redesign variant in lib/guide/redesign/ (keys redesign:<screen>:...) are covered; a step of today's guide that
 * a variant carries counts as kept, so nothing is lost when the redesign guide replaces today's.
 */
type Entry = { k: string; t: string; n?: number };
const entriesFrom = ledgerScript.entriesFrom as (sections: unknown[], topics: readonly unknown[], prefix?: string) => Entry[];
const missingFrom = ledgerScript.missingFrom as (ledger: Entry[], current: Entry[]) => Entry[];
const newIn = ledgerScript.newIn as (ledger: Entry[], current: Entry[]) => Entry[];
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
type Retired = { k: string; date: string; reason: string };

const ledger: Entry[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-ledger.json"));
const retired: Retired[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-retired.json"));
// Read the way the script reads them: the guide in both states of LIFECYCLE_STEPPER_ON, every redesign variant, the help.
const current: Entry[] = ledgerScript.allEntries(ledgerScript.loadSources(process.cwd())) as Entry[];
const retiredKeys = new Set(retired.map((r) => r.k));

describe("the guide and the player's Help are whole", () => {
  it("every ledger entry is still in the guide or the help, or is retired with a reason", () => {
    const lost = missingFrom(ledger, current).filter((e) => !retiredKeys.has(e.k));
    expect(
      lost.map((e) => `${e.k}  [${e.t}]`),
      "These steps or answers were in the guide or the player's Help and are not any more. Ajay: \"I do not want " +
        "to loose any contents or steps.\" Put them back. If the loss is on purpose, add { \"k\": <the key above>, " +
        "\"date\": \"YYYY-MM-DD\", \"reason\": <one line> } to src/lib/__tests__/fixtures/guide-help-retired.json. " +
        "If you only REWORDED the opening words of a step or line (its key is made of them), the old key is now " +
        "'lost' and the new one is new: retire the old key with the reason \"reworded\", then run " +
        "`node scripts/guide-help-ledger.mjs --add` for the new one. A count that fell (a paragraph, tip, warning " +
        "or table removed from a section) is retired the same way, by its key.",
    ).toEqual([]);
  });

  it("new entries do not fail; they are added to the ledger with one command", () => {
    // Reported, not failed: the test only warns by name so the author runs the script.
    const fresh = newIn(ledger, current).map((e) => e.k);
    if (fresh.length) {
      console.warn(
        `guide-and-help-are-whole: ${fresh.length} new entries are not in the ledger yet (first: ${fresh[0]}). ` +
          "Run `node scripts/guide-help-ledger.mjs --add` and commit the ledger.",
      );
    }
    expect(Array.isArray(fresh)).toBe(true);
  });

  it("the ledger is real: not emptied, no key twice, retired entries are dated, reasoned and in the ledger", () => {
    expect(ledger.filter((e) => e.k.startsWith("guide:")).length).toBeGreaterThan(350);
    expect(ledger.filter((e) => e.k.startsWith("help:")).length).toBeGreaterThan(250);
    expect(ledger.filter((e) => e.k.startsWith("redesign:")).length).toBeGreaterThan(100);
    expect(new Set(ledger.map((e) => e.k)).size).toBe(ledger.length);
    const known = new Set(ledger.map((e) => e.k));
    for (const r of retired) {
      expect(r.date, `retired ${r.k}: date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.reason.trim().length, `retired ${r.k}: a one-line reason`).toBeGreaterThan(5);
      expect(known.has(r.k), `retired ${r.k} is not a key in the ledger (a typo?)`).toBe(true);
    }
  });

  describe("the instrument can fail (controls)", () => {
    const sections = [
      {
        id: "s1",
        part: "Part 1",
        title: "One",
        blocks: [
          { kind: "p", text: "Intro." },
          { kind: "steps", items: ["Press [[Save]] to keep the **club** name safe today", "Then leave."] },
        ],
      },
    ];
    const topics = [{ id: "t1", question: "How?", href: "/x", steps: ["Open the thing now please", "Tap [[Go]]."] }];
    const base: Entry[] = entriesFrom(sections, topics);

    it("a deleted step and a deleted help line are lost; a reword past the opening words is not", () => {
      const noStep = entriesFrom(
        [{ ...sections[0], blocks: [sections[0].blocks[0], { kind: "steps", items: ["Then leave."] }] }],
        topics,
      );
      expect(missingFrom(base, noStep).map((e) => e.k)).toEqual([expect.stringContaining("press save to keep the club")]);
      const noLine = entriesFrom(sections, [{ ...topics[0], steps: ["Open the thing now please"] }]);
      expect(missingFrom(base, noLine).map((e) => e.k)).toEqual([expect.stringContaining("help:t1:tap go")]);
      const reworded = entriesFrom(
        [{ ...sections[0], blocks: [sections[0].blocks[0], { kind: "steps", items: ["Press [[Save]] to keep the club name safe today, always", "Then leave."] }] }],
        topics,
      );
      expect(missingFrom(base, reworded)).toEqual([]);
    });

    it("a section, a question and a fallen count are lost; a new entry is new, not lost", () => {
      expect(missingFrom(base, entriesFrom([], topics)).some((e) => e.k === "guide:s1")).toBe(true);
      expect(missingFrom(base, entriesFrom(sections, [])).some((e) => e.k === "help:t1")).toBe(true);
      const noP = entriesFrom([{ ...sections[0], blocks: [sections[0].blocks[1]] }], topics);
      expect(missingFrom(base, noP).map((e) => e.k)).toEqual(["guide:s1:count:p"]);
      const more = entriesFrom(sections, [...topics, { id: "t2", question: "Why?", href: "/y", steps: ["Because."] }]);
      expect(missingFrom(base, more)).toEqual([]);
      expect(newIn(base, more).map((e) => e.k)).toContain("help:t2");
    });
    it("a step carried into a redesign variant is kept; a variant step that is deleted is lost", () => {
      const variant = (items: string[]) => entriesFrom([{ ...sections[0], blocks: [sections[0].blocks[0], { kind: "steps", items }] }], [], "redesign:x");
      const guideGone = entriesFrom([{ ...sections[0], blocks: [sections[0].blocks[0]] }], topics);
      const carried = [...guideGone, ...variant(["Press [[Save]] to keep the club name safe today", "Then leave."])];
      expect(missingFrom(base, carried)).toEqual([]);
      const dropped = [...guideGone, ...variant(["Then leave."])];
      expect(missingFrom(base, dropped).map((e) => e.k)).toEqual([expect.stringContaining("press save to keep the club")]);
      const redesignLedger = variant(["Only here step number one", "Then leave."]);
      expect(missingFrom(redesignLedger, variant(["Then leave."])).map((e) => e.k)).toEqual([expect.stringContaining("redesign:x:s1:steps:only here")]);
    });
  });
});

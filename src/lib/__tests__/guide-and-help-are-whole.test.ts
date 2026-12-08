import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ledgerScript from "../../../scripts/guide-help-ledger.mjs";

/**
 * THE ORGANIZER'S GUIDE, THE PLAYER'S HELP AND THE FRONT DOOR'S ANSWERS MAY NEVER LOSE A STEP OR AN ANSWER SILENTLY
 * (Ajay, 8 Dec 2026: "I do not want to loose any contents or steps"). Modelled on `claude-md-is-whole.test.ts`.
 *
 *   fixtures/guide-help-ledger.json    every guide section, heading, paragraph, tip, warning, step, list item, table
 *                                      row, recipe and question; every redesign-variant entry; every help topic and
 *                                      line; every /faq question and answer — as they stood when it was made
 *   fixtures/guide-help-retired.json   entries removed or reworded ON PURPOSE: { k, date, reason, to? }
 *   this test                          fails, naming the key, for any ledger entry the source no longer holds, for
 *                                      any entry that lost half its words, and for any entry the ledger lacks
 *
 * Keys (decided in ONE place, `entriesFrom` / `faqEntries` in scripts/guide-help-ledger.mjs): a section by its id;
 * every other block by its section, its kind and its first eight words (a help line: six); a recipe by its title; a
 * question by its words; an /faq item by its id, its answer by the same id with the words it draws. Each entry also
 * keeps the WORD COUNT of its text, and the source must hold at least half of it. A change further into a line than
 * its opening words, that keeps half its words, is a reword and costs nothing. Today's guide (both states of
 * LIFECYCLE_STEPPER_ON) and each redesign variant (`redesign:<screen>:...`) are covered; a step of today's guide that
 * a variant carries counts as kept ONLY when the variant's copy is itself in the ledger and the variant replaces
 * that section.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
type Entry = { k: string; t: string; w?: number; rep?: string[] };
type Retired = { k: string; date: string; reason: string; to?: string };
const entriesFrom = ledgerScript.entriesFrom as (sections: unknown[], topics: readonly unknown[], prefix?: string, replaces?: string[]) => Entry[];
const missingFrom = ledgerScript.missingFrom as (ledger: Entry[], current: Entry[]) => Entry[];
const newIn = ledgerScript.newIn as (ledger: Entry[], current: Entry[]) => Entry[];

const ledger: Entry[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-ledger.json"));
const retired: Retired[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-retired.json"));
// Read the way the script reads them: the guide in both states of LIFECYCLE_STEPPER_ON, every redesign variant,
// the help, the /faq answers.
const current: Entry[] = ledgerScript.allEntries(ledgerScript.loadSources(process.cwd())) as Entry[];
const retiredKeys = new Set(retired.map((r) => r.k));

describe("the guide, the player's Help and the FAQ are whole", () => {
  it("every ledger entry is still in the source (with half its words), or is retired with a reason", () => {
    const lost = missingFrom(ledger, current).filter((e) => !retiredKeys.has(e.k));
    expect(
      lost.map((e) => `${e.k}  [${e.t}]`),
      "These steps, answers or paragraphs were in the guide, the player's Help or the /faq answers and are not any " +
        "more (or hold under half of their words). Ajay: \"I do not want to loose any contents or steps.\" Put them " +
        "back. If the loss is on purpose, add { \"k\": <the key above>, \"date\": \"YYYY-MM-DD\", \"reason\": <one line> } " +
        "to src/lib/__tests__/fixtures/guide-help-retired.json. If you only REWORDED the opening words (the key is made " +
        "of them) the old key is now 'lost' and the new one is new: retire the old key with a reason that says " +
        "\"reworded\" and \"to\": <the NEW key, which must exist in the source>, then run " +
        "`node scripts/guide-help-ledger.mjs --add` for the new one.",
    ).toEqual([]);
  });

  it("every entry in the source is in the ledger (a new one is added with one command)", () => {
    const fresh = newIn(ledger, current).map((e) => e.k);
    expect(
      fresh,
      "These guide, Help or /faq entries are new and not in the ledger yet. A new entry is welcome; record it so it " +
        "can never go missing quietly: run `node scripts/guide-help-ledger.mjs --add` and commit " +
        "src/lib/__tests__/fixtures/guide-help-ledger.json.",
    ).toEqual([]);
  });

  it("the ledger is real: at its measured floors, no key twice; retired entries are dated, reasoned, in the ledger, and a reword names its new key", () => {
    const n = (p: string) => ledger.filter((e) => e.k.startsWith(p)).length;
    // Measured 8 Dec 2026. A floor may rise with --add; lowering one is a loss and needs a retired entry instead.
    expect(n("guide:")).toBeGreaterThanOrEqual(484);
    expect(n("help:")).toBeGreaterThanOrEqual(285);
    expect(n("redesign:")).toBeGreaterThanOrEqual(178);
    expect(n("faq:")).toBeGreaterThanOrEqual(86);
    expect(new Set(ledger.map((e) => e.k)).size).toBe(ledger.length);
    const known = new Set(ledger.map((e) => e.k));
    const now = new Set(current.map((e) => e.k));
    for (const r of retired) {
      expect(r.date, `retired ${r.k}: date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.reason.trim().length, `retired ${r.k}: a one-line reason`).toBeGreaterThan(5);
      expect(known.has(r.k), `retired ${r.k} is not a key in the ledger (a typo?)`).toBe(true);
      if (/reword/i.test(r.reason)) {
        expect(r.to, `retired ${r.k} says reworded: it must name its new key as "to"`).toBeTruthy();
        expect(now.has(r.to as string), `retired ${r.k}: "to" ${r.to} is not a key in the source`).toBe(true);
      }
    }
  });

  describe("the instrument can fail (controls)", () => {
    const sections = [
      {
        id: "s1",
        part: "Part 1",
        title: "One",
        blocks: [
          { kind: "p", text: "Intro that says something worth keeping about the club." },
          { kind: "tip", text: "Tip: save often while you set the field up." },
          { kind: "table", head: ["a", "b"], rows: [["Row one", "first cell text"]] },
          { kind: "steps", items: ["Press [[Save]] to keep the **club** name safe today and for every later event that your members will enter this season, whatever format it is", "Then leave."] },
        ],
      },
    ];
    const topics = [{ id: "t1", question: "How?", href: "/x", steps: ["Open the thing now please", "Tap [[Go]]."] }];
    const base: Entry[] = entriesFrom(sections, topics);
    const withBlocks = (blocks: unknown[]) => [{ ...sections[0], blocks }];
    const without = (kind: string) => sections[0].blocks.filter((b) => b.kind !== kind);
    const replaceStep = (text: string) =>
      sections[0].blocks.map((b) => (b.kind === "steps" ? { kind: "steps", items: [text, "Then leave."] } : b));

    it("a deleted step and a deleted help line are lost; a reword that keeps its words is not", () => {
      const noStep = entriesFrom(withBlocks(sections[0].blocks.map((b) => (b.kind === "steps" ? { kind: "steps", items: ["Then leave."] } : b))), topics);
      expect(missingFrom(base, noStep).map((e) => e.k)).toEqual([expect.stringContaining("press save to keep the club")]);
      const noLine = entriesFrom(sections, [{ ...topics[0], steps: ["Open the thing now please"] }]);
      expect(missingFrom(base, noLine).map((e) => e.k)).toEqual([expect.stringContaining("help:t1:tap go")]);
      const reworded = entriesFrom(withBlocks(replaceStep("Press [[Save]] to keep the club name safe today and for each event after, whatever format it is")), topics);
      expect(missingFrom(base, reworded)).toEqual([]);
    });

    it("a paragraph, a tip, a table row and a section are held by their text, not only counted", () => {
      for (const kind of ["p", "tip", "table"]) {
        const lost = missingFrom(base, entriesFrom(withBlocks(without(kind)), topics)).map((e) => e.k);
        expect(lost, kind).toEqual([expect.stringContaining(`guide:s1:${kind}:`)]);
      }
      // swapping one tip for another of the same kind is a loss of the first, though the COUNT is unchanged
      const swapped = sections[0].blocks.map((b) => (b.kind === "tip" ? { kind: "tip", text: "A different tip altogether about something else." } : b));
      expect(missingFrom(base, entriesFrom(withBlocks(swapped), topics)).map((e) => e.k)).toEqual([expect.stringContaining("guide:s1:tip:")]);
      expect(missingFrom(base, entriesFrom([], topics)).some((e) => e.k === "guide:s1")).toBe(true);
      expect(missingFrom(base, entriesFrom(sections, [])).some((e) => e.k === "help:t1")).toBe(true);
    });

    it("a step cannot lose everything after its opening words", () => {
      const stub = entriesFrom(withBlocks(replaceStep("Press [[Save]] to keep the club name safe")), topics);
      expect(missingFrom(base, stub).map((e) => e.k)).toEqual([expect.stringContaining("press save to keep the club")]);
    });

    it("a new entry is new, not lost, and the instrument reports it", () => {
      const more = entriesFrom(sections, [...topics, { id: "t2", question: "Why?", href: "/y", steps: ["Because."] }]);
      expect(missingFrom(base, more)).toEqual([]);
      expect(newIn(base, more).map((e) => e.k)).toContain("help:t2");
    });

    describe("a carry into a redesign variant", () => {
      const gone = entriesFrom(withBlocks(without("steps")), topics);
      const variantStep = (replaces: string[], items: string[]) =>
        entriesFrom([{ ...sections[0], blocks: [{ kind: "steps", items }] }], [], "redesign:x", replaces);
      const pressLost = (l: Entry[], c: Entry[]) => missingFrom(l, c).map((e) => e.k).filter((k) => k.startsWith("guide:s1:steps:press save"));
      const items = ["Press [[Save]] to keep the **club** name safe today and for every later event that your members will enter this season, whatever format it is", "Then leave."];

      it("keeps the step when the copy is in the ledger and the variant replaces that section", () => {
        const copy = variantStep(["s1"], items);
        expect(missingFrom([...base, ...copy], [...gone, ...copy])).toEqual([]);
      });

      it("does not keep it when the copy was never recorded in the ledger", () => {
        const copy = variantStep(["s1"], items);
        expect(pressLost(base, [...gone, ...copy])).toEqual([expect.stringContaining("press save to keep the club")]);
      });

      it("does not keep it when the variant replaces another section", () => {
        const copy = variantStep(["other"], items);
        expect(pressLost([...base, ...copy], [...gone, ...copy])).toEqual([expect.stringContaining("guide:s1:steps:press save")]);
      });

      it("does not keep it when the carried copy is a stub of the step", () => {
        const copy = variantStep(["s1"], items);
        const stub = variantStep(["s1"], ["Press [[Save]] to keep the club name safe"]);
        expect(pressLost([...base, ...copy], [...gone, ...stub])).toEqual([expect.stringContaining("guide:s1:steps:press save")]);
      });

      it("a variant step that is deleted is lost", () => {
        const both = variantStep(["s1"], items);
        const dropped = variantStep(["s1"], ["Then leave."]);
        expect(missingFrom([...base, ...both], [...gone, ...dropped]).map((e) => e.k).filter((k) => k.startsWith("redesign:"))).toEqual([
          expect.stringContaining("redesign:x:s1:steps:press save"),
        ]);
      });
    });
  });
});

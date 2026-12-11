import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ledgerScript from "../../../scripts/guide-help-ledger.mjs";
import { faqWords } from "@/lib/go-live";
import { retentionNotice } from "@/lib/plans";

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
 * question by its words; an /faq item by its id. An ANSWER (the guide's and the /faq's) is keyed by its opening words
 * AND a fingerprint of all its letters (`answerKey`), so any change to its words is the old key lost: it is declared
 * in the retired file with `to`, or it fails. The /faq answers are RENDERED with React in both launch states, so one
 * built from a function call (`faqWords(launch).tryFree`, `retentionNotice("free")`) is held by what it says. The
 * ledger's size is held EXACTLY, per prefix, below. Each entry also
 * keeps the WORD COUNT of its text, and the source must hold at least half of it. A change further into a line than
 * its opening words, that keeps half its words, is a reword and costs nothing. Today's guide (one state: the
 * stepper's switch was deleted on 10 Dec 2026) and each redesign variant (`redesign:<screen>:...`) are covered; a step of today's guide that
 * a variant carries counts as kept ONLY when the variant's copy is itself in the ledger and the variant replaces
 * that section.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
/** A retirement whose reason says the words went somewhere else must name where (`to`). */
const NAMES_A_SUCCESSOR = /reword|rephras|rewrit|renam|moved|move to|merged|replaced/i;
/** The shortest answer today is 13 words ("They show as having played fewer rounds …"). */
const ANSWER_MIN_WORDS = 10;
type Entry = { k: string; t: string; w?: number; rep?: string[] };
type Retired = { k: string; date: string; reason: string; to?: string };
const entriesFrom = ledgerScript.entriesFrom as (sections: unknown[], topics: readonly unknown[], prefix?: string, replaces?: string[]) => Entry[];
const missingFrom = ledgerScript.missingFrom as (ledger: Entry[], current: Entry[]) => Entry[];
const newIn = ledgerScript.newIn as (ledger: Entry[], current: Entry[]) => Entry[];

const ledger: Entry[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-ledger.json"));
const retired: Retired[] = JSON.parse(read("src/lib/__tests__/fixtures/guide-help-retired.json"));
// Read the way the script reads them: the guide (one state, since the stepper's switch went), every redesign variant,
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
        "of them), or any word of an ANSWER (its key holds a fingerprint of all of it), the old key is now 'lost' and " +
        "the new one is new: retire the old key with a reason that says " +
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

  it("the ledger is real: EXACTLY its counted size, no key twice; retired entries are dated, reasoned, in the ledger, and a reword names a new key that holds its words", () => {
    const n = (p: string) => ledger.filter((e) => e.k.startsWith(p)).length;
    // EXACT, not a floor (QA gate 2 on #1555: a `>=` floor that never rose left room to remove ledger lines by hand,
    // with their text, and stay green). `--add` prints the new counts; change these literals in the same commit, where
    // review sees them. A count that FALLS is a loss: the entry goes back, or into guide-help-retired.json.
    expect(n("guide:"), "guide entries in the ledger").toBe(611);
    expect(n("help:"), "help entries in the ledger").toBe(302);
    expect(n("redesign:"), "redesign entries in the ledger").toBe(194);
    expect(n("faq:"), "/faq entries in the ledger").toBe(89);
    expect(ledger.length, "every ledger entry is one of the four").toBe(n("guide:") + n("help:") + n("redesign:") + n("faq:"));
    expect(new Set(ledger.map((e) => e.k)).size).toBe(ledger.length);
    const known = new Map(ledger.map((e) => [e.k, e]));
    const now = new Map(current.map((e) => [e.k, e]));
    for (const r of retired) {
      expect(r.date, `retired ${r.k}: date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.reason.trim().length, `retired ${r.k}: a one-line reason`).toBeGreaterThan(5);
      expect(known.has(r.k), `retired ${r.k} is not a key in the ledger (a typo?)`).toBe(true);
      if (NAMES_A_SUCCESSOR.test(r.reason) || r.to) {
        expect(r.to, `retired ${r.k} says it was reworded or moved: it must name its new key as "to"`).toBeTruthy();
        const to = now.get(r.to as string);
        expect(to, `retired ${r.k}: "to" ${r.to} is not a key in the source`).toBeTruthy();
        expect(known.has(r.to as string), `retired ${r.k}: "to" ${r.to} is not in the ledger (run --add)`).toBe(true);
        const floor = Math.floor((known.get(r.k)?.w ?? 0) * ledgerScript.WORD_FLOOR);
        expect(to?.w ?? 0, `retired ${r.k}: "to" ${r.to} holds under half of the words it replaces`).toBeGreaterThanOrEqual(floor);
      }
    }
  });

  it("every answer says something: a rendered or written answer of under ten words is refused before it can be recorded", () => {
    const thin = current.filter((e) => e.k.includes(":answer:") && (e.w ?? 0) < ANSWER_MIN_WORDS).map((e) => `${e.k} (${e.w})`);
    expect(thin, "An answer drew almost nothing. An answer built from a function call renders what the function returns: is it empty?").toEqual([]);
    expect(current.filter((e) => /^faq:[^:]+$/.test(e.k)).length, "/faq questions rendered").toBeGreaterThan(0);
    for (const q of current.filter((e) => /^faq:[^:]+$/.test(e.k))) {
      expect(current.some((e) => e.k.startsWith(`${q.k}:answer:`)), `${q.k} has no rendered answer`).toBe(true);
    }
  });

  it("the /faq answers built from a function call are held by what the function SAYS, in both launch states", () => {
    // The ledger's renderer is the script's; this holds it to the app's own functions, read here the app's way.
    const keys = new Set(current.map((e) => e.k));
    const says: [string, string][] = [
      ...(["held", "live"] as const).flatMap((s) => [
        ["try-free", faqWords(s).tryFree] as [string, string],
        ["card", faqWords(s).card] as [string, string],
      ]),
      // null would render an empty answer: "" then fails the word count below, as it should
      ["free-kept", retentionNotice("free") ?? ""],
    ];
    for (const [id, text] of says) {
      expect(ledgerScript.words(text), `${id}: the function's own words`).toBeGreaterThanOrEqual(ANSWER_MIN_WORDS);
      const k = ledgerScript.answerKey(`faq:${id}`, text);
      expect(keys.has(k), `${id}: the rendered answer is not "${text}"`).toBe(true);
      expect(ledger.some((e) => e.k === k), `${id}: the ledger does not hold "${text}"`).toBe(true);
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

    describe("an answer is held by what it says, not by how long it is", () => {
      const answer = "Each course handicap is worked from the index, the slope and the rating, then the allowance is taken.";
      const filler = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna.";
      const guideFaq = (a: string) => [{ id: "s2", part: "Part 2", title: "Two", blocks: [{ kind: "faq", items: [{ q: "Handicaps look wrong?", a }] }] }];
      const faqItems = (answers: string[]) => [{ id: "setup", q: "How long does set-up take?", answers }];
      const faqEntries = ledgerScript.faqEntries as (items: { id: string; q: string; answers: string[] }[]) => Entry[];

      it("a guide answer replaced by other words of the same length is lost; a change of punctuation is not", () => {
        expect(ledgerScript.words(filler)).toBeGreaterThanOrEqual(ledgerScript.words(answer));
        const was = entriesFrom(guideFaq(answer), []);
        expect(missingFrom(was, entriesFrom(guideFaq(filler), [])).map((e) => e.k)).toEqual([expect.stringContaining("guide:s2:faq:handicaps look wrong?:answer:")]);
        // the opening kept and the rest rewritten is a loss too
        const tail = "Each course handicap is worked from the index, and that is all you need to know today.";
        expect(missingFrom(was, entriesFrom(guideFaq(tail), [])).length).toBe(1);
        expect(missingFrom(was, entriesFrom(guideFaq(answer.replace(", then", " — then")), []))).toEqual([]);
      });

      it("a /faq answer replaced, emptied or removed is lost; the question alone is not enough", () => {
        const was = faqEntries(faqItems([answer]));
        for (const now of [[filler], [""], []]) {
          expect(missingFrom(was, faqEntries(faqItems(now))).map((e) => e.k), JSON.stringify(now)).toEqual([expect.stringContaining("faq:setup:answer:")]);
        }
      });

      it("an answer that reads differently in each launch state is held in BOTH", () => {
        const was = faqEntries(faqItems(["Not yet: the free plan opens at launch for fields of ten.", "Yes. The free plan runs one tournament at a time, no card."]));
        expect(was.filter((e) => e.k.includes(":answer:")).length).toBe(2);
        const oneGone = faqEntries(faqItems(["Yes. The free plan runs one tournament at a time, no card.", ""]));
        expect(missingFrom(was, oneGone).map((e) => e.k)).toEqual([expect.stringContaining("faq:setup:answer:not yet")]);
      });

      it("a rendered answer is read as a person reads it", () => {
        expect(ledgerScript.markupText("<p>It&#x27;s <b>Par</b>, and <a href=\"/x\">more</a>.</p>")).toBe("It's Par, and more.");
      });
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

import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { readSource } from "./source";

/**
 * EVERY SCREEN THAT WRITES A SCORECARD KEEPS IT ON THE PHONE FIRST (the staff cards, 8 Dec 2026).
 *
 * The staff stroke card and the staff match card kept typed scores in React state alone: with no
 * signal the save failed, nothing retried, and a reload lost them. The rule the player's card
 * already kept is one place (`usePendingCard`: the device copy is written before the request,
 * cleared only when the server has confirmed). This sweep makes the next screen that writes a card
 * unable to forget it: any screen using a card-writing action is either named below as keeping
 * through a queue, or named as an exception WITH its reason. A new caller in neither list fails here.
 */

/** The actions that write a card. Read as identifiers in code (comments are stripped by `readSource`). */
const WRITERS = /\b(saveScorecard|saveScorecards|saveMatchHoles|saveMatchScorecard)\b/;
/** A call of one of them that writes a single card — each must sit inside a queue's send. */
const ONE_CARD_CALL = /\b(saveScorecard|saveMatchHoles|saveMatchScorecard)\(/g;

/** Screens that write a card and keep it on the phone first: the call is inside a queue's `send`. */
const KEEPS_IT = [
  "src/components/PlayerCard.tsx",
  "src/components/StrokePlayEntry.tsx",
  "src/components/GroupScoring.tsx",
  "src/components/ScoreEntryClient.tsx",
];

/** Screens that write a card and do NOT, each with the reason. Shrinks; never grows without a reason a person can read. */
const EXCEPTIONS: Record<string, string> = {};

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
    expect(callers).toContain("src/components/ScoreEntryClient.tsx");
  });

  it("no card-writing screen is in neither list", () => {
    const named = new Set([...KEEPS_IT, ...Object.keys(EXCEPTIONS)]);
    const unnamed = callers.filter((rel) => !named.has(rel));
    expect(
      unnamed,
      "a screen that uses saveScorecard/saveMatchHoles/saveMatchScorecard must keep the card through usePendingCard, or be named as an exception with its reason",
    ).toEqual([]);
  });

  for (const rel of KEEPS_IT) {
    it(`${rel} writes a card only from inside a usePendingCard send`, () => {
      const src = readSource(rel);
      expect(src, `${rel} must use the queue`).toMatch(/usePendingCard[<(]|PartnerQueue|StaffCardQueue/);
      for (const m of src.matchAll(ONE_CARD_CALL)) {
        const before = src.slice(Math.max(0, (m.index ?? 0) - 700), m.index);
        // The call sits in a queue's send — `send:` to the hook, `send={…}` to a `StaffCardQueue` — or, for the
        // signing path, after the queue has landed (`.landed()`).
        expect(before, `${rel}: a ${m[1]}( call outside any queue's send`).toMatch(/send: |send=\{|\.landed\(\)/);
      }
    });
  }

  it("the staff queue speaks in the staff's voice", () => {
    expect(readSource("src/components/StaffCardQueue.tsx")).toMatch(/voice: "staff"/);
  });

  it("StrokePlayEntry's Save hands the card to a queue and does not await the action itself", () => {
    const src = readSource("src/components/StrokePlayEntry.tsx");
    expect(src).toMatch(/sendCard\(id, cards\[id\]/);
    expect(src).toMatch(/<StaffCardQueue/);
    // The only awaited saveScorecard is the queue's `send`; the casual batch is `saveScorecards` (autosave).
    expect(src.match(/await saveScorecard\(/g)?.length).toBe(1);
  });

  it("ScoreEntryClient's taps hand the match to a queue: a tap of who won a hole, and a side's stroke", () => {
    const src = readSource("src/components/ScoreEntryClient.tsx");
    expect(src).toMatch(/<StaffCardQueue/);
    expect(src, "a tap of who won a hole goes to the match's queue").toMatch(/handOver\(holesKey\(id\), next\)/);
    expect(src, "a side's stroke goes to that side's queue").toMatch(/handOver\(sideKey\(active\.id, slot\), next\)/);
    // Each writer is called once, from its queue's send; nothing awaits one straight from a tap any more.
    expect(src.match(/saveMatchHoles\(/g)?.length).toBe(1);
    expect(src.match(/saveMatchScorecard\(/g)?.length).toBe(1);
  });

  it("ScoreEntryClient records an unanswered card once, and never resends a kept card over a settled result (QA gate #1554)", () => {
    const src = readSource("src/components/ScoreEntryClient.tsx");
    // Retries of one card must not push a card the server may hold off the list (`recordUnknownCard`).
    expect(src).toMatch(/unknownHoles\.current\[id\] = recordUnknownCard\(/);
    expect(src, "a list that keeps every retry").not.toMatch(/\[\.\.\.unknown, \{ seq, card \}\]/);
    // A kept card found after a reload is judged with the club's status, concession and card in view, and is sent
    // by itself only into an open or in-play match.
    expect(src).toMatch(/matchIsSettledAtClub\(statusById\[m\.id\] \?\? m\.status, m\.forfeitedBy, drawn, count\)/);
    expect(src).toMatch(/recoveredMatchCard\(card, drawn, count, settledAtClub\)/);
    // And the note it leaves says the club's copy is settled, not that somebody changed it elsewhere.
    expect(src).toMatch(/settledAtClub \? RECOVERED_MATCH_SETTLED : RECOVERED_MATCH_SUPERSEDED/);
  });

  it("every exception says why, and still writes a card", () => {
    for (const [file, why] of Object.entries(EXCEPTIONS)) {
      expect(why.length, file).toBeGreaterThan(20);
      expect(readSource(file), `${file} must still exist and still write a card`).toMatch(WRITERS);
    }
  });
});

import { describe, it, expect } from "vitest";
import {
  approveRoundNote,
  changedSinceShownWords,
  isShownCard,
  shownCard,
  strokesAsShown,
} from "@/lib/domain/card-approval";
import { cardRevision } from "@/lib/domain/pending-card";
import { readSource } from "./source";

/**
 * THE COMMITTEE APPROVES THE CARD ITS SCREEN SHOWED, AND IS TOLD WHAT IT LEFT (FA4c, 8 Dec 2026).
 *
 * The rows are proved in `an-import-reopen-or-approval-writes-only-the-card-it-judged.audit.test.ts`; this holds the
 * words and the one rule the screen and the server share for "the card shown".
 */
describe("the card shown is one rule for the screen and the server", () => {
  it("is the strokes' revision and the status", () => {
    const strokes = [4, 5, null, 3];
    expect(shownCard(strokes, "certified")).toEqual({ revision: cardRevision(strokes), status: "certified" });
  });

  it("reads a stored card as the Score entry page hands it over, an unreadable one as no strokes", () => {
    expect(strokesAsShown("[4,null,5]")).toEqual([4, null, 5]);
    expect(strokesAsShown("not json")).toEqual([]);
    expect(strokesAsShown("{}")).toEqual([]);
    // So a card shown from the page and the same card read by the server are the same card.
    expect(shownCard(strokesAsShown(JSON.stringify([4, 4, null])), "entered")).toEqual(shownCard([4, 4, null], "entered"));
  });

  it("refuses a payload that is not a shown card", () => {
    expect(isShownCard({ revision: "r1", status: "entered" })).toBe(true);
    for (const bad of [null, undefined, "r1", { revision: 1, status: "entered" }, { revision: "r1" }, { revision: "r".repeat(99), status: "x" }]) {
      expect(isShownCard(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("the screen sends it with Approve anyway, and the server compares it before it approves", () => {
    const panel = readSource("src/components/RoundApproval.tsx");
    expect(panel).toMatch(/approveScorecard\(stageId, e\.playerId, shownFor\(e\.id\)\)/);
    const actions = readSource("src/app/actions/tournament.ts");
    const approve = actions.slice(actions.indexOf("export async function approveScorecard"));
    const compare = approve.indexOf("now.revision !== shown.revision || now.status !== shown.status");
    expect(compare, "the comparison was not found: this guard would pass vacuously").toBeGreaterThan(-1);
    expect(compare, "compared before the write").toBeLessThan(approve.indexOf("prisma.scorecard.updateMany("));
  });
});

describe("what a refused Approve anyway says", () => {
  it("says the card as it is now: its holes, its total and where it stands", () => {
    expect(changedSinceShownWords([4, 5, null, 3], "disputed")).toBe(
      "This card changed after your screen showed it, so it was not approved. It now reads 4 5 – 3 (total 12), disputed. Look at it again, then approve it if it is right.",
    );
    expect(changedSinceShownWords([4, 4], "entered")).toContain("(total 8), not certified yet.");
    expect(changedSinceShownWords([], "entered")).toContain("It now has no holes, not certified yet.");
  });
});

describe("what Approve N clean cards says it did", () => {
  it("keeps the old words when nothing moved", () => {
    expect(approveRoundNote({ approved: 4, attention: 0, changed: [] })).toBe("Approved 4.");
  });

  it("says what still needs attention in number: one card needs it, two cards need it", () => {
    expect(approveRoundNote({ approved: 3, attention: 1, changed: [] })).toBe("Approved 3. 1 card still needs attention.");
    expect(approveRoundNote({ approved: 3, attention: 2, changed: [] })).toBe("Approved 3. 2 cards still need attention.");
  });

  it("counts what the server says still needs attention, not every exception it returned", () => {
    const panel = readSource("src/components/RoundApproval.tsx");
    expect(panel).toMatch(/approveRoundNote\(\{ approved: r\.approved, attention: r\.attention, changed: r\.changed \}\)/);
    expect(panel, "the note counted approved cards as needing attention").not.toMatch(/r\.exceptions\.length/);
  });

  it("names a card that changed while it was approving, never leaving it out of the count", () => {
    expect(approveRoundNote({ approved: 3, attention: 0, changed: [{ playerName: "Zz Dana" }] })).toBe(
      "Approved 3. 1 card changed while you were approving (Zz Dana), so it was left for you to look at again.",
    );
    expect(approveRoundNote({ approved: 1, attention: 1, changed: [{ playerName: "Zz Ari" }, { playerName: "Zz Bo" }] })).toBe(
      "Approved 1. 2 cards changed while you were approving (Zz Ari, Zz Bo), so they were left for you to look at again. 1 card still needs attention.",
    );
  });
});

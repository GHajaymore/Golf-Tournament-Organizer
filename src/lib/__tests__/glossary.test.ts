import { describe, expect, it } from "vitest";
import { GLOSSARY, glossaryInClubWords } from "../glossary";
import { golfTermsFor } from "../domain/golf-terms";
import { readSource } from "./source";

/**
 * The glossary's promises (help-audit fix 8). The expected words are written out here from the Rules of Golf
 * and from what the event home says today, not read back from the table under test.
 */

const RULES_WORDS = [
  "Gross", "Net", "Stableford", "Course handicap", "Playing handicap", "Allowance", "Flight", "Cut",
  "Skins", "Countback", "Up", "Down", "All square", "Dormie", "Conceded", "Halved",
];

// What the event home's chip says today (src/lib/domain/event-next.ts), typed by hand.
const EVENT_HOME_STATUS_WORDS = [
  "Setting up", "Ready to publish", "Upcoming", "Live", "Between rounds", "Play over", "Results final", "Complete",
];

const flat = (register: "us" | "uk" | "au") =>
  glossaryInClubWords(golfTermsFor(register)).flatMap((g) => g.entries);

describe("the glossary", () => {
  it("holds every golf word a secretary or player meets", () => {
    const terms = flat("us").map((t) => t.term);
    for (const w of RULES_WORDS) expect(terms, w).toContain(w);
  });

  it("holds every status word the event home shows", () => {
    const terms = flat("us").map((t) => t.term);
    for (const w of EVENT_HOME_STATUS_WORDS) expect(terms, w).toContain(w);
    for (const w of ["Awaiting approval", "Final", "Disputed", "Not started"]) expect(terms, w).toContain(w);
  });

  it("fills the club's country words: a group is a foursome in the US and a fourball in Britain and Australia", () => {
    expect(flat("us").map((t) => t.term)).toContain("Foursome");
    expect(flat("uk").map((t) => t.term)).toContain("Fourball");
    expect(flat("au").map((t) => t.term)).toContain("Fourball");
    expect(flat("uk").map((t) => t.term)).not.toContain("Foursome");
  });

  it("says organizer or organiser as the club does", () => {
    const text = (r: "us" | "uk") => flat(r).map((t) => t.meaning).join(" ");
    expect(text("us")).toContain("organizer");
    expect(text("us")).not.toContain("organiser");
    expect(text("uk")).toContain("organiser");
    expect(text("uk")).not.toContain("organizer");
  });

  it("leaves no token unfilled, in any register", () => {
    for (const r of ["us", "uk", "au"] as const) {
      for (const t of flat(r)) {
        expect(t.term + t.meaning, `${r} ${t.id}`).not.toMatch(/[{}]/);
      }
    }
  });

  it("has unique ids, a term and one or two sentences for each entry", () => {
    const ids = GLOSSARY.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of GLOSSARY) {
      expect(g.term.trim(), g.id).not.toBe("");
      const sentences = g.meaning.match(/[.!?](\s|$)/g) ?? [];
      expect(sentences.length, `${g.id} is one to three sentences`).toBeGreaterThanOrEqual(1);
      expect(sentences.length, g.id).toBeLessThanOrEqual(3);
    }
  });

  it("says side game, never bet, and writes no figure of its own", () => {
    for (const g of GLOSSARY) {
      expect(`${g.term} ${g.meaning}`, g.id).not.toMatch(/\bbet(s|ting)?\b/i);
      expect(g.meaning, `${g.id} holds no digit`).not.toMatch(/\d/);
    }
  });

  it("states the Rules of Golf correctly where a wrong word would mislead", () => {
    const by = Object.fromEntries(flat("us").map((t) => [t.term, t.meaning.toLowerCase()]));
    // Rule 3.2b: a conceded match is won. Dormie: as many up as holes left, cannot lose.
    expect(by["Conceded"]).toMatch(/won, not halved/);
    expect(by["Dormie"]).toMatch(/as many holes up as there are holes left/);
    expect(by["Dormie"]).toMatch(/cannot lose/);
    // A tied skin is not won, it carries; and money is never shown live.
    expect(by["Skins"]).toMatch(/carries/);
    expect(by["Skins"]).toMatch(/never mid-round/);
    // Handicap order: allowance taken of the course handicap, rounded once.
    expect(by["Allowance"]).toMatch(/rounded once/);
  });

  it("is drawn by both the guide and the player's Help, which link to it", () => {
    const guide = readSource("src/app/(app)/guide/steps/page.tsx");
    const help = readSource("src/app/(player)/me/help/page.tsx");
    for (const src of [guide, help]) {
      expect(src).toContain("<Glossary");
      expect(src).toContain('href="#glossary"');
    }
  });
});

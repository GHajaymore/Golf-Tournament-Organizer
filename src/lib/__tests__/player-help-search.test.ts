import { describe, it, expect } from "vitest";
import { helpInClubWords, PLAYER_HELP_TOPICS } from "../player-help";
import { searchGuide } from "../guide-search";
import { golfTermsFor } from "../domain/golf-terms";
import { helpSearchSaid, playerHelpIndex, searchPlayerHelp } from "../player-help-search";
import { readSource } from "./source";

const us = helpInClubWords(golfTermsFor("us"));
const uk = helpInClubWords(golfTermsFor("uk"));

describe("player help search", () => {
  // (a) one matcher
  it("(a) matches with searchGuide and holds no matching rule of its own", () => {
    const src = readSource("src/lib/player-help-search.ts");
    expect(src).toMatch(/import \{[^}]*searchGuide[^}]*\} from "\.\/guide-search"/);
    expect(src).toMatch(/searchGuide\(playerHelpIndex\(/);
    for (const own of [".includes(", ".indexOf(", "toLowerCase", "RegExp", ".match("]) {
      expect(src, `a second matcher: ${own}`).not.toContain(own);
    }
  });

  it("(a) answers exactly what searchGuide answers over the same index", () => {
    for (const q of ["card", "waiting list", "tee time", "withdraw"]) {
      const want = searchGuide(playerHelpIndex(us), q, 6).map((e) => e.anchor);
      expect(searchPlayerHelp(us, q).map((h) => h.id), q).toEqual(want);
      expect(want.length, `control: "${q}" finds something`).toBeGreaterThan(0);
    }
  });

  // (c) one answer per topic
  it("(c) a hit is one answer: question, matching line, where it opens", () => {
    const hits = searchPlayerHelp(us, "waiting list");
    const ids = hits.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    const enter = hits.find((h) => h.id === "enter")!;
    expect(enter.question).toBe("How do I enter a tournament?");
    expect(enter.line).toContain("waiting list");
    expect(enter.line).not.toContain("[[");
    expect(enter.href).toBe("/me/events");
  });

  // (d) the club's own words
  it("(d) a British club's member finds it by the British word, and a US one by the US word", () => {
    expect(searchPlayerHelp(uk, "organiser").length).toBeGreaterThan(0);
    expect(searchPlayerHelp(us, "organiser")).toEqual([]);
    expect(searchPlayerHelp(us, "organizer").length).toBeGreaterThan(0);
    expect(searchPlayerHelp(uk, "organizer")).toEqual([]);
  });

  // (e) nothing found teaches
  it("(e) nothing found says one short sentence; a count says the count", () => {
    expect(searchPlayerHelp(us, "zzqxj")).toEqual([]);
    const said = helpSearchSaid(0, "zzqxj");
    expect(said).toContain("zzqxj");
    expect(said.split(" ").length).toBeLessThan(12);
    expect(helpSearchSaid(1, "x")).toBe("1 answer.");
    expect(helpSearchSaid(3, "x")).toBe("3 answers.");
  });

  it("a one-letter query finds nothing, and every topic is indexed", () => {
    expect(searchPlayerHelp(us, "a")).toEqual([]);
    const indexed = new Set(playerHelpIndex(us).map((e) => e.anchor));
    expect(indexed.size).toBe(PLAYER_HELP_TOPICS.length);
  });

  // (f) the box
  it("(f) the box is 44 px with 16 px text, in tokens, never opacity", () => {
    const src = readSource("src/components/PlayerHelpSearch.tsx");
    expect(src).toContain("minHeight: 44, fontSize: 16");
    expect(src).not.toMatch(/opacity|#[0-9a-fA-F]{3,6}\b|rgb\(/);
  });
});

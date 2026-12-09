import { describe, it, expect } from "vitest";
import { GUIDE_STEPS } from "../guide-steps";
import { DAY_PARTS } from "../guide-day-parts";
import { OWNER_DEMO_GUIDE } from "../owner-guide";
import { guideIndex, headingAnchor, searchGuide, snippetFor, summaryOf } from "../guide-search";
import {
  PLAYER_HELP_GROUPS,
  PLAYER_HELP_TOPICS,
  PLAYER_START_HERE,
  helpLineText,
  searchHelp,
} from "../player-help";
import { PHASE_WORDS } from "../domain/event-next";
import { readSource } from "./source";

/**
 * HELP BATCH 1 (help audit, 8 Dec 2026): the day-goes-wrong part, the wrong-score recipe, the glossary, search that returns
 * the answer, and the player's Start here. What is pinned is that every new entry can be FOUND, because help nobody can reach
 * is help that does not exist.
 */
const index = guideIndex(GUIDE_STEPS);
const ALL = 1000;

describe("every entry of the new parts is reachable from the guide's search", () => {
  it("the parts are in the guide, at its end, and the owners' part is not", () => {
    const ids = GUIDE_STEPS.map((s) => s.id);
    expect(ids.slice(-3)).toEqual(["trouble", "wrongscore", "glossary"]);
    expect(ids).not.toContain("owners");
  });

  for (const part of DAY_PARTS) {
    it(`${part.title}: each heading finds its own place, and its section is found by its title`, () => {
      const at = GUIDE_STEPS.find((s) => s.id === part.id)!;
      at.blocks.forEach((b, i) => {
        if (b.kind !== "h") return;
        const hits = searchGuide(index, b.text, ALL);
        expect(hits.map((h) => h.anchor), `searching "${b.text}" never reaches it`).toContain(headingAnchor(part.id, i));
      });
      expect(searchGuide(index, part.title, ALL).some((h) => h.section.includes(part.title) || h.heading === part.title)).toBe(true);
    });
  }

  it("every glossary word finds the glossary", () => {
    const glossary = GUIDE_STEPS.find((s) => s.id === "glossary")!;
    const rows = glossary.blocks.flatMap((b) => (b.kind === "table" ? b.rows : []));
    expect(rows.length).toBeGreaterThan(20);
    const anchors = new Set(glossary.blocks.map((b, i) => (b.kind === "h" ? headingAnchor("glossary", i) : "")).filter(Boolean));
    for (const [word] of rows) {
      // The word a secretary types is the first word of the cell ("WD, DNS, DQ" is searched as "DNS").
      const typed = word.split(/[ ,]+/).filter((w) => w.length >= 2).pop()!;
      const hits = searchGuide(index, typed, ALL);
      expect(
        hits.some((h) => anchors.has(h.anchor)),
        `"${typed}" (${word}) is in the glossary but search never lands there`,
      ).toBe(true);
    }
  });

  it("the phase words are the dashboard's own, read from the code", () => {
    const glossary = JSON.stringify(GUIDE_STEPS.find((s) => s.id === "glossary"));
    for (const w of Object.values(PHASE_WORDS)) expect(glossary).toContain(w);
  });

  it("real problems a secretary types find the day page", () => {
    const where = (q: string) => searchGuide(index, q, ALL).map((h) => h.anchor.split("-")[0]);
    for (const q of ["no signal", "battery", "rain", "withdraw", "late entry", "dispute"]) {
      expect(where(q), q).toContain("trouble");
    }
    for (const q of ["wrong score", "reopen tournament", "clear scores"]) expect(where(q), q).toContain("wrongscore");
  });

  it("CONTROL: a made-up word reaches nothing", () => {
    expect(searchGuide(index, "zzqx-nothing", ALL)).toEqual([]);
  });
});

describe("search returns the answer, not the paragraph", () => {
  const long = index.filter((e) => e.text.length > 400);

  it("the guide has long items, so the rule is not idle", () => {
    expect(long.length).toBeGreaterThan(20);
  });

  it("every long item has a one-sentence summary that is short", () => {
    for (const e of long) {
      expect(e.summary.length, e.text.slice(0, 40)).toBeLessThanOrEqual(155);
      expect(e.summary.length).toBeGreaterThan(10);
    }
  });

  it("the snippet is the sentence that holds the query", () => {
    const e = index.find((x) => x.text.length > 400 && /Take over the card/.test(x.text))!;
    expect(e).toBeTruthy();
    const snip = snippetFor(e, "take over");
    expect(snip.toLowerCase()).toContain("take over");
    expect(snip.length).toBeLessThanOrEqual(155);
  });

  it("a short item is shown whole, and summaryOf cuts on a word", () => {
    expect(summaryOf("Short one.")).toBe("Short one.");
    expect(summaryOf(`${"word ".repeat(60)}end.`)).toMatch(/word…$/);
  });

  it("finds a thing by the club's other word for it", () => {
    expect(searchGuide(index, "division", ALL).some((h) => /flight/i.test(`${h.heading} ${h.text}`))).toBe(true);
    expect(searchGuide(index, "qualify", ALL).some((h) => h.heading === "Set a cut")).toBe(true);
    expect(searchGuide(index, "pull out", ALL).some((h) => /withdraw/i.test(h.text))).toBe(true);
  });

  it("the page draws the snippet, not the first 140 letters", () => {
    expect(readSource("src/components/GuideSearch.tsx")).toContain("snippetFor(r, q)");
  });
});

describe("the owners' demo-club steps live on the owner console", () => {
  it("are drawn on /owner, and no club's guide carries them", () => {
    expect(OWNER_DEMO_GUIDE.id).toBe("owners");
    expect(readSource("src/app/owner/page.tsx")).toContain("<OwnerDemoHelp />");
    expect(JSON.stringify(GUIDE_STEPS)).not.toContain("Create the demo club");
  });
});

describe("the player's Help: Start here, groups, search", () => {
  const ids = PLAYER_HELP_TOPICS.map((t) => t.id);

  it("puts every topic in exactly one group", () => {
    const grouped = PLAYER_HELP_GROUPS.flatMap((g) => [...g.ids]);
    expect([...grouped].sort()).toEqual([...ids].sort());
  });

  it("Start here: six short lines, each pointing at a real topic", () => {
    expect(PLAYER_START_HERE).toHaveLength(6);
    for (const s of PLAYER_START_HERE) {
      expect(ids, s.line).toContain(s.topic);
      for (const sentence of s.line.split(/(?<=[.!?])\s+/)) {
        expect(sentence.split(" ").length, sentence).toBeLessThan(12);
      }
    }
  });

  it("every topic is reachable from the search box by its own question", () => {
    for (const t of PLAYER_HELP_TOPICS) {
      const first = t.question.replace(/[?.]/g, "").toLowerCase().split(" ").filter((w) => w.length > 3);
      const hits = searchHelp(PLAYER_HELP_TOPICS, first.slice(0, 2).join(" "));
      expect(hits.map((h) => h.id), `"${t.question}" cannot be found`).toContain(t.id);
    }
  });

  it("finds the answer a player means, by another word for it", () => {
    expect(searchHelp(PLAYER_HELP_TOPICS, "offline").map((t) => t.id)).toContain("sent");
    expect(searchHelp(PLAYER_HELP_TOPICS, "wrong score").map((t) => t.id)).toContain("wrong");
    expect(searchHelp(PLAYER_HELP_TOPICS, "pull out").map((t) => t.id)).toContain("withdraw");
  });

  it("a query's letter s is a letter, not a space (the whitespace regex lost its backslash once)", () => {
    expect(searchHelp(PLAYER_HELP_TOPICS, "scorecard").map((t) => t.id)).toContain("card");
    expect(searchHelp(PLAYER_HELP_TOPICS, "suspended").map((t) => t.id)).toContain("suspended");
    expect(searchHelp(PLAYER_HELP_TOPICS, "  keep   my\tcard ").map((t) => t.id)).toContain("card");
  });

  it("CONTROL: nonsense, one letter and an empty box find nothing", () => {
    expect(searchHelp(PLAYER_HELP_TOPICS, "zzqx-nothing")).toEqual([]);
    expect(searchHelp(PLAYER_HELP_TOPICS, "a")).toEqual([]);
    expect(searchHelp(PLAYER_HELP_TOPICS, "   ")).toEqual([]);
  });

  it("the wrong-score topic names its three cases, and weeks says what saying nothing does", () => {
    const wrong = helpLineText(PLAYER_HELP_TOPICS.find((t) => t.id === "wrong")!.steps.join(" "));
    for (const w of ["Not signed yet", "Signed already", "Tournament completed", "Reopen"]) expect(wrong).toContain(w);
    const weeks = PLAYER_HELP_TOPICS.find((t) => t.id === "weeks")!.steps.join(" ");
    expect(weeks).toContain("by default");
  });

  it("the page draws all of it", () => {
    const page = readSource("src/app/(player)/me/help/page.tsx");
    for (const w of ["PlayerHelpList", "PLAYER_HELP_GROUPS", "PLAYER_START_HERE"]) expect(page).toContain(w);
  });
});

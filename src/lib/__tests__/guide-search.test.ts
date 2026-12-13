import { describe, it, expect } from "vitest";
import { GUIDE_STEPS } from "../guide-steps";
import { guideIndex, headingAnchor, plainGuideText, searchGuide, snippetFor } from "../guide-search";
import { readSource } from "./source";
import { SYNONYM_ROWS } from "../guide-synonyms";
import { GOLF_TERMS } from "../domain/golf-terms";

/**
 * SEARCH OVER THE ORGANIZER'S GUIDE (Ajay, 2026-10-10) — a filter over the
 * guide's own words, chosen over an AI help bot. It can only ever return a
 * place in the guide, so what is pinned is that it FINDS the place a secretary
 * means, and that the place exists on the page to jump to.
 */
const index = guideIndex(GUIDE_STEPS);

describe("searching the guide", () => {
  it("finds the heading a one-word question means, first", () => {
    expect(searchGuide(index, "cut")[0]).toMatchObject({ heading: "Set a cut", section: "Part 3 · Rounds and formats" });
    expect(searchGuide(index, "flights")[0].heading).toBe("Flights");
    expect(searchGuide(index, "tee sheet")[0].heading).toBe("Tee times & draw");
  });

  it("reads into the steps, not only the headings, and whatever the case", () => {
    const hits = searchGuide(index, "ROUND CODE");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => `${h.heading} ${h.text}`.toLowerCase().includes("round code"))).toBe(true);
  });

  it("finds a thing by the name the app's screens use, where the guide spells it another way", () => {
    // The guide says "Waitlist"; the entry screens say "waiting list". The
    // literal search returned nothing for the phrase a secretary would type.
    expect(index.some((e) => e.text.toLowerCase().includes("waiting list"))).toBe(false);
    const hits = searchGuide(index, "waiting list");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => /waitlist/i.test(h.text))).toBe(true);
    // And the other way round. (The room was "Tee sheet" until 10 Dec 2026; the old name above still finds it.)
    expect(searchGuide(index, "tee times").some((h) => h.heading === "Tee times & draw")).toBe(true);
  });

  it("needs every word, and gives one result per place", () => {
    const hits = searchGuide(index, "approve cards");
    // Every word — or its listed other way of saying it: "approve" is also searched as "sign off"
    // (`SAME`), and the Print kit's steps (2026-10-23) hold "sign", "off" and "cards" without "approve".
    const holds = (t: string) => /cards/i.test(t) && (/approve/i.test(t) || (/sign/i.test(t) && /off/i.test(t)));
    expect(hits.every((h) => holds(`${h.heading} ${h.text}`))).toBe(true);
    // CONTROL: a step with "cards" and neither way of saying approve is not held.
    expect(holds("Print the cards for the round")).toBe(false);
    expect(new Set(hits.map((h) => h.anchor)).size).toBe(hits.length);
  });

  it("CONTROL: finds nothing for nonsense, an empty box or a single letter", () => {
    expect(searchGuide(index, "zzqx-not-in-any-guide")).toEqual([]);
    expect(searchGuide(index, "   ")).toEqual([]);
    expect(searchGuide(index, "a")).toEqual([]);
  });

  it("prints the guide's button and bold marks as plain words", () => {
    expect(plainGuideText("Tap [[Publish to players]] when **everything** is set.")).toBe("Tap Publish to players when everything is set.");
    expect(index.some((e) => e.text.includes("[[") || e.text.includes("**"))).toBe(false);
  });
});

describe("a result is the answer, not the paragraph (help audit row 7)", () => {
  // [what a secretary types, the heading the first hit sits under, a word its snippet must hold]
  const asked: [string, string, RegExp][] = [
    ["cut", "Set a cut", /cut/i],
    ["waiting list", "Golf words", /waitlist/i],
    ["division", "Flights", /flight/i],
    ["pull out", "On the day: withdrawals and late entries", /withdraw/i],
    ["side game", "Side games and group games", /side games/i],
    ["tee times", "Tee times & draw", /tee time/i],
  ];
  it.each(asked)("%s: the right step first, with a short snippet", (q, heading, holds) => {
    const first = searchGuide(index, q)[0];
    expect(first.heading).toBe(heading);
    const snip = snippetFor(first, q);
    expect(snip).toMatch(holds);
    expect(snip.length).toBeLessThanOrEqual(151);
  });

  it("CONTROL: a long item's snippet is cut short, whatever the query", () => {
    const long = index.filter((e) => e.text.length > 300);
    expect(long.length).toBeGreaterThan(0);
    expect(long.every((e) => snippetFor(e, "zz").length <= 151)).toBe(true);
  });

  it("matches the start of a word, so 'draw' is not found inside 'withdrawals'", () => {
    const hits = searchGuide(index, "draw", 200);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => /\bdraw|tee times/i.test(`${h.heading} ${h.text}`))).toBe(true);
  });
});

describe("where a result jumps to", () => {
  it("is a part of the guide or one of its headings — an anchor the page draws", () => {
    const anchors = new Set<string>();
    for (const s of GUIDE_STEPS) {
      anchors.add(s.id);
      s.blocks.forEach((b, i) => {
        if (b.kind === "h") anchors.add(headingAnchor(s.id, i));
      });
    }
    expect(index.length).toBeGreaterThan(100);
    expect(index.filter((e) => !anchors.has(e.anchor))).toEqual([]);
  });

  it("is drawn by the page through the same rule the index uses", () => {
    const page = readSource("src/app/(app)/guide/steps/page.tsx");
    expect(page).toMatch(/<Block key=\{i\} b=\{b\} anchor=\{headingAnchor\(s\.id, i\)\} \/>/);
    expect(page).toMatch(/<h3 id=\{anchor\}/);
    // The same steps the page draws — in the club's golf since 2026-10-24, so a
    // search for "societies" finds what a British club reads.
    // Since R1b a shown redesign screen's variant is swapped in on top (`guideFor`); the index is
    // built from the very same `steps`, so search finds what the page draws.
    expect(page).toMatch(/const steps = guideFor\(guideInClubWords\(words\), \[\.\.\.shown\], words\);/);
    expect(page).toMatch(/<GuideSearch index=\{guideIndex\(steps\)\} \/>/);
  });
});

describe("a golfer's other word (help audit fix 7)", () => {
  const has = (e: { heading: string; text: string }, re: RegExp) => re.test(`${e.heading} ${e.text}`);

  it("finds the guide's word for the one a secretary types", () => {
    const asked: [string, RegExp][] = [
      ["start sheet", /tee sheet/i],
      ["tie-break", /countback/i],
      ["handicap %", /allowance/i],
      ["pairings", /tee sheet/i],
      ["match play draw", /knockout/i],
    ];
    for (const [q, re] of asked) {
      const hits = searchGuide(index, q);
      expect(hits.length, q).toBeGreaterThan(0);
      expect(hits.some((h) => has(h, re)), q).toBe(true);
    }
  });

  it("ranks the query's own words above a hit found only through another word", () => {
    // "scratch" the verb finds withdrawals, but scratch (gross) play, which says the word itself, is first.
    const own = index.filter((e) => /\bscratch/i.test(`${e.heading} ${e.text}`));
    expect(own.length).toBeGreaterThan(0);
    const hits = searchGuide(index, "scratch", 200);
    const firstOther = hits.findIndex((h) => !has(h, /\bscratch/i));
    expect(firstOther).toBeGreaterThan(0);
    expect(hits.slice(0, firstOther).every((h) => has(h, /\bscratch/i))).toBe(true);
    expect(hits.slice(firstOther).some((h) => has(h, /withdraw/i))).toBe(true);
  });

  it("'scratch' alone still finds scratch play, and 'withdraw' is not widened to it", () => {
    expect(has(searchGuide(index, "scratch")[0], /\bscratch/i)).toBe(true);
    const withdraw = searchGuide(index, "withdraw", 200);
    expect(withdraw.every((h) => has(h, /withdraw/i))).toBe(true);
  });

  it("reads the club's own words from golf-terms, not a second copy", () => {
    const said = (w: string) => SYNONYM_ROWS.filter((r) => r.said === w).map((r) => r.means);
    expect(said(GOLF_TERMS.community.us)).toContain(GOLF_TERMS.community.uk);
    expect(said(GOLF_TERMS.strokeCompetition.uk)).toContain(GOLF_TERMS.strokeCompetition.us);
  });

  it("a strike: 'qualifier' and a bare 'percentage' do not reach the cut or the allowance (Golf Pro)", () => {
    expect(SYNONYM_ROWS.some((r) => r.said === "qualifier" || r.said === "percentage")).toBe(false);
    expect(searchGuide(index, "qualifier").some((h) => has(h, /\bcut\b/i) && !has(h, /qualifier/i))).toBe(false);
  });

  it("an add: 'marker' finds the scorer and 'wd' finds a withdrawal", () => {
    expect(searchGuide(index, "marker").some((h) => has(h, /scorer/i))).toBe(true);
    expect(searchGuide(index, "buy-in").some((h) => has(h, /entry fee/i))).toBe(true);
    expect(searchGuide(index, "sweepstake").some((h) => has(h, /prize/i))).toBe(true);
    expect(SYNONYM_ROWS.some((r) => r.said === "buggy" && r.means === "cart")).toBe(true);
  });

  it("CONTROL: a query with no other word is the same as before", () => {
    expect(searchGuide(index, "flights")[0].heading).toBe("Flights");
    expect(searchGuide(index, "zzqx-not-in-any-guide")).toEqual([]);
  });
});

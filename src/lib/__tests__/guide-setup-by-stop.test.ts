import { describe, it, expect } from "vitest";
import { STOP_ORDER } from "../domain/event-next";
import { SETUP_STOP_PARAGRAPHS, SETUP_BY_STOP_GUIDE } from "../guide/redesign/setup-by-stop";
import { REDESIGN_GUIDE } from "../guide/redesign";
import { guideShapeProblems } from "./guide-word-checks";

/**
 * THE SET-UP GUIDE IS KEYED BY THE TRACK'S STOPS: every key of `STOP_ORDER`'s set-up order has exactly one paragraph, none is
 * extra, and they sit in the track's order, so a stop added to the track cannot go without help.
 */
describe("the set-up guide, stop by stop", () => {
  const keys = Object.keys(SETUP_STOP_PARAGRAPHS);

  it("has one paragraph for every set-up stop of a medal, and none that is not a stop", () => {
    expect(keys).toEqual([...STOP_ORDER.medal.setup]);
    for (const k of keys) expect(SETUP_STOP_PARAGRAPHS[k as keyof typeof SETUP_STOP_PARAGRAPHS].trim().length, k).toBeGreaterThan(40);
  });

  it("a knockout's stops are the same stops (control: the cup and the league, which differ, are not held to it)", () => {
    expect([...STOP_ORDER.knockout.setup]).toEqual([...STOP_ORDER.medal.setup]);
    expect([...STOP_ORDER.cup.setup]).not.toEqual([...STOP_ORDER.medal.setup]);
  });

  it("the section draws each paragraph once, in order, after its lead", () => {
    const section = SETUP_BY_STOP_GUIDE.sections[0];
    const ps = section.blocks.filter((b) => b.kind === "p").map((b) => (b as { text: string }).text);
    expect(ps.slice(1)).toEqual(Object.values(SETUP_STOP_PARAGRAPHS));
    expect(guideShapeProblems(SETUP_BY_STOP_GUIDE.sections)).toEqual([]);
  });

  it("is registered", () => {
    expect(REDESIGN_GUIDE).toContain(SETUP_BY_STOP_GUIDE);
  });
});

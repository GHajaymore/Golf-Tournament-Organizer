import { describe, it, expect } from "vitest";
import { venueAnswer } from "../venue-answer";
import { readSource } from "../../__tests__/source";

/**
 * S1: the venue prompt keeps the set of tees picked in it. The prompt held the pick and never sent it, so a set other than
 * the default was dropped and the match was priced off the wrong slope. Invented names throughout.
 */

const base = {
  courseId: "zz-course",
  needsCard: false,
  typed: "Zz Links",
  city: "",
  address: "",
  pars: [],
  yards: [],
  strokeIndex: [],
  teeId: "",
  nine: "full" as const,
};

describe("what the venue prompt sends", () => {
  it("sends the set picked from the course's own tees", () => {
    const sent = venueAnswer({ ...base, teeId: "zz-blue" });
    expect(sent.teeId).toBe("zz-blue");
    expect(sent.tee).toBeUndefined();
  });

  it("a set picked wins over figures typed before it was picked", () => {
    const sent = venueAnswer({ ...base, teeId: "zz-blue", tee: { name: "Old", courseRating: 70, slopeRating: 120, par: 72 } });
    expect(sent.teeId).toBe("zz-blue");
    expect(sent.tee).toBeUndefined();
  });

  it("CONTROL: with no set picked, the typed figures travel and no id does", () => {
    const tee = { name: "Gold", courseRating: 69.1, slopeRating: 118, par: 71 };
    const sent = venueAnswer({ ...base, tee });
    expect(sent.teeId).toBeUndefined();
    expect(sent.tee).toEqual(tee);
  });

  it("a course with no card yet sends the typed card beside its id; one with a card sends none", () => {
    expect(venueAnswer({ ...base, needsCard: true }).newCourse).toBeDefined();
    expect(venueAnswer(base).newCourse).toBeUndefined();
  });

  it("the prompt answers through this one function, handing it the picked set", () => {
    const src = readSource("src/components/VenuePrompt.tsx");
    expect(src).toMatch(/nameMatchVenue\(\s*matchId,\s*venueAnswer\(\{[^}]*\bteeId,/);
  });
});

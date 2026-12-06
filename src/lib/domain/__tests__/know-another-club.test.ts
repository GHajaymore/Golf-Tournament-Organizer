import { describe, it, expect } from "vitest";
import { showsKnowAnotherClub, type KnowAnotherClubFacts } from "../know-another-club";

const base: KnowAnotherClubFacts = { status: "completed", plan: "society", isStaff: true, dismissedAt: null };

describe("the Know another club? card", () => {
  it("shows to staff of a completed event on every plan but Albatross, until dismissed", () => {
    for (const plan of ["free", "society", "club"] as const) expect(showsKnowAnotherClub({ ...base, plan })).toBe(true);
    expect(showsKnowAnotherClub({ ...base, plan: "enterprise" })).toBe(false);
    expect(showsKnowAnotherClub({ ...base, dismissedAt: new Date("2026-12-06T00:00:00Z") })).toBe(false);
  });
  it("never shows to a player, and never before the event is completed", () => {
    expect(showsKnowAnotherClub({ ...base, isStaff: false })).toBe(false);
    for (const status of ["draft", "live", "registration", ""]) expect(showsKnowAnotherClub({ ...base, status })).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { staffReachNote } from "@/lib/domain/messages-tabs";
import { navFlagsOf } from "@/lib/domain/default-board-is";

describe("the staff note under Messages names a team only for a cup", () => {
  it("a cup event mentions a team", () => {
    const note = staffReachNote("club", navFlagsOf(["Team Session", "Team Session"]).hasCup);
    expect(note).toBe("Reach the whole club, one flight, one round, one team, or one player.");
  });
  it("a stroke event is unchanged", () => {
    const note = staffReachNote("club", navFlagsOf(["Stroke Play"]).hasCup);
    expect(note).toBe("Reach the whole club, one flight, one round, or one player.");
    expect(note).not.toMatch(/team/);
  });
  it("uses the organisation's own noun", () => {
    expect(staffReachNote("society", false)).toContain("whole society");
    expect(staffReachNote(null, true)).toContain("whole club");
  });
});

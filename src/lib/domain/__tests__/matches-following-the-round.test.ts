import { describe, it, expect } from "vitest";
import { matchesFollowingTheRound } from "../venue";

/** Which matches go with their round when its course or its nine is changed (F2, 13 Dec 2026). */
const m = (over: Partial<{ id: string; courseId: string | null; teeId: string | null; nine: string }> = {}) => ({ id: "m", courseId: null, teeId: null, nine: "full", ...over });
const at = (courseId: string | null, nine = "full") => ({ courseId, nine });

describe("a round put on another course", () => {
  it("takes a casual match that had the course copied onto it, and one an earlier change left behind", () => {
    expect(matchesFollowingTheRound(true, at("old"), at("new"), [m({ courseId: "old" })])).toEqual([{ id: "m", data: { courseId: null } }]);
    expect(matchesFollowingTheRound(true, at("old"), at("new"), [m({ courseId: "older still" })])).toEqual([{ id: "m", data: { courseId: null } }]);
  });
  it("writes nothing on a match with no course: it follows already", () => {
    expect(matchesFollowingTheRound(true, at("old"), at("new"), [m()])).toEqual([]);
  });
  it("leaves a match whose tees somebody named", () => {
    expect(matchesFollowingTheRound(true, at("old", "front"), at("new", "back"), [m({ courseId: "old", teeId: "t", nine: "front" })])).toEqual([]);
  });
  it("leaves every match of a tournament that names a course: there, only a person names one", () => {
    const named = [m({ id: "away", courseId: "away" }), m({ id: "same", courseId: "old" }), m({ id: "none" })];
    expect(matchesFollowingTheRound(false, at("old"), at("new"), named)).toEqual([]);
  });
});

describe("a round put on the other nine", () => {
  it("takes a casual match still on the round's nine, and leaves one put on the other", () => {
    const both = [m({ id: "with it", nine: "front" }), m({ id: "its own", nine: "back" })];
    expect(matchesFollowingTheRound(true, at("c", "front"), at("c", "back"), both)).toEqual([{ id: "with it", data: { nine: "back" } }]);
  });
  it("does not touch the course when only the nine changed", () => {
    expect(matchesFollowingTheRound(true, at("c", "front"), at("c", "back"), [m({ courseId: "c", nine: "front" })])).toEqual([{ id: "m", data: { nine: "back" } }]);
  });
  it("and neither, when neither changed (the round's tees were chosen)", () => {
    expect(matchesFollowingTheRound(true, at("c", "front"), at("c", "front"), [m({ courseId: "c", nine: "front" })])).toEqual([]);
  });
});

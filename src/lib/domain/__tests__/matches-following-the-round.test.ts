import { describe, it, expect } from "vitest";
import { casualHomeAfter, matchesFollowingTheRound } from "../venue";
import { roundCourseHandicaps } from "@/lib/services/handicaps";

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

describe("a casual round's home moves with it", () => {
  it("is the new course, and the old one leaves the event", () => {
    expect(casualHomeAfter(true, 1, "old", "new", [null])).toEqual({ courseId: "new", keep: ["new"] });
    expect(casualHomeAfter(true, 1, null, "new", [])).toEqual({ courseId: "new", keep: ["new"] });
  });
  it("keeps the course of a match whose venue somebody named", () => {
    expect(casualHomeAfter(true, 1, "old", "new", ["old", null])).toEqual({ courseId: "new", keep: ["new", "old"] });
  });
  it("moves nothing for a tournament, an event of two rounds, a round sent back to the event's course, or one already at home", () => {
    expect(casualHomeAfter(false, 1, "old", "new", [null])).toBeNull();
    expect(casualHomeAfter(true, 2, "old", "new", [null])).toBeNull();
    expect(casualHomeAfter(true, 1, "old", null, [null])).toBeNull();
    expect(casualHomeAfter(true, 1, "old", "old", [null])).toBeNull();
  });
  it("so a course with no tees is played off the index, as it is when the match is set up there", () => {
    // 7.6 and 12.4 off 72.3 / 136, par 72: 1033.6/113 + 0.3 = 9.447 and 1686.4/113 + 0.3 = 15.224, so 9 and 15, six strokes.
    // With no tees there is no conversion: 7.6 is 8 and 12.4 is 12, so four.
    // Off the new course's own 72.0 / 155, par 72: 1178/113 = 10.425 and 1922/113 = 17.009, so 10 and 17, seven strokes.
    const white = { id: "w", courseId: "old", name: "White", courseRating: 72.3, slopeRating: 136, par: 72, position: 0, gender: "any", pars: "", course: { pars: JSON.stringify(Array(18).fill(4)), strokeIndex: "" } };
    const blue = { ...white, id: "b", courseId: "new", name: "Blue", courseRating: 72, slopeRating: 155 };
    const p = (id: string, handicap: number) => ({ id, handicap, handicapType: "18", teeId: null, gender: "" });
    const players = [p("a", 7.6), p("b", 12.4)];
    const strokes = (sets: (typeof white)[], home: string, at: string, venues: string[]) => {
      const h = roundCourseHandicaps({
        tees: sets.filter((t) => venues.includes(t.courseId)), players, field: players, flightTeeOf: new Map(),
        stage: { holes: 18, teeId: null, courseId: at }, event: { defaultTeeId: null, courseId: home, customPars: "", customStrokeIndex: "", teePolicy: "own" },
      });
      return h.get("b")! - h.get("a")!;
    };
    expect(strokes([white, blue], "old", "old", ["old"])).toBe(6);
    const moved = casualHomeAfter(true, 1, "old", "new", [null])!;
    expect(strokes([white], moved.courseId, "new", moved.keep)).toBe(4);
    // With a set of its own the new course is played off that: `keep` names it, and the event's courses are where a round's sets are read from.
    expect(strokes([white, blue], moved.courseId, "new", moved.keep)).toBe(7);
    // CONTROL: the event's courses left as they were, without the new one. Its set is not read, and it is the four of a course with none.
    expect(strokes([white, blue], "old", "new", ["old"])).toBe(4);
    // The old course left on the event beside the new one decides nothing since H13-1: never its six.
    expect(strokes([white], "old", "new", ["old", "new"])).toBe(4);
    expect(strokes([white, blue], "old", "new", ["old", "new"])).toBe(7);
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

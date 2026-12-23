import { describe, it, expect } from "vitest";
import { roundCourseHandicaps, roundTeeId, teeForPlay, teeViewsOf } from "../services/handicaps";
import { NO_PAR_STROKES, roundPlayingHandicap } from "../domain/handicap";

/**
 * ONE VENUE AND NO COURSE NAMED: THE ONLY VENUE'S RATED SET IS THE ONE PLAYED (H13-14).
 *
 * "Decide later", then a course added to the venue list, leaves the tournament with one venue and
 * no course named on it. The round read that venue's CARD (`soleVenueCourse`) and its tees
 * (`teesInPlayFor`), and the fallback for the set nobody chose still took the first row, rated or
 * not. An unrated set converts nothing, so a field of 20.6 was given 21 strokes, the bare index.
 *
 * By hand, Rule 6.1a, White 70.1 / 125 / par 71:
 *   20.6 x 125 / 113 = 22.788, and 70.1 - 71 = -0.9, so 21.888, which plays off 22.
 */
const blank = { gender: "men", pars: "[]", yards: "[]", strokeIndex: "[]" };
const gold = { ...blank, id: "gold", name: "Gold", position: 0, courseRating: 0, slopeRating: 0, par: 71 };
const white = { ...blank, id: "white", name: "White", position: 1, courseRating: 70.1, slopeRating: 125, par: 71 };
const blue = { ...blank, id: "blue", name: "Blue", position: 2, courseRating: 72.4, slopeRating: 133, par: 71 };
type SetRow = typeof gold;
const course = (id: string, tees: SetRow[]) =>
  teeViewsOf({ id, name: `zz-${id}`, pars: "[]", yards: "[]", strokeIndex: "[]", tees });

const HOME = course("home", [gold, white, blue]);
const AWAY = course("away", [{ ...white, id: "away-white" }]);

const playsOff = (tees: typeof HOME, named: string | null) => {
  const golfer = { id: "p", handicap: 20.6, teeId: null, gender: null };
  const event = { defaultTeeId: null, courseId: named, teePolicy: "own", customPars: "", customStrokeIndex: "" };
  const m = roundCourseHandicaps({
    tees,
    players: [golfer],
    field: [golfer],
    flightTeeOf: new Map<string, string | null>(),
    stage: { courseId: null },
    event,
  });
  return roundPlayingHandicap(m.exact("p")!, 100, NO_PAR_STROKES);
};

describe("one venue, no course named on the tournament", () => {
  it("is priced off the first RATED set, through both resolvers", () => {
    expect(HOME[0].id, "the unrated set has to come first, or this proves nothing").toBe("gold");
    expect(teeForPlay(HOME, {}, null)).toBe("white");
    expect(roundTeeId(HOME, null)).toBe("white");
  });

  it("gives 20.6 the 22 strokes of the Rule, as it does with the course named", () => {
    expect(playsOff(HOME, null)).toBe(22);
    expect(playsOff(HOME, "home")).toBe(22);
  });

  it("keeps a set somebody chose, rated or not", () => {
    expect(roundTeeId(HOME, "blue")).toBe("blue");
    expect(roundTeeId(HOME, "gold")).toBe("gold");
    expect(teeForPlay(HOME, { stageTeeId: "blue", eventDefaultTeeId: "white" }, null)).toBe("blue");
  });

  it("with no set rated, is the first by position as it was", () => {
    const none = course("home", [{ ...blue, position: 2, courseRating: 0, slopeRating: 0 }, gold]);
    expect(teeForPlay(none, {}, null)).toBe("gold");
  });
});

describe("what it must leave alone", () => {
  it("two venues and no course named: no venue is guessed for a round, and a roster keeps the first row", () => {
    expect(teeForPlay([...HOME, ...AWAY], {}, null)).toBeNull();
    expect(roundTeeId([...HOME, ...AWAY], null)).toBe("gold");
  });

  it("no tees is no tees, and rows that carry only ids are still the first of them", () => {
    expect(teeForPlay([], {}, null)).toBeNull();
    expect(roundTeeId([{ id: "one" }, { id: "two" }], null)).toBe("one");
  });
});

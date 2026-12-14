import { describe, expect, it } from "vitest";
import { courseHandicapMap, roundPlayingHandicap } from "@/lib/domain/handicap";
import { recommendedAllowance } from "@/lib/round-allowance";
import { TOURNAMENT_TEMPLATES } from "@/lib/tournament-templates";

/**
 * EVERY STARTING POINT PRICES A WOMAN OFF THE WOMEN'S TEES (the Golf Product Lead as golf professional, 14 Dec 2026).
 *
 * Rules of Handicapping, Rule 6.1: a Course Handicap is worked from the tees PLAYED, with the rating for that player's
 * gender. The stroke play start stored "one set for the whole field", so a woman playing Red was given White's strokes.
 *
 * The expectation is worked here by a route the app does not take: whole numbers in 1,130ths of a stroke
 * (index x slope + (rating - par) x 113, all in tenths), 95% of that, and one rounding. The ruling's card, invented.
 *
 *   White  180 x 128 + (714 - 720) x 113 = 22,362   x 95 / 113,000 = 18.80   19
 *   Red    180 x 119 + (704 - 720) x 113 = 19,612   x 95 / 113,000 = 16.49   16
 */
const WHITE = { courseId: "c1", gender: "men", courseRating: 71.4, slopeRating: 128, par: 72 };
const RED = { courseId: "c1", gender: "women", courseRating: 70.4, slopeRating: 119, par: 72 };
const byHand = (t: typeof WHITE) =>
  Math.floor((2 * ((180 * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113) * 95) + 113_000) / (2 * 113_000));

/** What an index of 18.0 plays off in the round a template starts, under the tee policy that template stores. */
function playsOff(policy: string) {
  const field = ["man", "woman"].map((id) => ({
    id, name: id, handicap: 18, handicapType: "18", teeId: null, flightTeeId: null, gender: id === "man" ? "M" : "F",
  }));
  const map = courseHandicapMap(field, new Map([["white", WHITE], ["red", RED]]), "white", 18, policy);
  return Object.fromEntries(field.map((p) => [p.id, roundPlayingHandicap(map.exact(p.id)!, 95, map.parStrokes(p.id))]));
}

describe("a new event from any starting point, a man and a woman both 18.0", () => {
  it("the working gives 19 off White and 16 off Red, and 95% is the recommended allowance for it", () => {
    expect([byHand(WHITE), byHand(RED)]).toEqual([19, 16]);
    expect(recommendedAllowance("Stroke Play", "Stroke Play Round")).toBe(95);
  });

  it.each(TOURNAMENT_TEMPLATES.filter((t) => !t.blank).map((t) => [t.key, t.settings.teePolicy]))("%s", (_key, policy) => {
    expect(playsOff(policy)).toEqual({ man: byHand(WHITE), woman: byHand(RED) });
  });

  it("CONTROL: one set for the whole field, where the organizer chooses it, is still one set", () => {
    expect(playsOff("one")).toEqual({ man: 19, woman: 19 });
  });
});

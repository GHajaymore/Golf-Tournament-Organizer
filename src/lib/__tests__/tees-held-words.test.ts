import { describe, expect, it } from "vitest";
import { keepsLine, removalRefusal, sameFigures, teesSavedFrom, typedTeesRefusal } from "../domain/tees-held";

/**
 * THE WORDS OF ROUND E, THE TEES (the Golf Product Lead's ruling of 22 Dec 2026, and the second read's corrections 2 and 4a),
 * as ruled, letter for letter. The facts behind them are asserted on real rows in the five hard-case audit files.
 */
describe("the tees a tournament holds: the ruled sentences", () => {
  it("H13-9: the club's figures first, under the club's name for the set, then what was typed", () => {
    expect(typedTeesRefusal("Hollow Links", { name: "White", courseRating: 70.1, slopeRating: 125 }, { courseRating: 75.6, slopeRating: 134 })).toBe(
      "Hollow Links already has White tees, Course Rating 70.1 and Slope 125. You typed 75.6 and 134. Type the club's figures, or give these tees another name.",
    );
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 70.1, slopeRating: 125 })).toBe(true);
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 70.1, slopeRating: 131 })).toBe(false);
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 71.4, slopeRating: 125 })).toBe(false);
  });

  it("H13-12: played, one round and several; set to play, one tournament and several; nothing holds it", () => {
    expect(removalRefusal([{ round: "Round 1", event: "Spring Medal" }], ["Spring Medal"])).toBe(
      "Round 1 of Spring Medal was played off these tees, so they cannot be removed. You can rename them.",
    );
    expect(
      removalRefusal(
        [
          { round: "Round 1", event: "Spring Medal" },
          { round: "Round 2", event: "Spring Medal" },
          { round: "Round 1", event: "Club Cup" },
        ],
        [],
      ),
    ).toBe("3 rounds of Spring Medal and Club Cup were played off these tees, so they cannot be removed. You can rename them.");
    // D12: named, never played off, beside other scores: the set-to-play sentence, never the played one.
    expect(removalRefusal([], ["Spring Medal"])).toBe(
      "Spring Medal is set to play off these tees, so they cannot be removed. Choose other tees for Spring Medal first.",
    );
    expect(removalRefusal([], ["Spring Medal", "Club Cup"])).toBe(
      "Spring Medal and Club Cup are set to play off these tees, so they cannot be removed. Choose other tees for them first.",
    );
    expect(removalRefusal([], [])).toBeNull();
  });

  it("n6: the new set and the round it starts from, and each round that keeps its own; no later round, none named", () => {
    expect(teesSavedFrom("Yellow", "Round 2", [keepsLine("Round 1", "White", { started: true })])).toBe(
      "Saved: Yellow from Round 2. Round 1 keeps White, because it has started.",
    );
    expect(keepsLine("Round 3", "White", { started: false, course: "Hollow Links" })).toBe("Round 3 keeps White, because it is played at Hollow Links.");
    expect(teesSavedFrom("Yellow", null, [keepsLine("Round 1", "White", { started: true })])).toBe(
      "Saved: Yellow. Round 1 keeps White, because it has started.",
    );
  });
});

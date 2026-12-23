import { describe, expect, it } from "vitest";
import { nothingToPutOn, removalRefusal, sameFigures, teesPutOnRounds, teesSavedFrom, typedTeesRefusal, type KeptRound } from "../domain/tees-held";

/**
 * THE WORDS OF ROUND E, THE TEES (the Golf Product Lead's rulings of 22 Dec 2026: sections 1, 2 and 6, and "N6f and 4(a)",
 * D12 and D12b), as ruled, letter for letter. The facts behind them are asserted on real rows in the hard-case audit files.
 */
const EVENT = "zz Spring Medal";
const started = (round: string, set = "White"): KeptRound => ({ round, set, because: { started: true } });

describe("the tees a tournament holds: the ruled sentences", () => {
  it("H13-9: the club's figures first, under the club's name for the set, then what was typed", () => {
    expect(typedTeesRefusal("Hollow Links", { name: "White", courseRating: 70.1, slopeRating: 125 }, { courseRating: 75.6, slopeRating: 134 })).toBe(
      "Hollow Links already has White tees, Course Rating 70.1 and Slope 125. You typed 75.6 and 134. Type the club's figures, or give these tees another name.",
    );
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 70.1, slopeRating: 125 })).toBe(true);
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 70.1, slopeRating: 131 })).toBe(false);
    expect(sameFigures({ courseRating: 70.1, slopeRating: 125 }, { courseRating: 71.4, slopeRating: 125 })).toBe(false);
  });

  it("H13-12: played, one round and several", () => {
    expect(removalRefusal([{ round: "Round 1", event: EVENT }], [{ kind: "tournament", event: EVENT }])).toBe(
      `Round 1 of ${EVENT} was played off these tees, so they cannot be removed. You can rename them.`,
    );
    const three = [
      { round: "Round 1", event: EVENT },
      { round: "Round 2", event: EVENT },
      { round: "Round 1", event: "zz Club Cup" },
    ];
    expect(removalRefusal(three, [])).toBe(`3 rounds of ${EVENT} and zz Club Cup were played off these tees, so they cannot be removed. You can rename them.`);
  });

  it("D8, D12, D12b: never played off, the sentence names the holder the cure is at", () => {
    const setToPlay = (who: string, cure: string) => `${who} is set to play off these tees, so they cannot be removed. Choose other tees for ${cure} first.`;
    expect(removalRefusal([], [{ kind: "tournament", event: EVENT }])).toBe(setToPlay(EVENT, EVENT));
    expect(removalRefusal([], [{ kind: "round", event: EVENT, round: "Round 2" }])).toBe(setToPlay(`Round 2 of ${EVENT}`, "Round 2"));
    expect(removalRefusal([], [{ kind: "match", event: EVENT, round: "Round 2" }])).toBe(setToPlay(`A match in Round 2 of ${EVENT}`, "that match"));
    expect(removalRefusal([], [{ kind: "flight", event: EVENT, flight: "Flight A" }])).toBe(setToPlay(`Flight A of ${EVENT}`, "Flight A"));
    expect(removalRefusal([], [{ kind: "player", event: EVENT, player: "Dan" }])).toBe(setToPlay(`Dan in ${EVENT}`, "Dan"));
    // More than one: the first in the ruled order (tournament, round, match, flight, player), then how many more.
    expect(
      removalRefusal(
        [],
        [
          { kind: "player", event: EVENT, player: "Dan" },
          { kind: "round", event: EVENT, round: "Round 2" },
          { kind: "match", event: EVENT, round: "Round 2" },
        ],
      ),
    ).toBe(`Round 2 of ${EVENT} and 2 more are set to play off these tees, so they cannot be removed. Choose other tees for them first.`);
    expect(removalRefusal([], [])).toBeNull();
  });

  it("n6 and 4(a): the new set and the round it starts from, or what it is for where no round is left to start", () => {
    expect(teesSavedFrom("Blue", "Round 2", [started("Round 1")])).toBe("Saved: Blue from Round 2. Round 1 keeps White, because it has started.");
    expect(teesSavedFrom("Blue", null, [started("Round 1")])).toBe("Saved: Blue, for any round added later. Round 1 keeps White, because it has started.");
    expect(teesSavedFrom("Blue", null, [started("Round 1"), started("Round 2")])).toBe(
      "Saved: Blue, for any round added later. Rounds 1 and 2 keep White, because they have started.",
    );
    expect(teesSavedFrom("Yellow", "Round 2", [{ round: "Round 3", set: "White", because: { started: false, course: "Hollow Links" } }])).toBe(
      "Saved: Yellow from Round 2. Round 3 keeps White, because it is played at Hollow Links.",
    );
  });

  it("Keeps no set (23 Dec): the set goes on the rounds at its course, said with those on the index and those that keep theirs", () => {
    expect(teesPutOnRounds("Blue", "zz Second Links", ["Round 2"], ["Round 1"], [])).toBe(
      "Saved: Blue for Round 2 at zz Second Links. Round 1 stays on the Handicap Index, because its course has no tees.",
    );
    expect(teesPutOnRounds("Blue", "zz Second Links", ["Round 2", "Round 4"], ["Round 1", "Round 3"], [])).toBe(
      "Saved: Blue for Rounds 2 and 4 at zz Second Links. Rounds 1 and 3 stay on the Handicap Index, because their course has no tees.",
    );
    const own = { round: "Round 4", set: "Yellow", because: { started: false, own: true } } as const;
    expect(teesPutOnRounds("Blue", "zz Second Links", ["Round 3"], ["Round 1"], [started("Round 2"), own])).toBe(
      "Saved: Blue for Round 3 at zz Second Links. Round 1 stays on the Handicap Index, because its course has no tees. " +
        "Round 2 keeps White, because it has started. Round 4 keeps Yellow, because it has its own tees.",
    );
    expect(teesPutOnRounds("Blue", "zz Second Links", ["Round 2"], [], [])).toBe("Saved: Blue for Round 2 at zz Second Links.");
    expect(nothingToPutOn("zz Second Links", "Blue")).toBe(
      "No round is played at zz Second Links yet, so there is nothing to put on Blue. Name the course on a round first, on Rounds & formats.",
    );
  });
});

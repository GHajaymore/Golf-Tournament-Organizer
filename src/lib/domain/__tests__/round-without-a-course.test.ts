import { describe, expect, it } from "vitest";
import { afterItIsAdded, cantTakeScoresYet, roundAddedNeedsACard, roundsNamed } from "../round-without-a-course";

/**
 * A ROUND ADDED TO A PUBLISHED TOURNAMENT AT A COURSE WHOSE CARD CANNOT SCORE IT (24o-6, 27 Dec 2026).
 *
 * It was added in silence, and the first anybody heard was a score refused on the tee. It is said at once, where it was added, and on
 * Rounds & formats for as long as it is so. Never a refusal: the round is added. Every sentence is typed here as the brief has it
 * (ADDED 1 to 4), so that a word moved in the code is seen. What the door does is `addStage`'s own.
 */
const CARD = "zz links has no course card with par and stroke index";

describe("ADDED 1: one round, said to whoever added it", () => {
  it("an organizer is sent to the course library", () => {
    expect(roundAddedNeedsACard(["Round 2"], "zz links", "staff")).toBe(
      `Round 2 is added. It can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for the round.`,
    );
  });

  it("an assistant has no course library, and is told who has", () => {
    expect(roundAddedNeedsACard(["Round 2"], "zz links", "assistant")).toBe(
      `Round 2 is added. It can't take scores yet: ${CARD}. Ask an Organizer to add its card in Event details → Courses, or choose another course for the round.`,
    );
  });

  it("the tournament's own course has no name: it is called that", () => {
    expect(roundAddedNeedsACard(["Week 8"], "", "staff")).toBe(
      "Week 8 is added. It can't take scores yet: the tournament's own course has no course card with par and stroke index. Add the card in the course library on Event details, or choose another course for the round.",
    );
  });
});

describe("ADDED 2: several at once", () => {
  it("three numbered alike are one name: Rounds 2, 3 and 4", () => {
    expect(roundAddedNeedsACard(["Round 2", "Round 3", "Round 4"], "zz links", "staff")).toBe(
      `Rounds 2, 3 and 4 are added. They can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for each of them.`,
    );
  });

  it("two are joined with and, and never a comma", () => {
    expect(roundsNamed(["Week 7", "Week 8"])).toBe("Weeks 7 and 8");
    expect(roundsNamed(["Round 2"])).toBe("Round 2");
  });

  it("names not numbered alike are listed whole", () => {
    expect(roundsNamed(["Round 2", "Week 3"])).toBe("Round 2 and Week 3");
    expect(roundsNamed(["Autumn Medal", "Round 3", "Round 4"])).toBe("Autumn Medal, Round 3 and Round 4");
    expect(roundsNamed(["Play-off", "Final day"])).toBe("Play-off and Final day");
  });
});

describe("ADDED 3: the card can score it, or it is scored by hand", () => {
  it("nothing is said", () => {
    expect(roundAddedNeedsACard([], "zz links", "staff")).toBeNull();
    expect(cantTakeScoresYet([])).toBeNull();
  });
});

describe("ADDED 4: Rounds & formats, for as long as it is so", () => {
  it("one round", () => {
    expect(cantTakeScoresYet(["Round 2"])).toBe("Round 2 has no course card with par and stroke index, so it can't take scores yet.");
  });

  it("several", () => {
    expect(cantTakeScoresYet(["Round 2", "Round 3", "Round 4"])).toBe("Rounds 2, 3 and 4 have no course card with par and stroke index, so they can't take scores yet.");
  });
});

describe("a screen that says the round is added in its own words", () => {
  it("is given the rest, from what the round cannot do yet", () => {
    expect(afterItIsAdded(roundAddedNeedsACard(["Round 2"], "zz links", "staff")!)).toBe(
      `It can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for the round.`,
    );
    expect(afterItIsAdded(roundAddedNeedsACard(["Round 2", "Round 3"], "zz links", "assistant")!)).toBe(
      `They can't take scores yet: ${CARD}. Ask an Organizer to add its card in Event details → Courses, or choose another course for each of them.`,
    );
  });
});

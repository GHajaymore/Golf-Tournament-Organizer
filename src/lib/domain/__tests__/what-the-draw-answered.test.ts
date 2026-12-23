import { describe, expect, it } from "vitest";
import { DRAW_MADE_WORDS, drawAskedWords, setAsideWords } from "../bracket";

/**
 * WHAT THE ORGANIZER READS WHEN A CLOSE OR A CORRECTION HAS ASKED THE DRAW (Golf Product Lead, 20 Dec 2026, question 3).
 * Written out from the ruling, not taken from the code.
 */
const KEPT = "Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.";
const cal = { name: "zz Cal", disqualified: false, opponent: "zz Bob" };

describe("what the draw answered", () => {
  it("kept for want of two qualifiers: says so, why, and that it is looked at again", () => {
    expect(drawAskedWords("kept", [], [])).toBe(KEPT);
  });

  it("kept, with somebody in it gone: the walkover is named after it, as where the draw stands", () => {
    expect(drawAskedWords("kept", [cal], [])).toBe(`${KEPT} zz Cal withdrew, so zz Bob has a walkover.`);
    expect(drawAskedWords("kept", [{ ...cal, disqualified: true }], [])).toBe(`${KEPT} zz Cal was disqualified, so zz Bob has a walkover.`);
  });

  it("a report set aside, and the draw is kept for want of two qualifiers: it says so, and never that the draw stands", () => {
    expect(setAsideWords("kept", [])).toBe(`Report set aside. ${KEPT}`);
    expect(setAsideWords("stands", []), "CONTROL: who qualified has not changed").toBe("Report set aside. The draw stands.");
  });

  it("CONTROL: the other answers keep their words, and nothing asked is nothing said", () => {
    expect(drawAskedWords("drawn", [], [])).toBe("The draw has changed. Look at the Bracket and tell the players.");
    expect(drawAskedWords("held", [], [])).toBe("Who qualified has changed, but the draw is kept because a tie has a result.");
    expect(drawAskedWords("stands", [], [])).toBe("");
    expect(drawAskedWords("unasked", [cal], [])).toBe("");
  });

  it("made where there was none: the players have not been told of it", () => {
    expect(DRAW_MADE_WORDS).toBe("The draw is made. Look at the Bracket and tell the players.");
  });
});

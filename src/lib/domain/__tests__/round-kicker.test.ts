import { describe, it, expect } from "vitest";
import { roundInWords, roundKicker, roundNameInWords } from "../round-label";
import { STAGE_DESCRIPTIONS, STAGE_TYPES } from "@/lib/stage-types";

/** An organizer's own names for a round, longer than a label slot takes. Neither ends in a full stop. */
const LONG_NAME = "Saturday morning foursomes";
/** The longest a described tournament stores (`parseSetupProposal`). */
const LONGEST_NAME = "Founders Trophy foursomes on the Old Course played from the winter tees at eight";

/**
 * A kicker is the small, upper-cased, letter-spaced line above a heading —
 * a LABEL slot, not a prose slot.
 *
 * Both player screens filled it from the round's description, which holds
 * whatever the organizer typed and, from a template, a whole sentence. The
 * seeded round robin's is "Every player meets every other in their group over
 * 3 rounds.", which arrived on screen as
 *
 *   EVERY PLAYER MEETS EVERY OTHER IN THEIR GROUP OVER 3 ROUNDS.
 *
 * across two lines above a heading reading "Board".
 */
describe("what may go in a kicker", () => {
  it("keeps a description that reads as a label", () => {
    // The whole reason the description is preferred at all: an organizer's own
    // name for a round beats any number the app can generate.
    expect(roundKicker("Semi-finals", "Round 3")).toBe("Semi-finals");
    expect(roundKicker("Match 3 of 5", "Round 3")).toBe("Match 3 of 5");
    expect(roundKicker("  Final round  ", "Round 4")).toBe("Final round");
  });

  it("refuses a sentence, and says Round 3 instead", () => {
    // The sharper of the two tests: a label does not end in a full stop.
    expect(roundKicker("Every player meets every other in their group over 3 rounds.", "Round 1")).toBe("Round 1");
    expect(roundKicker("Who wins?", "Round 2")).toBe("Round 2");
    expect(roundKicker("Play well!", "Round 2")).toBe("Round 2");
  });

  it("refuses one that rambles without ever reaching a full stop", () => {
    // The length cap exists for exactly this — punctuation alone would let it
    // through.
    const rambling = "The one where everybody plays everybody else";
    expect(rambling.endsWith(".")).toBe(false);
    expect(roundKicker(rambling, "Round 1")).toBe("Round 1");
  });

  it("falls back when there is no description at all", () => {
    expect(roundKicker("", "Round 1")).toBe("Round 1");
    expect(roundKicker(null, "Round 1")).toBe("Round 1");
    expect(roundKicker(undefined, "Round 1")).toBe("Round 1");
    expect(roundKicker("   ", "Round 1")).toBe("Round 1");
  });

  it("returns the fallback verbatim, whatever it is", () => {
    // The caller owns the fallback — "Round 3", the stage type, "Standings" —
    // and this must not second-guess it.
    expect(roundKicker("A sentence about the round.", "Round Robin")).toBe("Round Robin");
    expect(roundKicker("A sentence about the round.", "")).toBe("");
  });

  /**
   * "Add round" writes its type's own sentence as the round's description, so this rule is only a cure while every one of
   * them reads as a sentence. A kind of round described in 24 characters or fewer with no full stop ("Knockout to a champion")
   * would be printed as the name of every round of that kind.
   */
  it("refuses every sentence a kind of round is added with, and the one an old cut still carries", () => {
    expect(Object.keys(STAGE_DESCRIPTIONS).sort(), "CONTROL: every kind of round has one").toEqual([...STAGE_TYPES].sort());
    for (const named of [roundKicker, roundNameInWords]) {
      const kept = Object.values(STAGE_DESCRIPTIONS).filter((sentence) => named(sentence, "Round 1") !== "Round 1");
      expect(kept, "printed as the round's name").toEqual([]);
      // "Qualification Stage", taken out on 11 Sep 2026: rows made before then keep it.
      expect(named("Cut the field — top players per flight advance.", "a round")).toBe("a round");
    }
  });

  it("refuses a real name too long for the slot, which a sentence has room for", () => {
    expect(LONG_NAME).toHaveLength(26);
    expect(roundKicker(LONG_NAME, "Round 2")).toBe("Round 2");
  });
});

/**
 * IN A SENTENCE THERE IS ROOM FOR A LONG NAME (23 Dec 2026): "Closed Saturday morning foursomes." What tells a name from the
 * app's own sentence is the full stop the app always writes, and never the length, which belongs to the label slot alone.
 */
describe("what a round is called in a sentence", () => {
  it("keeps an organizer's name whole, at 26 characters and at 80", () => {
    expect([LONG_NAME.length, LONGEST_NAME.length], "CONTROL: both are longer than a label slot takes").toEqual([26, 80]);
    expect(roundNameInWords(LONG_NAME, "Round 2")).toBe("Saturday morning foursomes");
    expect(roundNameInWords(LONGEST_NAME, "Round 2")).toBe("Founders Trophy foursomes on the Old Course played from the winter tees at eight");
    expect(roundNameInWords("Semi-finals", "Round 2")).toBe("Semi-finals");
  });

  it("refuses what ends as a sentence does, however short", () => {
    expect(roundNameInWords("Every player meets every other in their group over 3 rounds.", "Round 1")).toBe("Round 1");
    expect(roundNameInWords("Day one.", "Round 1")).toBe("Round 1");
    expect(roundNameInWords("Play well!", "Round 2")).toBe("Round 2");
    expect(roundNameInWords("Who wins?", "Round 3")).toBe("Round 3");
    expect(roundNameInWords("Day one.  ", "Round 1"), "a space after the full stop hides nothing").toBe("Round 1");
  });

  it("says the caller's own words where nothing was written, or only spaces", () => {
    expect(["", "   ", null, undefined].map((nothing) => roundNameInWords(nothing, "Your session"))).toEqual(
      ["Your session", "Your session", "Your session", "Your session"],
    );
  });

  it("takes the spaces off either end of a name", () => {
    expect(roundNameInWords("  Semi-finals ", "Round 2")).toBe("Semi-finals");
  });

  /** A medal, the old cut, a medal and a final, handed over in the order a database may return them. */
  const MEDAL = "The field plays the round and returns cards; standings come from the scores.";
  const STAGES = [
    { id: "sunday", type: "Stroke Play Round", position: 2, description: MEDAL },
    { id: "final", type: "Bracket Stage", position: 3, description: LONG_NAME },
    { id: "cut", type: "Qualification Stage", position: 1, description: "Cut the field — top players per flight advance." },
    { id: "saturday", type: "Stroke Play Round", position: 0, description: MEDAL },
  ];

  it("a round is its own name, or its number counted down the rounds that are played", () => {
    // By hand: Saturday, the cut, Sunday, the final. The cut is not a round of golf, so Sunday is the second.
    expect(roundInWords(STAGES, "saturday")).toBe("Round 1");
    expect(roundInWords(STAGES, "sunday")).toBe("Round 2");
    expect(roundInWords(STAGES, "final")).toBe("Saturday morning foursomes");
    expect(roundInWords([{ id: "only", type: "Stroke Play Round" }], "only"), "a list that carries no descriptions").toBe("Round 1");
  });

  it("a stage nobody plays, and one that has gone, are \"a round\" and never a gap", () => {
    expect(roundInWords(STAGES, "cut")).toBe("a round");
    expect(roundInWords(STAGES, "gone")).toBe("a round");
    expect(roundInWords([], "gone")).toBe("a round");
  });
});

import { describe, it, expect } from "vitest";
import {
  holesWithNoSideScore,
  noSideScoreWords,
  sideTakesPickUps,
  teamEntryChoices,
  declaredTeamEntry,
  resolveTeamEntry,
  sideOnlyCost,
  TEAM_ENTRY_MODES,
  teamEntryNote,
  teamEntryFixedReason,
} from "../team-entry";
import { GOLF_FORMATS, needsTeams, findFormat } from "@/lib/formats";

/**
 * Whose card a team round is written on.
 *
 * Asserted against the Rules — foursomes is Rule 22, four-ball is Rule 23 —
 * and against the decision in docs/requirement-team-score-entry.md, never
 * against what the code happens to do.
 */

describe("one ball, one card", () => {
  // Rule 22: the side plays ONE ball, alternating strokes. There is no such
  // thing as a player's gross for the hole; there is the side's.
  const oneBall = ["Foursomes", "Alternate Shot", "Greensomes", "Chapman / Pinehurst", "Scramble", "Texas Scramble"];

  it("offers only the side's card, for every shared-ball format", () => {
    for (const f of oneBall) {
      expect(teamEntryChoices(f), f).toEqual(["side-only"]);
    }
  });

  it("does not offer per-player entry — the choice does not exist", () => {
    // Not a restriction. Recording "player A had a 5" in foursomes would
    // invent a round nobody played, which match-cards.ts already refuses to do.
    for (const f of oneBall) {
      expect(teamEntryChoices(f).includes("per-player"), f).toBe(false);
    }
  });

  it("warns about nothing, because nothing is given up", () => {
    // A foursomes round is not an individual round and never was a counting
    // score. A warning here would imply something had been lost.
    for (const f of oneBall) {
      expect(sideOnlyCost(f), f).toBeNull();
    }
  });
});

describe("two balls, two cards", () => {
  // Rule 23: each player plays their own ball throughout. Both scores are real
  // and both are on the paper card.
  const twoBall = ["Four-Ball", "Best Ball"];

  it("takes each player's own card as the natural shape", () => {
    for (const f of twoBall) {
      expect(declaredTeamEntry(f), f).toBe("per-player");
    }
  });

  it("still allows the side's score alone, because that only loses detail", () => {
    // The override may REDUCE detail; it may never invent it. A club in a
    // hurry recording the better ball has typed nothing that is not real.
    for (const f of twoBall) {
      expect(teamEntryChoices(f), f).toEqual(["per-player", "side-only"]);
    }
  });

  it("says what that costs, in the words a committee needs", () => {
    // Under WHS a four-ball counts for handicapping when the player's own ball
    // is recorded. Choosing team-only gives that up for the whole field, and
    // nothing about the entry screen afterwards looks any different.
    for (const f of twoBall) {
      const cost = sideOnlyCost(f)!;
      expect(cost, f).toContain("handicap");
      expect(cost, f).toContain("whole field");
    }
  });
});

describe("formats with no side at all", () => {
  it("asks nothing of an individual format", () => {
    for (const f of ["Stroke Play", "Match Play", "Stableford", "Skins"]) {
      expect(teamEntryChoices(f), f).toEqual([]);
      expect(declaredTeamEntry(f), f).toBeNull();
      expect(resolveTeamEntry(f, "side-only"), f).toBeNull();
    }
  });
});

describe("an override the format does not offer", () => {
  it("falls back rather than being honoured", () => {
    // A stored "per-player" on a foursomes round — set before somebody changed
    // the format, or posted straight at the endpoint — must not open a screen
    // asking for two scores where one ball was played.
    expect(resolveTeamEntry("Foursomes", "per-player")).toBe("side-only");
    expect(resolveTeamEntry("Foursomes", "nonsense")).toBe("side-only");
    expect(resolveTeamEntry("Foursomes", "")).toBe("side-only");
    expect(resolveTeamEntry("Foursomes", null)).toBe("side-only");
  });

  it("honours one the format does offer", () => {
    expect(resolveTeamEntry("Four-Ball", "side-only")).toBe("side-only");
    expect(resolveTeamEntry("Four-Ball", null)).toBe("per-player");
  });
});

describe("swept across the whole catalogue", () => {
  // Per CLAUDE.md this is the combinations class: a format added tomorrow is
  // answered the day it is added, because the rule reads `ball` rather than a
  // list somebody has to remember to extend.
  it("gives every team format a shape, and every individual one none", () => {
    for (const f of GOLF_FORMATS) {
      const choices = teamEntryChoices(f.name);
      if (needsTeams(f.name)) {
        expect(choices.length, f.name).toBeGreaterThan(0);
        // Whatever else is on offer, the side's card always is: it is the one
        // shape that exists for every team format.
        expect(choices.includes("side-only"), f.name).toBe(true);
      } else {
        expect(choices, f.name).toEqual([]);
      }
    }
  });

  it("offers per-player exactly when each player played their own ball", () => {
    // The rule and the fact, checked against each other across the catalogue
    // rather than trusted.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name))) {
      const offersIndividual = teamEntryChoices(f.name).includes("per-player");
      expect(offersIndividual, f.name).toBe(findFormat(f.name).ball === "individual");
    }
  });

  it("warns exactly where there is a choice to regret", () => {
    for (const f of GOLF_FORMATS) {
      const hasChoice = teamEntryChoices(f.name).length > 1;
      expect(sideOnlyCost(f.name) !== null, f.name).toBe(hasChoice);
    }
  });

  it("has a label and a blurb for every mode it can return", () => {
    for (const mode of ["per-player", "side-only"] as const) {
      const entry = TEAM_ENTRY_MODES.find((m) => m.key === mode);
      expect(entry, mode).toBeTruthy();
      expect(entry!.blurb.length, mode).toBeGreaterThan(20);
    }
  });
});

describe("sharing Stage.scoreInput with the match-play axis", () => {
  it("never honours a value belonging to the other axis", async () => {
    // Both overrides live in one column, because a round is either a match
    // round or a team round and never both. What makes that safe is that each
    // resolver is TOTAL: handed a value it does not offer, it falls back to
    // its own natural shape rather than returning something the screen cannot
    // render. Asserted rather than assumed — this is the reason there is no
    // migration for this feature.
    const { resolveScoreInput } = await import("@/lib/formats");
    expect(resolveScoreInput("Match Play", "side-only")).toBe("hole-results");
    expect(resolveScoreInput("Stroke Play", "per-player")).toBe("gross-cards");
    expect(resolveTeamEntry("Four-Ball", "match-result")).toBe("per-player");
    expect(resolveTeamEntry("Foursomes", "gross-cards")).toBe("side-only");
  });
});


describe("what the scorer is told to write down", () => {
  /**
   * The gap this closed. The entry screen decided its own sentence from the
   * format's raw `ball`, so a four-ball set to "one card for the side" was
   * told "one card each" AND shown a card per player — the committee's
   * setting saved, displayed as saved, and ignored where it mattered.
   */
  it("says nothing for a format with no sides", () => {
    for (const f of GOLF_FORMATS.filter((x) => !needsTeams(x.name))) {
      expect(teamEntryNote(f.name), f.name).toBe("");
    }
  });

  it("gives every team format a sentence in its natural shape", () => {
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name))) {
      expect(teamEntryNote(f.name).length, f.name).toBeGreaterThan(20);
    }
  });

  it("never mentions a better ball where the side plays one ball", () => {
    // In foursomes there is no second ball to be better than, and saying so
    // would imply detail had been given up when none exists.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball === "single")) {
      expect(teamEntryNote(f.name), f.name).not.toContain("better ball");
      expect(teamEntryNote(f.name, "side-only"), f.name).not.toContain("better ball");
    }
  });

  it("says GROSS when a two-ball side records one score", () => {
    // The number itself is ambiguous without this. With the individual balls
    // gone there is no better NET ball to take, so a scorer entering net
    // scores would produce a round that validates and is wrong by the side's
    // handicap.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball !== "single")) {
      const note = teamEntryNote(f.name, "side-only");
      expect(note, f.name).toContain("gross");
      expect(note, f.name).toContain("playing handicap");
    }
  });

  it("ignores an override the format cannot honour", () => {
    // A stored "per-player" on a one-ball round — set before the format was
    // changed, or posted straight at the endpoint — must not produce a
    // sentence asking for two scores where one ball was played.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball === "single")) {
      expect(teamEntryNote(f.name, "per-player"), f.name).toBe(teamEntryNote(f.name));
    }
  });

  it("changes what it says when the committee changes the setting", () => {
    // The whole point: on a format where side-only IS a choice, choosing it
    // must reach the scorer.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball !== "single")) {
      expect(teamEntryNote(f.name, "side-only"), f.name).not.toBe(teamEntryNote(f.name, "per-player"));
    }
  });

  it("warns about the net as well as the handicap where side-only is a choice", () => {
    // Two consequences, not one. Losing the handicap score was already said;
    // that the NET TOTAL itself differs from the same round entered card by
    // card was not, and it is the one that shows up on the leaderboard.
    for (const f of GOLF_FORMATS.filter((x) => sideOnlyCost(x.name))) {
      const cost = sideOnlyCost(f.name)!;
      expect(cost, f.name).toContain("handicap");
      expect(cost, f.name).toContain("net ball");
    }
  });
});

describe("a side score is only enough when the round is won on gross", () => {
  /**
   * Rule 23.2b: in a handicap four-ball the side's score for a hole is the
   * lower NET score of the partners. That cannot be recovered from one team
   * number — each partner receives strokes off their own handicap, so which
   * ball is better can differ hole by hole from which gross is lower.
   *
   * On gross it is exactly recoverable: the side's score IS the better
   * ball's gross. So the option is right for one and wrong for the other,
   * and it is offered for one and not the other.
   */
  const twoBall = GOLF_FORMATS.filter((f) => needsTeams(f.name) && f.ball !== "single");

  it("offers both ways of writing a gross round down", () => {
    for (const f of twoBall) {
      expect(teamEntryChoices(f.name, "gross"), f.name).toEqual(["per-player", "side-only"]);
    }
  });

  it("offers only per-player once anything but gross decides the round", () => {
    // "both" counts as net: a net leaderboard is still produced, and it would
    // be produced from a number that is not the better net ball.
    for (const basis of ["net", "both", "stableford"]) {
      for (const f of twoBall) {
        expect(teamEntryChoices(f.name, basis), `${f.name} on ${basis}`).toEqual(["per-player"]);
      }
    }
  });

  it("ignores a side-only override stored before the round became net", () => {
    // The realistic path in: a committee sets one card for the side while the
    // round is gross, then switches it to net. The stored override must not
    // survive that, and nothing needs migrating for it not to.
    for (const f of twoBall) {
      expect(resolveTeamEntry(f.name, "side-only", "net"), f.name).toBe("per-player");
      expect(resolveTeamEntry(f.name, "side-only", "gross"), f.name).toBe("side-only");
    }
  });

  it("leaves a one-ball format alone whatever the round is won on", () => {
    // Foursomes has one ball on every basis, so nothing here may touch it.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball === "single")) {
      for (const basis of ["gross", "net", "both", "stableford"]) {
        expect(teamEntryChoices(f.name, basis), `${f.name} on ${basis}`).toEqual(["side-only"]);
      }
    }
  });

  it("warns about the cost only where the choice exists", () => {
    for (const f of twoBall) {
      expect(sideOnlyCost(f.name, "gross"), f.name).toBeTruthy();
      // Nothing to weigh up when there is nothing to choose.
      expect(sideOnlyCost(f.name, "net"), f.name).toBeNull();
    }
  });
});

describe("why a round offers no choice", () => {
  it("says nothing while there is still a choice to make", () => {
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball !== "single")) {
      expect(teamEntryFixedReason(f.name, "gross"), f.name).toBe("");
    }
  });

  it("gives the one-ball reason for a one-ball format", () => {
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball === "single")) {
      expect(teamEntryFixedReason(f.name), f.name).toContain("One ball");
    }
  });

  it("gives the net reason for a net two-ball format, not the one-ball one", () => {
    // The bug this prevents: telling a club "one ball, one card" about their
    // four-ball, which is simply false. Two ways to have no choice, two
    // reasons.
    for (const f of GOLF_FORMATS.filter((x) => needsTeams(x.name) && x.ball !== "single")) {
      const why = teamEntryFixedReason(f.name, "net");
      expect(why, f.name).not.toContain("One ball");
      expect(why, f.name).toContain("net");
      // And what to change if they wanted the other shape.
      expect(why, f.name).toContain("gross");
    }
  });

  it("says nothing at all for a format with no sides", () => {
    for (const f of GOLF_FORMATS.filter((x) => !needsTeams(x.name))) {
      expect(teamEntryFixedReason(f.name), f.name).toBe("");
    }
  });
});

/**
 * PICKING UP ON A SIDE'S CARD (12 Dec 2026), from the Rules: in four-ball stroke play one partner holing out is enough
 * for the side's score (Rule 23.2a), and a side nobody holes out for has none (Rule 3.3c, the committee's). In a match a
 * ball may always be picked up (Rule 3.2b). A side on one ball holes it out on every hole.
 */
describe("a ball picked up on a side's card", () => {
  it("is taken in a match, and in stroke play where each partner plays their own ball", () => {
    expect(sideTakesPickUps(true, false)).toBe(true);
    expect(sideTakesPickUps(true, true)).toBe(true);
    expect(sideTakesPickUps(false, false)).toBe(true);
    expect(sideTakesPickUps(false, true), "the side's one ball in stroke play").toBe(false);
  });

  // Hole 1: both holed. 2: Ann 5, Ben up. 3: both up. 4: Ann up, Ben still to score. 5: nobody has played it.
  const ann = { strokes: [4, 5, null, null, null], pickedUp: [false, false, true, true, false] };
  const ben = { strokes: [5, null, null, null, null], pickedUp: [false, true, true, false, false] };

  it("better ball: no score only where both picked up; a partner still to score leaves the hole open", () => {
    expect(holesWithNoSideScore([ann, ben], 5, 1)).toEqual([2]);
  });
  it("both balls count: one picked up is enough", () => {
    expect(holesWithNoSideScore([ann, ben], 5, 2)).toEqual([1, 2]);
  });
  it("best two of three: one up leaves two scores, two up leaves one", () => {
    const cy = { strokes: [4, 4, 4, 4, 4], pickedUp: [] };
    expect(holesWithNoSideScore([ann, ben, cy], 5, 2)).toEqual([2]);
  });
  it("CONTROL: a side playing on alone, and a blank nobody picked up, name nothing", () => {
    expect(holesWithNoSideScore([{ strokes: [null, 4], pickedUp: [false, false] }], 2, 1)).toEqual([]);
    expect(holesWithNoSideScore([{ strokes: [4, 4] }, { strokes: [null, null] }], 2, 1)).toEqual([]);
  });
  it("the committee is told which holes, and that the total leaves them out", () => {
    expect(noSideScoreWords([])).toBe("");
    expect(noSideScoreWords([12])).toBe("No score for the side on hole 12: too many partners picked up. The side's total leaves it out, so the committee decides what stands.");
    expect(noSideScoreWords([3, 12, 14])).toMatch(/^No score for the side on holes 3, 12 and 14: .* leaves them out/);
  });
});

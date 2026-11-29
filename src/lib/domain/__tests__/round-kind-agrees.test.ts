import { describe, it, expect } from "vitest";
import { tournamentStatus, type RoundFacts } from "../tournament-status";
import { closingKind } from "../closing-words";
import { FAMILIES, FAMILY_FIXTURES, launched } from "./tournament-facts-fixtures";

/**
 * "A ROUND OF MATCHES" HAS TWO DERIVATIONS, HELD TO ONE ANSWER (B142).
 *
 * The status track words a round's wait from `StatusRound.kind` (a knockout round, or a round with matches drawn);
 * the scoring window and the close section word it from `closingKind(stage)` (a knockout round, or `matchKeptBy`).
 * They agree today and nothing held them together, so a change to one would put "the last card is in" under a round
 * the window calls a round of matches. Worked here from the Rules' own split: a round decided hole by hole between
 * sides (match play, a knockout tie, a cup session) is matches; a medal or Stableford round is cards.
 *
 * Each fixture round is asked both ways, in the shape the fixture holds it and again with its fixtures drawn
 * (a round of matches that has been drawn is the case the track reads `matches > 0` for).
 */
function stageOf(r: RoundFacts) {
  return { type: r.type, format: r.format, scoringBasis: r.stableford ? "stableford" : "gross", scoreInput: null, matchKeptBy: null };
}

/**
 * FINDING (B142): a cup session with no match drawn yet is `closingKind` "match" (a cup is tapped) but `StatusRound.kind`
 * "stroke" (`matches > 0` is false). It only shows in words for an UNDER-WAY round and one under way has a match row, so
 * no screen says it today; it is held out of the sweep and pinned here so the day it is closed this test says so.
 */
function isUndrawnCupSession(r: RoundFacts): boolean {
  return r.type === "Team Session" && r.matches === 0;
}

describe("the status track and the scoring window agree on which rounds are rounds of matches (B142)", () => {
  for (const family of FAMILIES) {
    for (const drawn of [false, true]) {
      it(`${family}${drawn ? ", fixtures drawn" : ""}: StatusRound.kind is match exactly when closingKind says match`, () => {
        const f = launched(FAMILY_FIXTURES[family]());
        const rounds = f.rounds.map((r) =>
          drawn && (r.drawsPairings || r.type === "Single Match Stage" || r.type === "Team Session") ? { ...r, matches: Math.max(r.matches, 4) } : r,
        );
        const st = tournamentStatus({ ...f, rounds });
        expect(st.rounds.length).toBe(rounds.length);
        for (const sr of st.rounds) {
          const r = rounds.find((x) => x.id === sr.id)!;
          if (isUndrawnCupSession(r)) continue; // the one known divergence, pinned below
          expect(sr.kind === "match", `${family} ${r.label} (${r.type}, ${r.format}, matches ${r.matches})`).toBe(closingKind(stageOf(r)) === "match");
        }
      });
    }
  }
});

describe("the one known divergence is exactly the undrawn cup session (B142 finding)", () => {
  it("a Team Session with no match drawn: closingKind says match, the track says stroke", () => {
    const f = launched(FAMILY_FIXTURES.teamCup());
    const st = tournamentStatus(f);
    const r = f.rounds[0];
    expect(isUndrawnCupSession(r)).toBe(true);
    expect(closingKind(stageOf(r))).toBe("match");
    expect(st.rounds[0].kind).toBe("stroke");
  });
});

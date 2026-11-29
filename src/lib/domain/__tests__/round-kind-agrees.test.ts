import { describe, it, expect } from "vitest";
import { tournamentStatus, type RoundFacts } from "../tournament-status";
import { closingKind } from "../closing-words";
import { FAMILIES, FAMILY_FIXTURES, facts, launched, round } from "./tournament-facts-fixtures";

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
 * KNOWN STATUS-TRACK BUG (B148): the track derives `kind` from `matches > 0` (a knockout aside), so a round played as
 * matches that has no match drawn yet (a cup session, a round robin, a single match) reads "stroke" while `closingKind`
 * rightly says "match". `FAMILY_FIXTURES` hides it: its round robin and single match are drawn. The first sweep skips
 * these rounds; the `it.fails` tests below assert the CORRECT answer and go red the day the track is fixed, which is
 * the reminder to flip them to plain `it`.
 */
function isUndrawnMatchRound(r: RoundFacts): boolean {
  return r.matches === 0 && (r.type === "Team Session" || r.type === "Round Robin" || r.type === "Single Match Stage");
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
          if (isUndrawnMatchRound(r)) continue; // B148, asserted below
          expect(sr.kind === "match", `${family} ${r.label} (${r.type}, ${r.format}, matches ${r.matches})`).toBe(closingKind(stageOf(r)) === "match");
        }
      });
    }
  }
});

describe("a round of matches with no match drawn yet is still a round of matches (B142; the status-track bug is B148)", () => {
  const UNDRAWN: Array<{ name: string; type: string; format: string; buggy: boolean }> = [
    { name: "cup session", type: "Team Session", format: "Four-Ball", buggy: true },
    { name: "round robin", type: "Round Robin", format: "Match Play", buggy: true },
    { name: "single match", type: "Single Match Stage", format: "Match Play", buggy: true },
    { name: "knockout before the draw", type: "Bracket Stage", format: "Match Play", buggy: false },
  ];
  for (const u of UNDRAWN) {
    const kindOf = () => {
      const f = launched(facts({ rounds: [round({ id: "r1", position: 0, type: u.type, format: u.format, matches: 0, teeSheetSaved: null })] }));
      expect(isUndrawnMatchRound(f.rounds[0]) || u.type === "Bracket Stage").toBe(true);
      expect(closingKind(stageOf(f.rounds[0]))).toBe("match");
      return tournamentStatus(f).rounds[0].kind;
    };
    // The correct answer, asserted. For the three the track gets wrong it is `it.fails`: green while the bug stands,
    // red the day B148 fixes the track (then change `it.fails` to `it` and drop `buggy`).
    const run = u.buggy ? it.fails : it;
    run(`${u.name}, none drawn: StatusRound.kind is match${u.buggy ? " (KNOWN STATUS-TRACK BUG B148: the track reads matches > 0)" : ""}`, () => {
      expect(kindOf()).toBe("match");
    });
  }
});

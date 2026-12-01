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
          expect(sr.kind === "match", `${family} ${r.label} (${r.type}, ${r.format}, matches ${r.matches})`).toBe(closingKind(stageOf(r)) === "match");
        }
      });
    }
  }
});

describe("a round's kind is how it is PLAYED, not whether matches are drawn yet (B148)", () => {
  const CASES: Array<{ name: string; type: string; format: string; matches: number; kind: "match" | "stroke" }> = [
    { name: "cup session, none drawn", type: "Team Session", format: "Four-Ball", matches: 0, kind: "match" },
    { name: "round robin, none drawn", type: "Round Robin", format: "Match Play", matches: 0, kind: "match" },
    { name: "single match, none drawn", type: "Single Match Stage", format: "Match Play", matches: 0, kind: "match" },
    { name: "knockout before the draw", type: "Bracket Stage", format: "Match Play", matches: 0, kind: "match" },
    { name: "drawn match round", type: "Round Robin", format: "Match Play", matches: 6, kind: "match" },
    { name: "stroke round", type: "Stroke Play Round", format: "Stroke Play", matches: 0, kind: "stroke" },
  ];
  for (const c of CASES) {
    it(`${c.name}: StatusRound.kind is ${c.kind}, and closingKind agrees`, () => {
      const f = launched(facts({ rounds: [round({ id: "r1", position: 0, type: c.type, format: c.format, matches: c.matches, teeSheetSaved: null })] }));
      expect(tournamentStatus(f).rounds[0].kind).toBe(c.kind);
      expect(closingKind(stageOf(f.rounds[0])) === "match").toBe(c.kind === "match");
    });
  }
});
